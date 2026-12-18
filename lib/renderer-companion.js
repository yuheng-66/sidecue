// ══════════════════════════════════════════════
//  OLLAMA TEST
// ══════════════════════════════════════════════
async function testOllama() {
  const url  = (config.ollamaUrl || 'http://localhost:11434').replace(/\/+$/, '');
  const out  = document.getElementById('ollamaTestResult');
  if (out) { out.textContent = '⏳ Testing ' + url + ' ...'; out.style.color = 'var(--muted2)'; }
  try {
    const ctrl = new AbortController();
    const tid  = setTimeout(() => ctrl.abort(), 5000);
    const res  = await fetch(url + '/api/tags', { signal: ctrl.signal });
    clearTimeout(tid);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const models = (data.models || []).map(m => m.name);
    if (out) {
      out.textContent = '✓ OK · ' + models.length + ' models: ' + models.slice(0, 5).join(', ') + (models.length > 5 ? '…' : '');
      out.style.color = 'var(--green)';
    }
  } catch(err) {
    if (out) {
      const reason = err.name === 'AbortError' ? 'timeout (5s)' : err.message;
      out.textContent = '✗ ' + reason + ' — make sure Ollama is running';
      out.style.color = 'var(--red)';
    }
  }
}

// ══════════════════════════════════════════════
//  SCREENSHOT FLOW
// ══════════════════════════════════════════════
async function handleScreenshot(base64) {
  if (activeTab !== 'chat') switchTab('chat');
  readFormToConfig();
  if (isThinking) { aiBusyNote(); setStatus('READY', ''); return; }

  addScreenshotPreview(base64);
  await runAIExchange({
    userMsg: { role: 'user', content: 'What is the interview question or task in this screenshot? Return JSON with question_en, translation_zh_tw, and talking_points_en (empty array if caption-only).', _image: base64 },
    questionEn: '[Screenshot captured]',
    idleStatus: ['READY', ''],
    successStatus: ['DONE', 'done']
  });
}

// ══════════════════════════════════════════════
//  FOLLOW-UP & SAMPLE TEST
// ══════════════════════════════════════════════
async function sendFollowUp(text, opts = {}) {
  if (!text.trim()) return;
  if (isThinking) { aiBusyNote(); return; }
  readFormToConfig();
  addUserMessage(text);
  await runAIExchange({
    content: buildVoiceUserContent(text, 'INTERVIEWER'),
    questionEn: text.trim(),
    speaker: 'INTERVIEWER',
    isSample: Boolean(opts.isSample),
    idleStatus: ['READY', '']
  });
}

async function testGemini() {
  readFormToConfig();
  saveConfig();
  const out = document.getElementById('geminiTestResult');
  if (!config.keyGemini) {
    if (out) { out.textContent = '✗ Enter a Gemini API key first'; out.style.color = 'var(--red)'; }
    return;
  }
  const model = config.modelGemini || 'gemini-3.1-flash-lite';
  if (out) { out.textContent = `⏳ Testing ${model}...`; out.style.color = 'var(--muted2)'; }
  const t0 = performance.now();
  try {
    const body = CopilotProtocol.buildGeminiRequestBody({
      model,
      contents: [{ role: 'user', parts: [{ text: 'Reply with JSON: {"ok":true}' }] }],
      expectJson: true,
      maxOutputTokens: 64,
      temperature: 0
    });
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.keyGemini },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(`HTTP ${res.status}: ${e.error?.message || res.statusText}`);
    }
    const ms = Math.round(performance.now() - t0);
    if (out) { out.textContent = `✓ OK (${model}, ${ms}ms)`; out.style.color = 'var(--green)'; }
  } catch (err) {
    if (out) { out.textContent = `✗ ${(err.message || '').slice(0, 90)}`; out.style.color = 'var(--red)'; }
  }
}

