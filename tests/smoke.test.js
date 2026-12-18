'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const protocol = require('../lib/copilot-protocol');
const { createCompanionServer, isTailscaleIPv4 } = require('../lib/companion-server');
const { parseEnvContent } = require('../lib/env-loader');
const { loadLocalProfile, MAX_PROFILE_CHARS } = require('../lib/profile-loader');

test('ProfileLoader: loads local profile.md with word count and safe cap', () => {
  const os = require('os');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-prof-'));
  try {
    assert.equal(loadLocalProfile(tmpDir).exists, false);
    fs.writeFileSync(path.join(tmpDir, 'profile.md'), 'NCTU Industrial Engineering ML project', 'utf8');
    const info = loadLocalProfile(tmpDir);
    assert.equal(info.exists, true);
    assert.equal(info.words, 5);
    assert.ok(MAX_PROFILE_CHARS >= 20000);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CompanionServer: classifies Tailscale 100.64.0.0/10 CGNAT addresses accurately', () => {
  assert.equal(isTailscaleIPv4('100.76.44.49'), true);
  assert.equal(isTailscaleIPv4('100.64.0.1'), true);
  assert.equal(isTailscaleIPv4('100.127.255.254'), true);
  assert.equal(isTailscaleIPv4('100.63.255.255'), false);
  assert.equal(isTailscaleIPv4('100.128.0.1'), false);
  assert.equal(isTailscaleIPv4('192.168.1.106'), false);
});

test('EnvLoader: parses allowed API keys from .env format and ignores unknown/comment lines', () => {
  const parsed = parseEnvContent([
    '# comment line',
    'GEMINI_API_KEY="test-gemini-placeholder"',
    'GROQ_API_KEY=test-groq-placeholder',
    'UNRELATED_SECRET=should-ignore',
    'OPENAI_API_KEY='
  ].join('\n'));
  assert.deepEqual(parsed, {
    keyGemini: 'test-gemini-placeholder',
    keyGroq: 'test-groq-placeholder'
  });
});

function httpRequest(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: opts.method || 'GET', headers: opts.headers || {} }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('CopilotProtocol: caption-only mode suppresses suggestions and excludes personal profile', () => {
  const prompt = protocol.buildCopilotSystemPrompt({
    mode: 'caption-only',
    position: '2027 Fall MS in ECE',
    academicProfile: 'SECRET_PROFILE_DETAIL_NCTU_IE'
  });

  assert.match(prompt, /CAPTION & TRANSLATION ONLY/i);
  assert.doesNotMatch(prompt, /SECRET_PROFILE_DETAIL_NCTU_IE/);
  assert.match(prompt, /Never invent experience/i);
});

test('CopilotProtocol: practice mode includes verified profile and anti-fabrication guardrails', () => {
  const prompt = protocol.buildCopilotSystemPrompt({
    mode: 'practice',
    replyLang: 'auto',
    position: protocol.DEFAULT_POSITION,
    academicProfile: protocol.DEFAULT_ACADEMIC_PROFILE
  });

  assert.match(prompt, /SPOKEN SCRIPT/i);
  assert.match(prompt, /National Chiao Tung University/);
  assert.match(prompt, /Linear Algebra/);
  assert.match(prompt, /Never invent experience/i);
});

test('CopilotProtocol: parseCopilotResponse enforces caption-only strip, spoken_script in practice, and fallback', () => {
  const modelTriedToSuggest = JSON.stringify({
    question_en: 'Why do you want to study ML?',
    translation_zh_tw: '你為什麼想研讀機器學習？',
    spoken_script: 'Hi, I graduated from NCTU in Industrial Engineering and Management.',
    keywords: ['NCTU IE', 'Linear Algebra', 'Engineering Math', 'ML/AI', 'Fall 2027', 'Extra6'],
    talking_points_en: ['Point 1', 'Point 2', 'Point 3', 'Point 4']
  });

  const captionResult = protocol.parseCopilotResponse(modelTriedToSuggest, {
    fallbackQuestionEn: 'Fallback Q',
    mode: 'caption-only'
  });
  assert.equal(captionResult.mode, 'caption-only');
  assert.equal(captionResult.question_en, 'Why do you want to study ML?');
  assert.equal(captionResult.translation_zh_tw, '你為什麼想研讀機器學習？');
  assert.equal(captionResult.spoken_script, '');
  assert.deepEqual(captionResult.keywords, []);
  assert.deepEqual(captionResult.talking_points_en, []);
  assert.equal(captionResult.parse_fallback, false);

  const practiceResult = protocol.parseCopilotResponse('```json\n' + modelTriedToSuggest + '\n```', {
    fallbackQuestionEn: 'Fallback Q',
    mode: 'practice'
  });
  assert.equal(practiceResult.mode, 'practice');
  assert.equal(practiceResult.spoken_script, 'Hi, I graduated from NCTU in Industrial Engineering and Management.');
  assert.deepEqual(practiceResult.keywords, ['NCTU IE', 'Linear Algebra', 'Engineering Math', 'ML/AI', 'Fall 2027']);
  assert.equal(practiceResult.talking_points_en.length, 3);
  assert.deepEqual(practiceResult.talking_points_en, ['Point 1', 'Point 2', 'Point 3']);

  const plainFallback = protocol.parseCopilotResponse('這是純文字口語稿回傳', {
    fallbackQuestionEn: 'Original spoken English',
    mode: 'practice'
  });
  assert.equal(plainFallback.question_en, 'Original spoken English');
  assert.equal(plainFallback.spoken_script, '這是純文字口語稿回傳');
  assert.deepEqual(plainFallback.talking_points_en, []);
  assert.equal(plainFallback.parse_fallback, true);
});

test('CopilotProtocol: extractGeminiText ignores thought blocks and buildGeminiRequestBody sets fast JSON config', () => {
  const mockGeminiResp = {
    candidates: [{
      content: {
        parts: [
          { thought: true, text: 'internal reasoning chain' },
          { text: '{"question_en":"Hi","translation_zh_tw":"你好","talking_points_en":[]}' }
        ]
      }
    }]
  };
  const extracted = protocol.extractGeminiText(mockGeminiResp);
  assert.equal(extracted, '{"question_en":"Hi","translation_zh_tw":"你好","talking_points_en":[]}');

  const reqBody = protocol.buildGeminiRequestBody({
    model: 'gemini-2.5-flash',
    systemPrompt: 'sys',
    contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
    expectJson: true
  });
  assert.equal(reqBody.generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(reqBody.generationConfig.thinkingConfig, { thinkingBudget: 0 });
});

test('CopilotProtocol: mergeTranscriptSegments deduplicates English/CJK boundaries and filters silence noise', () => {
  assert.equal(
    protocol.mergeTranscriptSegments('Hi, thanks for joining today. Could you tell', 'tell me about your academic background?'),
    'Hi, thanks for joining today. Could you tell me about your academic background?'
  );
  assert.equal(
    protocol.mergeTranscriptSegments('你大學念工業工程，為什麼後來會想', '後來會想往 AI 發展？'),
    '你大學念工業工程，為什麼後來會想往 AI 發展？'
  );
  assert.equal(protocol.mergeTranscriptSegments('Already heard', '[silence]'), 'Already heard');
  assert.equal(protocol.mergeTranscriptSegments('Already heard', '...'), 'Already heard');
  assert.equal(protocol.cleanTranscriptNoise('  (inaudible)  '), '');
});

test('CopilotProtocol: sanitizeFeedPayload strips secrets, CV, and talking points in caption-only mode', () => {
  const dirty = {
    mode: 'caption-only',
    status: 'DONE',
    question_en: 'Explain gradient descent.',
    translation_zh_tw: '請解釋梯度下降（gradient descent）。',
    talking_points_en: ['Should be stripped'],
    keyGemini: 'AIzaSECRET123456',
    apiKey: 'sk-secret',
    resume: 'FULL PRIVATE CV',
    customPrompt: 'PRIVATE PROMPT'
  };
  const clean = protocol.sanitizeFeedPayload(dirty);
  assert.deepEqual(clean.talking_points_en, []);
  assert.equal('keyGemini' in clean, false);
  assert.equal('apiKey' in clean, false);
  assert.equal('resume' in clean, false);
  assert.equal('customPrompt' in clean, false);
  assert.doesNotMatch(JSON.stringify(clean), /AIzaSECRET|sk-secret|FULL PRIVATE CV/);
});

test('Inline JS syntax check for index.html and lib/mobile-view.html', () => {
  for (const rel of ['index.html', 'lib/mobile-view.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)]
      .filter(m => !/\bsrc\s*=/.test(m[1]))
      .map(m => m[2]);
    assert.ok(scripts.length >= 1, `Expected inline script in ${rel}`);
    for (const code of scripts) {
      assert.doesNotThrow(() => new vm.Script(code, { filename: rel }));
    }
  }
});

test('CompanionServer: localhost bind, auth/401, no permissive CORS, read-only 405, live SSE, token rotation, stop', async () => {
  const srv = createCompanionServer({ heartbeatIntervalMs: 60000 });
  const st = await srv.start({ lanEnabled: false, port: 0 });

  try {
    assert.equal(st.running, true);
    assert.equal(st.host, '127.0.0.1');
    assert.equal(st.lanEnabled, false);
    assert.ok(st.token.length >= 32, 'Expected high-entropy session token');
    assert.equal(st.lanUrls.length, 0);

    const base = `http://127.0.0.1:${st.port}`;

    // Unauthorized requests must be blocked with 401 and no CORS wildcard
    for (const p of ['/', '/api/state', '/events']) {
      const r = await httpRequest(`${base}${p}`);
      assert.equal(r.status, 401, `Expected 401 on ${p}`);
      assert.equal(r.headers['access-control-allow-origin'], undefined);
    }
    const badTok = await httpRequest(`${base}/api/state?token=wrong-token`);
    assert.equal(badTok.status, 401);

    // Non-GET read-only enforcement
    const postRes = await httpRequest(`${base}/api/state?token=${encodeURIComponent(st.token)}`, { method: 'POST' });
    assert.equal(postRes.status, 405);

    // Authorized HTML view + security headers
    const htmlRes = await httpRequest(`${base}/?token=${encodeURIComponent(st.token)}`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.body, /Interview Copilot/);
    assert.equal(htmlRes.headers['x-content-type-options'], 'nosniff');
    assert.equal(htmlRes.headers['x-frame-options'], 'DENY');
    assert.equal(htmlRes.headers['access-control-allow-origin'], undefined);

    // /favicon.ico returns 204 without triggering spurious 401 in mobile Safari/Chrome
    const favRes = await httpRequest(`${base}/favicon.ico`);
    assert.equal(favRes.status, 204);

    // Live SSE streaming + sanitization check
    const receivedEvents = [];
    const sseEnded = new Promise((resolve) => {
      const req = http.get(`${base}/events?token=${encodeURIComponent(st.token)}`, (res) => {
        assert.equal(res.statusCode, 200);
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          buf += chunk;
          const blocks = buf.split('\n\n');
          buf = blocks.pop();
          for (const block of blocks) {
            const evMatch = block.match(/event:\s*(.+)/);
            const dataMatch = block.match(/data:\s*(.+)/);
            if (evMatch && dataMatch) {
              receivedEvents.push({ event: evMatch[1].trim(), data: JSON.parse(dataMatch[1]) });
            }
          }
          // After receiving initial state + published update, rotate token to test expiration
          if (receivedEvents.length === 2) {
            srv.rotateToken();
          }
        });
        res.on('end', () => resolve());
      });
      req.on('error', () => resolve());
    });

    // Wait briefly for SSE connect then publish a payload containing a secret + caption-only talking points
    await new Promise(r => setTimeout(r, 100));
    srv.publish({
      id: 'live-1',
      mode: 'caption-only',
      status: 'DONE',
      question_en: 'Could you explain overfitting?',
      translation_zh_tw: '可以解釋一下過擬合（overfitting）嗎？',
      talking_points_en: ['Should not leak'],
      keyGemini: 'AIza-MUST-NOT-LEAK',
      resume: 'PRIVATE-CV-MUST-NOT-LEAK'
    });

    await sseEnded;

    assert.ok(receivedEvents.length >= 3, `Expected >=3 SSE events, got ${receivedEvents.length}`);
    assert.equal(receivedEvents[1].event, 'state');
    assert.equal(receivedEvents[1].data.latest.question_en, 'Could you explain overfitting?');
    assert.deepEqual(receivedEvents[1].data.latest.talking_points_en, []);
    assert.doesNotMatch(JSON.stringify(receivedEvents[1].data), /AIza-MUST-NOT-LEAK|PRIVATE-CV-MUST-NOT-LEAK/);
    assert.equal(receivedEvents[2].event, 'session-expired');

    // Old token must now be rejected with 401; new token accepted
    const oldTokenCheck = await httpRequest(`${base}/api/state?token=${encodeURIComponent(st.token)}`);
    assert.equal(oldTokenCheck.status, 401);

    const newSt = srv.getStatus();
    assert.notEqual(newSt.token, st.token);
    const newTokenCheck = await httpRequest(`${base}/api/state?token=${encodeURIComponent(newSt.token)}`);
    assert.equal(newTokenCheck.status, 200);
  } finally {
    const stopped = await srv.stop();
    assert.equal(stopped.running, false);
  }
});

test('CompanionServer: authenticated /api/control forwards allowlisted actions and blocks unauthorized/unknown', async () => {
  const received = [];
  const srv = createCompanionServer({
    heartbeatIntervalMs: 60000,
    onControl: (cmd) => received.push(cmd)
  });
  const st = await srv.start({ bindMode: 'localhost', port: 0 });
  const base = `http://127.0.0.1:${st.port}`;

  function postJson(url, bodyObj) {
    return new Promise((resolve, reject) => {
      const payload = JSON.stringify(bodyObj);
      const req = http.request(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
      }, (res) => {
        let out = '';
        res.setEncoding('utf8');
        res.on('data', c => { out += c; });
        res.on('end', () => resolve({ status: res.statusCode, body: out }));
      });
      req.on('error', reject);
      req.end(payload);
    });
  }

  try {
    const unauth = await postJson(`${base}/api/control`, { action: 'toggle-listen' });
    assert.equal(unauth.status, 401);

    const badAction = await postJson(`${base}/api/control?token=${encodeURIComponent(st.token)}`, { action: 'rm-rf' });
    assert.equal(badAction.status, 400);

    const ok = await postJson(`${base}/api/control?token=${encodeURIComponent(st.token)}`, { action: 'set-mode', value: 'practice' });
    assert.equal(ok.status, 200);
    const ansNow = await postJson(`${base}/api/control?token=${encodeURIComponent(st.token)}`, { action: 'answer-now' });
    assert.equal(ansNow.status, 200);
    const nextQ = await postJson(`${base}/api/control?token=${encodeURIComponent(st.token)}`, { action: 'next-question' });
    assert.equal(nextQ.status, 200);
    assert.deepEqual(received, [
      { action: 'set-mode', value: 'practice' },
      { action: 'answer-now', value: '' },
      { action: 'next-question', value: '' }
    ]);
  } finally {
    await srv.stop();
  }
});
