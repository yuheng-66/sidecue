'use strict';

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { sanitizeFeedPayload } = require('./copilot-protocol');

const DEFAULT_PORT = 47832;
const MAX_HISTORY = 5;

function generateToken() {
  // 192 bits of cryptographic entropy, URL-safe base64
  return crypto.randomBytes(24).toString('base64url');
}

function timingSafeTokenEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isTailscaleIPv4(ip) {
  if (typeof ip !== 'string') return false;
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

function getNetworkIPv4Addresses() {
  const nets = os.networkInterfaces();
  const tailscale = [];
  const lan = [];
  for (const iface of Object.values(nets)) {
    if (!Array.isArray(iface)) continue;
    for (const info of iface) {
      if (info && info.family === 'IPv4' && !info.internal && info.address) {
        if (isTailscaleIPv4(info.address)) tailscale.push(info.address);
        else lan.push(info.address);
      }
    }
  }
  return {
    tailscale: [...new Set(tailscale)],
    lan: [...new Set(lan)]
  };
}

function getLanIPv4Addresses() {
  return getNetworkIPv4Addresses().lan;
}

function getTailscaleIPv4Addresses() {
  return getNetworkIPv4Addresses().tailscale;
}

function createCompanionServer(options = {}) {
  const mobileHtmlPath = options.mobileHtmlPath || path.join(__dirname, 'mobile-view.html');
  const heartbeatIntervalMs = options.heartbeatIntervalMs || 15000;
  const onControl = typeof options.onControl === 'function' ? options.onControl : null;

  let server = null;
  let running = false;
  let host = '127.0.0.1';
  let port = options.port ?? DEFAULT_PORT;
  let bindMode = 'localhost'; // 'localhost' | 'tailscale' | 'lan'
  let lanEnabled = false;
  let token = '';
  let heartbeatTimer = null;
  const sseClients = new Set();

  let latest = sanitizeFeedPayload({
    id: 'init',
    mode: 'caption-only',
    status: 'READY',
    question_en: '',
    translation_zh_tw: '',
    talking_points_en: []
  });
  let history = [];

  function loadMobileHtml() {
    return fs.readFileSync(mobileHtmlPath, 'utf8');
  }

  function extractTokenFromRequest(req, parsedUrl) {
    const queryToken = parsedUrl.searchParams.get('token');
    if (queryToken) return queryToken;
    const headerToken = req.headers['x-companion-token'];
    if (typeof headerToken === 'string' && headerToken.trim()) return headerToken.trim();
    const auth = req.headers.authorization;
    if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
      return auth.slice(7).trim();
    }
    return '';
  }

  function setSecurityHeaders(res, contentType) {
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // Explicitly NO permissive CORS header (do not set Access-Control-Allow-Origin)
  }

  function broadcastSSE(eventName, payloadObj) {
    const data = `event: ${eventName}\ndata: ${JSON.stringify(payloadObj)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(data);
      } catch (_) {
        sseClients.delete(res);
      }
    }
  }

  function readJsonBody(req, maxBytes = 8192) {
    return new Promise((resolve, reject) => {
      let size = 0;
      let raw = '';
      req.setEncoding('utf8');
      req.on('data', (chunk) => {
        size += Buffer.byteLength(chunk, 'utf8');
        if (size > maxBytes) {
          reject(new Error('Payload too large'));
          req.destroy();
          return;
        }
        raw += chunk;
      });
      req.on('end', () => {
        try {
          resolve(raw ? JSON.parse(raw) : {});
        } catch (_) {
          reject(new Error('Invalid JSON'));
        }
      });
      req.on('error', reject);
    });
  }

  function handleRequest(req, res) {
    const method = (req.method || 'GET').toUpperCase();
    let parsedUrl;
    try {
      parsedUrl = new URL(req.url || '/', 'http://localhost');
    } catch (_) {
      setSecurityHeaders(res, 'application/json; charset=utf-8');
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'Bad Request' }));
      return;
    }

    const pathname = parsedUrl.pathname;
    if (pathname === '/favicon.ico' && (method === 'GET' || method === 'HEAD')) {
      res.statusCode = 204;
      res.end();
      return;
    }

    const isControlPost = method === 'POST' && pathname === '/api/control' && Boolean(onControl);

    if (method !== 'GET' && method !== 'HEAD' && !isControlPost) {
      setSecurityHeaders(res, 'application/json; charset=utf-8');
      res.setHeader('Allow', onControl && pathname === '/api/control' ? 'POST' : 'GET, HEAD');
      res.statusCode = 405;
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }

    const providedToken = extractTokenFromRequest(req, parsedUrl);
    if (!timingSafeTokenEqual(providedToken, token)) {
      if (pathname === '/' || pathname === '/index.html') {
        setSecurityHeaders(res, 'text/html; charset=utf-8');
        res.statusCode = 401;
        res.end(
          '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unauthorized</title></head>' +
          '<body style="background:#07090d;color:#f5f8ff;font-family:-apple-system,sans-serif;padding:28px;line-height:1.5">' +
          '<h1 style="font-size:22px;margin-bottom:10px">401 Unauthorized</h1>' +
          '<p style="color:#b8c4db">Missing or expired session token. Scan the current QR code to reconnect.</p>' +
          '</body></html>'
        );
      } else {
        setSecurityHeaders(res, 'application/json; charset=utf-8');
        res.statusCode = 401;
        res.end(JSON.stringify({ error: 'Unauthorized: invalid or missing session token' }));
      }
      return;
    }

    if (isControlPost) {
      readJsonBody(req).then((body) => {
        const action = typeof body?.action === 'string' ? body.action.trim() : '';
        const allowedActions = [
          'toggle-listen',
          'start-listen',
          'stop-listen',
          'answer-now',
          'next-question',
          'set-mode',
          'set-reply-lang',
          'set-audio-source',
          'run-sample',
          'clear'
        ];
        if (!allowedActions.includes(action)) {
          setSecurityHeaders(res, 'application/json; charset=utf-8');
          res.statusCode = 400;
          res.end(JSON.stringify({ error: 'Unsupported action' }));
          return;
        }
        const payload = {
          action,
          value: typeof body?.value === 'string' ? body.value.slice(0, 64) : ''
        };
        onControl(payload);
        setSecurityHeaders(res, 'application/json; charset=utf-8');
        res.statusCode = 200;
        res.end(JSON.stringify({ ok: true, action }));
      }).catch((err) => {
        setSecurityHeaders(res, 'application/json; charset=utf-8');
        res.statusCode = 400;
        res.end(JSON.stringify({ error: err.message || 'Bad Request' }));
      });
      return;
    }

    if (pathname === '/' || pathname === '/index.html') {
      try {
        const html = loadMobileHtml();
        setSecurityHeaders(res, 'text/html; charset=utf-8');
        res.statusCode = 200;
        res.end(method === 'HEAD' ? '' : html);
      } catch (err) {
        setSecurityHeaders(res, 'text/plain; charset=utf-8');
        res.statusCode = 500;
        res.end('Failed to load mobile companion view');
      }
      return;
    }

    if (pathname === '/api/state') {
      setSecurityHeaders(res, 'application/json; charset=utf-8');
      res.statusCode = 200;
      const body = JSON.stringify({
        running: true,
        latest,
        history,
        serverTime: Date.now()
      });
      res.end(method === 'HEAD' ? '' : body);
      return;
    }

    if (pathname === '/events') {
      setSecurityHeaders(res, 'text/event-stream; charset=utf-8');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.statusCode = 200;
      res.write(`retry: 3000\n`);
      res.write(`event: state\ndata: ${JSON.stringify({ latest, history, serverTime: Date.now() })}\n\n`);
      sseClients.add(res);
      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    setSecurityHeaders(res, 'application/json; charset=utf-8');
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'Not Found' }));
  }

  function getStatus() {
    const actualPort = server && server.address() && typeof server.address() === 'object'
      ? server.address().port
      : port;
    const localUrl = running && token && (bindMode === 'localhost' || bindMode === 'lan')
      ? `http://127.0.0.1:${actualPort}/?token=${encodeURIComponent(token)}`
      : '';
    const netAddrs = getNetworkIPv4Addresses();
    const tailscaleUrls = running && token && (bindMode === 'tailscale' || bindMode === 'lan')
      ? netAddrs.tailscale.map(ip => `http://${ip}:${actualPort}/?token=${encodeURIComponent(token)}`)
      : [];
    const lanUrls = running && token && bindMode === 'lan'
      ? netAddrs.lan.map(ip => `http://${ip}:${actualPort}/?token=${encodeURIComponent(token)}`)
      : [];

    return {
      running,
      bindMode,
      host,
      port: actualPort,
      lanEnabled: bindMode === 'lan',
      token: running ? token : '',
      localUrl,
      tailscaleUrls,
      lanUrls,
      tailscaleAvailable: netAddrs.tailscale.length > 0,
      clientsCount: sseClients.size,
      lastUpdatedAt: latest.timestamp
    };
  }

  async function start(startOpts = {}) {
    if (running) {
      await stop();
    }
    if (startOpts.bindMode === 'tailscale' || startOpts.bindMode === 'lan' || startOpts.bindMode === 'localhost') {
      bindMode = startOpts.bindMode;
    } else {
      bindMode = startOpts.lanEnabled ? 'lan' : 'localhost';
    }
    lanEnabled = bindMode === 'lan';

    if (bindMode === 'tailscale') {
      const tsIps = getTailscaleIPv4Addresses();
      if (!tsIps.length) {
        throw new Error('Tailscale interface (100.64.0.0/10) not found. Make sure Tailscale is connected.');
      }
      host = tsIps[0];
    } else if (bindMode === 'lan') {
      host = '0.0.0.0';
    } else {
      host = '127.0.0.1';
    }
    const requestedPort = startOpts.port !== undefined ? Number(startOpts.port) : DEFAULT_PORT;
    port = Number.isInteger(requestedPort) && requestedPort >= 0 && requestedPort <= 65535
      ? requestedPort
      : DEFAULT_PORT;
    token = generateToken();

    server = http.createServer(handleRequest);

    await new Promise((resolve, reject) => {
      const onError = (err) => {
        // If default port is busy and caller didn't explicitly require a fixed port, fall back to ephemeral port
        if (err && err.code === 'EADDRINUSE' && startOpts.port === undefined) {
          server.removeListener('error', onError);
          server.listen(0, host, () => resolve());
          return;
        }
        reject(err);
      };
      server.once('error', onError);
      server.listen(port, host, () => {
        server.removeListener('error', onError);
        resolve();
      });
    });

    running = true;
    const addr = server.address();
    if (addr && typeof addr === 'object') {
      port = addr.port;
    }

    heartbeatTimer = setInterval(() => {
      if (sseClients.size > 0) {
        broadcastSSE('ping', { ts: Date.now() });
      }
    }, heartbeatIntervalMs);
    if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();

    return getStatus();
  }

  async function stop() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (sseClients.size > 0) {
      broadcastSSE('session-stopped', { ts: Date.now() });
      for (const res of sseClients) {
        try { res.end(); } catch (_) {}
      }
      sseClients.clear();
    }
    running = false;
    token = '';
    if (server) {
      const s = server;
      server = null;
      await new Promise((resolve) => {
        try {
          s.close(() => resolve());
        } catch (_) {
          resolve();
        }
      });
    }
    return getStatus();
  }

  function rotateToken() {
    if (!running) return getStatus();
    if (sseClients.size > 0) {
      broadcastSSE('session-expired', { ts: Date.now() });
      for (const res of sseClients) {
        try { res.end(); } catch (_) {}
      }
      sseClients.clear();
    }
    token = generateToken();
    return getStatus();
  }

  function publish(rawPayload) {
    const clean = sanitizeFeedPayload(rawPayload);
    latest = clean;
    if (clean.question_en || clean.translation_zh_tw) {
      const existingIdx = history.findIndex(item => item.id === clean.id);
      if (existingIdx >= 0) {
        history[existingIdx] = clean;
      } else {
        history.unshift(clean);
        if (history.length > MAX_HISTORY) history = history.slice(0, MAX_HISTORY);
      }
    }
    if (running && sseClients.size > 0) {
      broadcastSSE('state', { latest, history, serverTime: Date.now() });
    }
    return clean;
  }

  function clear(mode = 'caption-only') {
    history = [];
    latest = sanitizeFeedPayload({
      id: `clear-${Date.now()}`,
      mode,
      status: 'READY',
      question_en: '',
      translation_zh_tw: '',
      talking_points_en: []
    });
    if (running && sseClients.size > 0) {
      broadcastSSE('state', { latest, history, serverTime: Date.now() });
    }
    return latest;
  }

  return {
    start,
    stop,
    rotateToken,
    publish,
    clear,
    getStatus
  };
}

module.exports = {
  DEFAULT_PORT,
  generateToken,
  timingSafeTokenEqual,
  isTailscaleIPv4,
  getNetworkIPv4Addresses,
  getLanIPv4Addresses,
  getTailscaleIPv4Addresses,
  createCompanionServer
};