// ══════════════════════════════════════════════
//  ELECTRON BRIDGE
// ══════════════════════════════════════════════
if (window.electron) {
  window.electron.onStartCapture(()      => setStatus('CAPTURING', 'capturing'));
  window.electron.onScreenshotReady(b64  => handleScreenshot(b64));
  window.electron.onToggleListen(()      => toggleRecord());  // same as the red Record button
  window.electron.onError(msg           => { addError(msg); setStatus('ERROR', 'error'); });
  window.electron.onClear(()            => clearChat());
  if (typeof window.electron.onFocusInput === 'function') {
    window.electron.onFocusInput(()     => focusChatInput());
  }
  if (typeof window.electron.onScrollChat === 'function') {
    window.electron.onScrollChat(dir    => scrollChat(dir));
  }
  if (typeof window.electron.onCompanionControl === 'function') {
    window.electron.onCompanionControl((cmd) => {
      if (!cmd || !cmd.action) return;
      if (cmd.action === 'toggle-listen') {
        if (config.answerMode !== 'auto') setAnswerMode('auto');
        toggleRecord();
      } else if (cmd.action === 'start-listen') {
        if (config.answerMode !== 'auto') setAnswerMode('auto');
        if (!isListening) startListening();
      } else if (cmd.action === 'stop-listen') {
        if (manualRecording) stopManualRecording();
        if (isListening) stopListening();
      } else if (cmd.action === 'answer-now') {
        triggerAnswerNow();
      } else if (cmd.action === 'next-question') {
        resetNextQuestion();
      } else if (cmd.action === 'set-mode') {
        setCopilotMode(cmd.value);
      } else if (cmd.action === 'set-reply-lang') {
        config.replyLang = CopilotProtocol.normalizeReplyLang(cmd.value);
        const sel = document.getElementById('replyLang');
        if (sel) sel.value = config.replyLang;
        saveConfig();
      } else if (cmd.action === 'set-audio-source') {
        config.audioSource = cmd.value === 'mic' ? 'mic' : 'system';
        saveConfig();
        resolveAudioInput(config.audioSource).then(resolved => {
          publishCompanionState({
            audio_source: resolved.actualSource,
            audio_device_label: resolved.label
          });
          if (isListening) {
            stopListening();
            startListening();
          }
        });
      } else if (cmd.action === 'run-sample') {
        const q = CopilotProtocol.SAMPLE_QUESTIONS[sampleIdx % CopilotProtocol.SAMPLE_QUESTIONS.length];
        sampleIdx += 1;
        sendFollowUp(q, { isSample: true });
      } else if (cmd.action === 'clear') {
        clearChat();
      }
    });
  }
}

// Scroll the chat up (-1) or down (1) by about a third of what's visible.
function scrollChat(dir) {
  if (activeTab !== 'chat') switchTab('chat');
  const step = Math.max(60, Math.round(chatMessagesEl.clientHeight * 0.35));
  // Instant, not smooth: a smooth scroll animation may not run while another app has focus.
  chatMessagesEl.scrollBy({ top: dir * step, behavior: 'auto' });
}

// Plain Up / Down arrows scroll the chat while the window has focus, unless you are
// typing: in the message box they only scroll when it's empty, other fields are left alone.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  if (e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
  if (activeTab !== 'chat') return;
  const el = document.activeElement;
  const typing = el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' ||
    (el.tagName === 'TEXTAREA' && !(el === userInput && userInput.value === '')));
  if (typing) return;
  e.preventDefault();
  scrollChat(e.key === 'ArrowUp' ? -1 : 1);
});

// Ctrl+Shift+Enter: open the chat tab and put the cursor in the message box.
function focusChatInput() {
  if (activeTab !== 'chat') switchTab('chat');
  userInput.focus();
  const end = userInput.value.length;
  userInput.setSelectionRange(end, end);
}

// ══════════════════════════════════════════════
//  UI HELPERS
// ══════════════════════════════════════════════
function setStatus(l, c) { badgeEl.textContent = l; badgeEl.className = 'badge' + (c ? ' ' + c : ''); }
function scroll() { setTimeout(() => chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight, 60); }

function addSysMsg(t) {
  const el = document.createElement('div'); el.className = 'sys-msg'; el.textContent = t;
  chatMessagesEl.appendChild(el); scroll();
}
function addUserMessage(t) {
  const el = document.createElement('div'); el.className = 'msg';
  el.innerHTML = `<div class="msg-meta"><div class="msg-role"><div class="role-dot" style="background:var(--accent2)"></div>YOU</div></div><div class="msg-body">${esc(t)}</div>`;
  chatMessagesEl.appendChild(el); scroll();
}
function addTranscribedMessage(t, speaker) {
  const label = speaker === 'INTERVIEWER' ? 'INTERVIEWER' : (speaker || 'HEARD');
  const icon  = speaker === 'INTERVIEWER' ? '🎧' : '🎙';
  const el = document.createElement('div'); el.className = 'msg';
  el.innerHTML = `<div class="msg-meta"><div class="msg-role"><div class="role-dot" style="background:var(--green)"></div>${esc(label)}</div></div><div class="msg-body transcribed">${icon} ${esc(t)}</div>`;
  chatMessagesEl.appendChild(el); scroll();
}
function addAIMessage(t, provider, model, latencyMs) {
  const el = document.createElement('div'); el.className = 'msg';
  const pt = provider ? `<span class="provider-tag">${esc(provider)}</span>` : '';
  const lt = Number.isFinite(latencyMs) ? `<span class="latency-tag">${(latencyMs / 1000).toFixed(1)}s</span>` : '';
  el.innerHTML = `<div class="msg-meta"><div class="msg-role"><div class="role-dot" style="background:var(--accent)"></div>AI ${pt}${lt}</div><button class="btn-copy">copy</button></div><div class="msg-body ai">${formatMd(t)}</div>`;
  chatMessagesEl.appendChild(el);
  el.querySelector('.btn-copy').addEventListener('click', function() { copyText(this, t); });
  scroll();
}
function addCopilotMessage(parsed, provider, model, latencyMs) {
  const el = document.createElement('div'); el.className = 'msg';
  const pt = provider ? `<span class="provider-tag">${esc(provider)}</span>` : '';
  const lt = Number.isFinite(latencyMs) ? `<span class="latency-tag">${(latencyMs / 1000).toFixed(1)}s</span>` : '';
  const modeTag = parsed.mode === 'practice'
    ? '<span class="provider-tag" style="color:#6ee7b7;border-color:rgba(0,229,160,0.45)">SCRIPT</span>'
    : '<span class="provider-tag" style="color:var(--accent);border-color:rgba(0,212,255,0.4)">CAPTION</span>';

  let bodyHtml = '<div class="copilot-card">';
  if (parsed.mode === 'practice' && parsed.spoken_script) {
    bodyHtml += `<div><div class="copilot-sec-label" style="color:#6ee7b7">可直接照唸逐字稿</div><div class="copilot-script">${esc(parsed.spoken_script)}</div></div>`;
  }
  if (parsed.question_en) {
    bodyHtml += `<div><div class="copilot-sec-label">Heard</div><div class="copilot-en">${esc(parsed.question_en)}</div></div>`;
  }
  if (parsed.translation_zh_tw) {
    bodyHtml += `<div><div class="copilot-sec-label">繁中翻譯 / 摘要</div><div class="copilot-zh">${esc(parsed.translation_zh_tw)}</div></div>`;
  }
  if (parsed.mode === 'caption-only') {
    bodyHtml += `<div class="copilot-caption-note">Caption-only mode active — spoken script suppressed.</div>`;
  }
  bodyHtml += '</div>';

  const copyPayload = [
    parsed.spoken_script || '',
    parsed.question_en ? `Heard: ${parsed.question_en}` : '',
    parsed.translation_zh_tw ? `繁中: ${parsed.translation_zh_tw}` : ''
  ].filter(Boolean).join('\n\n');

  el.innerHTML = `<div class="msg-meta"><div class="msg-role"><div class="role-dot" style="background:var(--accent)"></div>COPILOT ${modeTag}${pt}${lt}</div><button class="btn-copy">copy</button></div><div class="msg-body ai">${bodyHtml}</div>`;
  chatMessagesEl.appendChild(el);
  el.querySelector('.btn-copy').addEventListener('click', function() { copyText(this, copyPayload); });
  scroll();
}
function addThinking() {
  const el = document.createElement('div'); el.className = 'msg';
  el.innerHTML = `<div class="msg-role" style="font-family:var(--mono);font-size:9px;letter-spacing:.12em;text-transform:uppercase;display:flex;align-items:center;gap:5px"><div class="role-dot" style="background:var(--accent)"></div>AI</div><div class="thinking-wrap"><div class="dots"><span></span><span></span><span></span></div>Thinking...</div>`;
  chatMessagesEl.appendChild(el); scroll(); return el;
}
function addScreenshotPreview(b) {
  const el = document.createElement('div'); el.className = 'msg';
  el.innerHTML = `<div class="msg-role" style="font-family:var(--mono);font-size:9px;text-transform:uppercase;color:var(--muted2)">📸 SCREENSHOT</div><img class="screenshot-thumb" src="data:image/png;base64,${b}"/>`;
  chatMessagesEl.appendChild(el); scroll();
}
function addError(msg) {
  const el = document.createElement('div'); el.className = 'err-msg'; el.textContent = '⚠ ' + msg;
  chatMessagesEl.appendChild(el); scroll();
}
function clearChat() {
  turnEpoch += 1;
  liveTurnBuffer = '';
  turnCompleted = false;
  lastLiveTransZh = '';
  lastSttLatencyMs = null;
  slicePipeline.resetEpoch(turnEpoch);
  liveTranslator.reset(turnEpoch);
  renderDesktopLiveBanner({ visible: false });
  chatMessagesEl.innerHTML = '';
  messages = [];
  addSysMsg('Chat cleared.');
  if (window.electron && typeof window.electron.companionClear === 'function') {
    try { window.electron.companionClear(config.copilotMode); } catch (_) {}
  }
}

let listenBarEl = null;
function showListenBar() {
  if (listenBarEl) return;
  listenBarEl = document.createElement('div'); listenBarEl.className = 'listen-bar'; listenBarEl.id = 'listenBar';
  listenBarEl.innerHTML = `<div class="listen-wave"><span></span><span></span><span></span><span></span><span></span></div>Auto answer is on: answers when the speaker pauses (Ctrl+Shift+L to stop)`;
  chatMessagesEl.prepend(listenBarEl);
}
function removeListenBar() { document.getElementById('listenBar')?.remove(); listenBarEl = null; }

// Recording bar in the chat while a question is being recorded (Ctrl+Shift+L / red button).
let recBarEl = null;
function showRecBar() {
  if (!recBarEl || !recBarEl.isConnected) {
    recBarEl = document.createElement('div'); recBarEl.className = 'listen-bar rec-bar';
    recBarEl.innerHTML = `<div class="listen-wave"><span></span><span></span><span></span><span></span><span></span></div><span class="rec-text"></span>`;
    chatMessagesEl.appendChild(recBarEl); scroll();
  }
  recBarEl.querySelector('.rec-text').textContent =
    `🔴 Recording question ${formatDuration(Date.now() - manualStartTime)} · Ctrl+Shift+L — stop & answer`;
}
function removeRecBar() { recBarEl?.remove(); recBarEl = null; }
function updateListenStatus(active) {
  const el = document.getElementById('listenStatus');
  if (el) {
    if (config.answerMode === 'auto') {
      el.textContent = active
        ? '🟢 Auto answer is on · speaker pauses → AI answers · Ctrl+Shift+L to stop'
        : '⚡ Tap above or Ctrl+Shift+L to turn on auto answer';
    } else {
      el.textContent = '🎯 Tap above or Ctrl+Shift+L — start / stop';
    }
  }
  if (!manualRecording) updateRecordUI(false);
}
function addTranscriptLog(t) {
  const log = document.getElementById('transcriptLog');
  if (!log) return;
  const p = log.querySelector('span');
  if (p) p.remove();
  const el = document.createElement('div');
  el.textContent = `[${new Date().toLocaleTimeString()}] ${t}`;
  log.appendChild(el); log.scrollTop = log.scrollHeight;
}

function formatMd(t) {
  let h = esc(t);
  h = h.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, l, c) => `<pre><code>${c.trim()}</code></pre>`);
  h = h.replace(/`([^`]+)`/g, '<code>$1</code>');
  h = h.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  h = h.replace(/^#{1,3} (.+)$/gm, '<strong style="display:block;margin-top:8px;color:var(--accent)">$1</strong>');
  h = h.replace(/\n/g, '<br>');
  return h;
}
function esc(t) { return String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function copyText(btn, t) {
  navigator.clipboard.writeText(t).then(() => {
    const o = btn.textContent; btn.textContent = 'copied!'; btn.style.color = 'var(--green)';
    setTimeout(() => { btn.textContent = o; btn.style.color = ''; }, 1500);
  });
}


// ══════════════════════════════════════════════
//  MOBILE COMPANION SERVER CONTROLS
// ══════════════════════════════════════════════
function renderUrlList(container, urls) {
  container.innerHTML = '';
  urls.forEach(url => {
    const row = document.createElement('div');
    row.className = 'companion-url-row';
    const inp = document.createElement('input');
    inp.type = 'text'; inp.readOnly = true; inp.value = url;
    const btn = document.createElement('button');
    btn.className = 'btn-test'; btn.textContent = 'Copy';
    btn.addEventListener('click', () => copyText(btn, url));
    row.appendChild(inp); row.appendChild(btn);
    container.appendChild(row);
  });
}

let selectedQrUrl = '';
function renderCompanionQr(st) {
  const qrBox = document.getElementById('companionQrBox');
  const qrTabs = document.getElementById('companionQrTabs');
  const qrSvg = document.getElementById('companionQrSvg');
  const qrLabel = document.getElementById('companionQrUrlLabel');
  if (!qrBox || !qrTabs || !qrSvg || !qrLabel || typeof QrSvg === 'undefined') return;

  const choices = [];
  if (Array.isArray(st.tailscaleUrls)) {
    st.tailscaleUrls.forEach((u, idx) => choices.push({ label: idx === 0 ? 'Tailscale' : `Tailscale ${idx + 1}`, url: u }));
  }
  if (Array.isArray(st.lanUrls)) {
    st.lanUrls.forEach((u, idx) => choices.push({ label: idx === 0 ? 'Wi-Fi LAN' : `LAN ${idx + 1}`, url: u }));
  }
  if (st.localUrl) choices.push({ label: 'Localhost', url: st.localUrl });

  if (!choices.length) {
    qrBox.style.display = 'none';
    return;
  }

  if (!choices.some(c => c.url === selectedQrUrl)) {
    selectedQrUrl = choices[0].url;
  }

  qrTabs.innerHTML = '';
  if (choices.length > 1) {
    choices.forEach(c => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'qr-tab' + (c.url === selectedQrUrl ? ' active' : '');
      btn.textContent = c.label;
      btn.addEventListener('click', () => {
        selectedQrUrl = c.url;
        renderCompanionQr(st);
      });
      qrTabs.appendChild(btn);
    });
  }

  try {
    qrSvg.innerHTML = QrSvg.renderQrSvg(selectedQrUrl, { size: 172, margin: 4 });
    qrLabel.textContent = selectedQrUrl;
    qrBox.style.display = 'flex';
  } catch (_) {
    qrBox.style.display = 'none';
  }
}

function renderCompanionStatus(st) {
  const statusEl = document.getElementById('companionStatusText');
  const clientsEl = document.getElementById('companionClientsText');
  const linksBox = document.getElementById('companionLinksBox');
  const localSection = document.getElementById('companionLocalSection');
  const localInput = document.getElementById('companionLocalUrl');
  const tsSection = document.getElementById('companionTsSection');
  const tsList = document.getElementById('companionTsList');
  const lanSection = document.getElementById('companionLanSection');
  const lanList = document.getElementById('companionLanList');
  const bmEl = document.getElementById('companionBindMode');
  if (!st || !statusEl) return;

  if (st.running) {
    const modeLabel = st.bindMode === 'tailscale'
      ? `Tailscale ${st.host}:${st.port}`
      : st.bindMode === 'lan' ? `LAN + Tailscale :${st.port}` : `localhost :${st.port}`;
    statusEl.textContent = `Status: RUNNING (${modeLabel})`;
    statusEl.style.color = 'var(--green)';
    clientsEl.textContent = `${st.clientsCount || 0} connected`;
    if (bmEl && st.bindMode) bmEl.value = st.bindMode;
    linksBox.style.display = 'flex';

    renderCompanionQr(st);

    if (st.localUrl) {
      localSection.style.display = 'flex';
      localInput.value = st.localUrl;
    } else {
      localSection.style.display = 'none';
    }

    if (Array.isArray(st.tailscaleUrls) && st.tailscaleUrls.length) {
      tsSection.style.display = 'flex';
      renderUrlList(tsList, st.tailscaleUrls);
    } else {
      tsSection.style.display = 'none';
    }

    if (Array.isArray(st.lanUrls) && st.lanUrls.length) {
      lanSection.style.display = 'flex';
      renderUrlList(lanList, st.lanUrls);
    } else {
      lanSection.style.display = 'none';
    }
  } else {
    selectedQrUrl = '';
    statusEl.textContent = 'Status: STOPPED';
    statusEl.style.color = 'var(--muted2)';
    clientsEl.textContent = '0 connected';
    linksBox.style.display = 'none';
  }
}

async function refreshCompanionStatus() {
  if (!window.electron || typeof window.electron.companionGetStatus !== 'function') return;
  try { renderCompanionStatus(await window.electron.companionGetStatus()); } catch (_) {}
}


// Initialize persisted config, UI bindings, and local .env / profile.md hydration after all modules load
initCoreConfigAndUI();
bindCoreUIEvents();

// Input events
btnSend.addEventListener('click', () => {
  const t = userInput.value.trim(); if (!t) return;
  userInput.value = ''; userInput.style.height = 'auto';
  sendFollowUp(t);
});
btnSampleQ?.addEventListener('click', () => {
  const q = CopilotProtocol.SAMPLE_QUESTIONS[sampleIdx % CopilotProtocol.SAMPLE_QUESTIONS.length];
  sampleIdx += 1;
  sendFollowUp(q, { isSample: true });
});
userInput.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); btnSend.click(); } });
userInput.addEventListener('input', () => { userInput.style.height = 'auto'; userInput.style.height = userInput.scrollHeight + 'px'; });
btnClear.addEventListener('click', () => clearChat());

// Manual record + Gemini/Ollama test wiring
document.getElementById('btnManualRecord')?.addEventListener('click', toggleRecord);
applyAnswerModeUI();   // after all state vars exist (manualRecording is declared further up)
document.getElementById('btnTestGemini')?.addEventListener('click', testGemini);
document.getElementById('btnTestOllama')?.addEventListener('click', testOllama);

document.getElementById('silenceThresh')?.addEventListener('change', (e) => {
  config.silenceThresh = parseInt(e.target.value, 10) || 800;
  saveConfig();
});
document.getElementById('liveSliceMs')?.addEventListener('change', (e) => {
  config.liveSliceMs = parseInt(e.target.value, 10) || 1500;
  saveConfig();
});
document.getElementById('liveTranslateEnabled')?.addEventListener('change', (e) => {
  config.liveTranslate = !!e.target.checked;
  saveConfig();
});

document.getElementById('btnOnboardingKey')?.addEventListener('click', () => {
  if (activeTab !== 'chat') switchTab('chat');
  settingsPanelEl.classList.remove('collapsed');
  btnToggleSet.classList.add('active');
  config.settingsOpen = true;
  applyWindowMode('full');
  document.getElementById('keyGemini')?.focus();
});
document.getElementById('btnOnboardingCopyUrl')?.addEventListener('click', function() {
  copyText(this, 'https://aistudio.google.com/apikey');
});
document.getElementById('btnOnboardingMobile')?.addEventListener('click', () => switchTab('mobile'));
document.getElementById('btnOnboardingDismiss')?.addEventListener('click', () => {
  config.onboardingDismissed = true;
  saveConfig();
  updateOnboardingCard();
});
updateOnboardingCard();


document.getElementById('companionBindMode')?.addEventListener('change', (e) => {
  config.companionBindMode = e.target.value || 'localhost';
  saveConfig();
});
document.getElementById('btnCompanionStart')?.addEventListener('click', async () => {
  if (!window.electron?.companionStart) return;
  const bindMode = document.getElementById('companionBindMode')?.value || 'localhost';
  config.companionBindMode = bindMode;
  saveConfig();
  try {
    const st = await window.electron.companionStart({ bindMode });
    renderCompanionStatus(st);
    publishCompanionState({ ...lastFeedState, mode: config.copilotMode });
  } catch (err) {
    addError('Companion server failed: ' + err.message);
  }
});
document.getElementById('btnCompanionStop')?.addEventListener('click', async () => {
  if (!window.electron?.companionStop) return;
  renderCompanionStatus(await window.electron.companionStop());
});
document.getElementById('btnCompanionRotate')?.addEventListener('click', async () => {
  if (!window.electron?.companionRotateToken) return;
  renderCompanionStatus(await window.electron.companionRotateToken());
});
document.getElementById('btnCompanionPreview')?.addEventListener('click', () => {
  const mode = CopilotProtocol.normalizeMode(config.copilotMode);
  const fixture = {
    id: 'fixture-' + Date.now(),
    mode,
    status: 'DONE',
    speaker: 'INTERVIEWER',
    question_en: CopilotProtocol.SAMPLE_QUESTIONS[0],
    translation_zh_tw: '請介紹一個你主導或深度參與的高難度技術專案，以及你在架構或效能上的取捨。（[範例預覽]）',
    spoken_script: mode === 'practice'
      ? 'Recently I rebuilt an audio streaming pipeline where latency and ordering traded off.'
      : '',
    keywords: mode === 'practice' ? ['Latency', 'Pipeline', 'Ordering', 'Trade-offs'] : [],
    talking_points_en: [],
    latency_ms: 0,
    stt_latency_ms: 420,
    is_partial_translation: false,
    provider: 'fixture',
    model: 'offline-sample',
    is_sample: true
  };
  publishCompanionState(fixture);
  refreshCompanionStatus();
});
document.getElementById('btnCopyLocalUrl')?.addEventListener('click', function() {
  const val = document.getElementById('companionLocalUrl')?.value || '';
  if (val) copyText(this, val);
});
setInterval(() => { if (activeTab === 'mobile') refreshCompanionStatus(); }, 4000);

// ESC stops manual recording
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && manualRecording) {
    e.preventDefault();
    stopManualRecording();
  }
});

// Load local gitignored .env API keys, profile.md, and optional --autolisten startup
(async function hydrateLocalEnvAndBoot() {
  if (!window.electron) return;
  try {
    if (typeof window.electron.getLocalEnvKeys === 'function') {
      const envKeys = await window.electron.getLocalEnvKeys();
      if (envKeys && typeof envKeys === 'object') {
        let changed = false;
        ALL_PROVIDERS.forEach(p => {
          const kName = cfgKey(p);
          if (!config[kName] && typeof envKeys[kName] === 'string' && envKeys[kName].trim()) {
            config[kName] = envKeys[kName].trim();
            const el = document.getElementById(kName);
            if (el) el.value = config[kName];
            updateKeyStatus(p, config[kName]);
            if (p === 'groq') {
              const ag = document.getElementById('keyGroqAudio');
              if (ag) ag.value = config[kName];
              const ksAg = document.getElementById('ks-groq-audio');
              if (ksAg) ksAg.className = 'key-status active';
            }
            changed = true;
          }
        });
        if (changed) {
          saveConfig();
          renderPriorityList();
          updateProviderIndicator();
          updateOnboardingCard();
        }
      }
    }
    await refreshLocalProfile();
    if (typeof window.electron.getLaunchFlags === 'function') {
      const flags = await window.electron.getLaunchFlags();
      if (flags && flags.autoListen) {
        config.copilotMode = 'practice';
        config.answerMode = 'auto';
        config.audioSource = 'system';
        saveConfig();
        applyCopilotModeUI();
        applyAnswerModeUI();
        // Wait briefly for audio device enumeration then start hands-free listening
        setTimeout(() => { if (!isListening) startListening(); }, 600);
      }
    }
  } catch (_) {}
})();
