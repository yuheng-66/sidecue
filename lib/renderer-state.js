// Modular renderer state, config, and core UI helpers (loaded after lib/qr-svg.js)

// ══════════════════════════════════════════════
//  CONFIG & STATE
// ══════════════════════════════════════════════
let config = {
  keyGroq:'', keyAnthropic:'', keyGemini:'', keyOpenAI:'', keyDeepseek:'', keyZai:'',
  modelGroq:'openai/gpt-oss-20b',
  modelAnthropic:'claude-sonnet-5-5',
  modelGemini:'gemini-3.1-flash-lite',
  modelOpenAI:'gpt-4o-mini',
  modelDeepseek:'deepseek-chat',
  modelZai:'glm-4.5-flash',
  primaryProvider:'gemini',
  providerOrder:['gemini'],
  copilotMode: CopilotProtocol.DEFAULT_MODE, // 'caption-only' (default) | 'practice' (Spoken Script)
  replyLang: 'auto', // 'auto' | 'zh-TW' | 'en'
  position: CopilotProtocol.DEFAULT_POSITION,
  resume: CopilotProtocol.DEFAULT_ACADEMIC_PROFILE,
  customPrompt:'',
  audioDeviceId:'',
  audioSource: 'system', // 'system' (BlackHole loopback) | 'mic'
  diarize: false,
  interviewerDeviceId:'',
  myMicDeviceId:'',
  settingsOpen: true,
  silenceThresh: 1300,
  liveSliceMs: 2500,
  liveTranslate: true,
  onboardingDismissed: false,
  answerMode: 'manual',   // 'manual' = tap to start / tap to stop, 'auto' = answer on every pause
  whisperLang: '',
  companionBindMode: 'localhost',
  ollamaEnabled: false,
  ollamaModel: 'llama3.1:8b',
  ollamaUrl: 'http://localhost:11434'
};

const ALL_PROVIDERS = ['groq','anthropic','gemini','openai','deepseek','zai'];
const ORDERABLE_PROVIDERS = ['groq','anthropic','gemini','openai','deepseek','zai','ollama'];
const PROVIDER_NAMES = {groq:'Groq',anthropic:'Anthropic',gemini:'Gemini',openai:'OpenAI',deepseek:'DeepSeek',zai:'Z.ai',ollama:'Ollama'};
const PROVIDER_DOTS  = {groq:'dot-groq',anthropic:'dot-anthropic',gemini:'dot-gemini',openai:'dot-openai',deepseek:'dot-deepseek',zai:'dot-zai',ollama:'dot-ollama'};
// Config/DOM suffix per provider. NOTE: openai -> 'OpenAI' (not 'Openai'); a naive
// capitalize produced 'keyOpenai'/'modelOpenai' and silently broke the OpenAI provider.
const CFG_SUFFIX = {groq:'Groq',anthropic:'Anthropic',gemini:'Gemini',openai:'OpenAI',deepseek:'Deepseek',zai:'Zai'};
function cfgKey(p)   { return 'key'   + (CFG_SUFFIX[p] || (p[0].toUpperCase() + p.slice(1))); }
function cfgModel(p) { return 'model' + (CFG_SUFFIX[p] || (p[0].toUpperCase() + p.slice(1))); }

// Normalize config.providerOrder: keep only known providers, dedupe.
// The list holds just the providers the user clicked, in click order (may be empty).
function normalizeProviderOrder() {
  let order = Array.isArray(config.providerOrder) ? config.providerOrder.filter(p => ORDERABLE_PROVIDERS.includes(p)) : [];
  order = [...new Set(order)];
  config.providerOrder = order;
  config.primaryProvider = order[0] || '';
}

let messages = [], isThinking = false, isListening = false, activeTab = 'chat';

// Audio recording state
let mediaRecorder    = null;
let audioChunks      = [];
let currentStream    = null;
let analyserCtx      = null;
let analyserNode     = null;
let silenceInterval  = null;   // setInterval id for silence detection (robust while window hidden)
let autoMaxTimer     = null;   // hard cap so an auto chunk always flushes
let isRecordingChunk = false;
let audioQueue       = Promise.resolve();   // auto mode: process chunks one by one, in order
let listenStarting   = false;  // guard against double Ctrl+Shift+L before isListening is set
let liveTurnBuffer   = '';     // accumulates rolling captions within the current question turn
let turnCompleted    = false;  // true after reply triggered, so next speech starts a fresh turn
let turnEpoch        = 0;      // incremented on next-question/clear to drop stale slices
let currentSliceHasSpeech = false;
let pendingStopMode  = 'final'; // 'partial' | 'final' | 'discard'
let activeReplyAbort = null;
let lastLiveTransZh  = '';
let lastSttLatencyMs = null;
function getLiveSliceMs() { return Math.max(1200, parseInt(config.liveSliceMs, 10) || 2500); }

// Diarization: a separate monitor on MY mic (voice-activity only) so the app knows
// when the user is speaking vs the interviewer. The interviewer channel is the one
// that gets transcribed and answered.
let myMicStream   = null;
let myMicCtx      = null;
let myMicNode     = null;
let myMicInterval = null;
let userSpeaking  = false;

// ── DOM refs ──
const chatPaneEl      = document.getElementById('chatPane');
const audioPaneEl     = document.getElementById('audioPane');
const mobilePaneEl    = document.getElementById('mobilePane');
const settingsPanelEl = document.getElementById('settingsPanel');
const chatMessagesEl  = document.getElementById('chatMessages');
const badgeEl         = document.getElementById('badge');
const btnSave         = document.getElementById('btnSaveSettings');
const btnToggleSet    = document.getElementById('btnToggleSettings');
const btnSend         = document.getElementById('btnSend');
const btnClear        = document.getElementById('btnClearChat');
const btnSampleQ      = document.getElementById('btnSampleQ');
const userInput       = document.getElementById('userInput');
const volBar          = document.getElementById('volBar');

let lastFeedState = {
  id: 'init',
  timestamp: Date.now(),
  mode: CopilotProtocol.DEFAULT_MODE,
  status: 'READY',
  speaker: '',
  question_en: '',
  translation_zh_tw: '',
  spoken_script: '',
  keywords: [],
  talking_points_en: [],
  latency_ms: null,
  provider: '',
  model: '',
  is_sample: false,
  audio_source: 'system',
  audio_device_label: 'System Audio'
};
let sampleIdx = 0;


let localProfileText = '';

async function refreshLocalProfile() {
  if (!window.electron || typeof window.electron.getLocalProfile !== 'function') return;
  try {
    const info = await window.electron.getLocalProfile();
    if (info && info.exists && info.text) {
      localProfileText = info.text;
    } else {
      localProfileText = '';
    }
  } catch (_) {}
}

// ══════════════════════════════════════════════
//  HELPERS
// ══════════════════════════════════════════════
function updateKeyStatus(p, v) {
  const el = document.getElementById('ks-' + p);
  if (el) el.className = 'key-status ' + (v && v.trim().length > 6 ? 'active' : 'inactive');
  updateOnboardingCard();
}

function updateOnboardingCard() {
  const card = document.getElementById('onboardingCard');
  if (!card) return;
  const hasAny = ALL_PROVIDERS.some(p => {
    const val = config[cfgKey(p)] || document.getElementById(cfgKey(p))?.value || '';
    return String(val).trim().length > 6;
  }) || Boolean(config.ollamaEnabled);
  card.classList.toggle('hidden', hasAny || Boolean(config.onboardingDismissed));
}

// Groq key is shared between chat settings and audio tab
function syncGroqKey(val) {
  config.keyGroq = val.trim();
  const mainEl = document.getElementById('keyGroq');
  if (mainEl) mainEl.value = val;
  const audioEl = document.getElementById('ks-groq-audio');
  if (audioEl) audioEl.className = 'key-status ' + (val.trim().length > 6 ? 'active' : 'inactive');
  saveConfig();
}

function saveConfig() {
  try { localStorage.setItem('ghost-v3', JSON.stringify(config)); } catch(e) {}
}

function readFormToConfig() {
  // Only overwrite keys if the field actually has a value — never erase saved keys
  ALL_PROVIDERS.forEach(p => {
    const el = document.getElementById(cfgKey(p));
    if (el && el.value.trim()) config[cfgKey(p)] = el.value.trim();
  });
  ['modelGroq','modelAnthropic','modelGemini','modelOpenAI','modelDeepseek','modelZai',
   'position','resume','customPrompt'].forEach(id => {
    const el = document.getElementById(id);
    if (el && el.value !== undefined) config[id] = el.value.trim ? el.value.trim() : el.value;
  });
  config.silenceThresh = parseInt(document.getElementById('silenceThresh')?.value || 1300, 10);
  config.liveSliceMs = parseInt(document.getElementById('liveSliceMs')?.value || 2500, 10);
  const ltEl = document.getElementById('liveTranslateEnabled');
  if (ltEl) config.liveTranslate = !!ltEl.checked;
  const wlEl = document.getElementById('whisperLang');
  if (wlEl) config.whisperLang = wlEl.value;   // '' = auto-detect (don't coerce to a language)
  const devEl = document.getElementById('audioDeviceLive');
  if (devEl && devEl.value) config.audioDeviceId = devEl.value;
  // Diarization: separate interviewer / my-mic sources
  config.diarize = !!document.getElementById('diarizeEnabled')?.checked;
  const ivEl = document.getElementById('interviewerDevice');
  if (ivEl && ivEl.value) config.interviewerDeviceId = ivEl.value;
  const mmEl = document.getElementById('myMicDevice');
  if (mmEl && mmEl.value) config.myMicDeviceId = mmEl.value;
  // Sync groq key from audio tab field
  const agEl = document.getElementById('keyGroqAudio');
  if (agEl && agEl.value.trim()) config.keyGroq = agEl.value.trim();
  // Ollama (no key — just enabled flag + model name)
  config.ollamaEnabled = !!document.getElementById('ollamaEnabled')?.checked;
  const om = document.getElementById('ollamaModel');
  if (om) config.ollamaModel = om.value.trim() || 'llama3.1:8b';
  const ou = document.getElementById('ollamaUrl');
  if (ou) config.ollamaUrl = ou.value.trim() || 'http://localhost:11434';
}

// Render model chips. Click order = priority: first clicked is #1, then #2, #3…
function renderPriorityList() {
  const host = document.getElementById('providerPriority');
  if (!host) return;
  if (!Array.isArray(config.providerOrder)) normalizeProviderOrder();
  host.innerHTML = '';
  ORDERABLE_PROVIDERS.forEach(p => {
    const rank = config.providerOrder.indexOf(p);
    const enabled = p === 'ollama' ? !!config.ollamaEnabled : !!getKey(p);
    const chip = document.createElement('span');
    chip.className = 'prio-chip' + (rank >= 0 ? ' sel' : '') + (enabled ? '' : ' off');
    chip.title = enabled ? '' : (p === 'ollama' ? 'Ollama disabled' : 'No API key');
    chip.innerHTML =
      (rank >= 0 ? `<span class="prio-rank">${rank + 1}</span>` : `<span class="provider-dot ${PROVIDER_DOTS[p]}"></span>`) +
      `${PROVIDER_NAMES[p] || p}`;
    chip.addEventListener('click', () => toggleProvider(p));
    host.appendChild(chip);
  });
  if (config.providerOrder.length) {
    const reset = document.createElement('button');
    reset.className = 'prio-reset';
    reset.title = 'Reset order';
    reset.textContent = '↺';
    reset.addEventListener('click', () => { config.providerOrder = []; onPriorityChanged(); });
    host.appendChild(reset);
  } else {
    const hint = document.createElement('div');
    hint.className = 'prio-hint';
    hint.textContent = 'Nothing selected — all providers with keys will be tried in default order.';
    host.appendChild(hint);
  }
}

function toggleProvider(p) {
  const arr = config.providerOrder;
  const i = arr.indexOf(p);
  if (i >= 0) arr.splice(i, 1);
  else {
    arr.push(p);
    // Selecting Ollama means the user wants it used — enable it.
    if (p === 'ollama' && !config.ollamaEnabled) {
      config.ollamaEnabled = true;
      const chk = document.getElementById('ollamaEnabled');
      if (chk) chk.checked = true;
    }
  }
  onPriorityChanged();
}

function onPriorityChanged() {
  config.primaryProvider = config.providerOrder[0] || '';
  saveConfig();
  renderPriorityList();
  updateProviderIndicator();
}

// ══════════════════════════════════════════════
//  TABS
// ══════════════════════════════════════════════
function switchTab(name) {
  activeTab = name;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  chatPaneEl.classList.toggle('hidden',   name !== 'chat');
  audioPaneEl.classList.toggle('hidden',  name !== 'audio');
  mobilePaneEl.classList.toggle('hidden', name !== 'mobile');
  btnToggleSet.style.display = name === 'chat' ? '' : 'none';
  if (name === 'mobile') refreshCompanionStatus();
}

// ══════════════════════════════════════════════
//  COPILOT MODE — Caption Only (default) vs Practice Hints
// ══════════════════════════════════════════════
function applyCopilotModeUI() {
  const mode = CopilotProtocol.normalizeMode(config.copilotMode);
  config.copilotMode = mode;
  document.querySelectorAll('#copilotModeSwitch .copilot-mode-btn').forEach(b => {
    b.classList.remove('active-caption', 'active-practice');
    if (b.dataset.cmode === mode) {
      b.classList.add(mode === 'practice' ? 'active-practice' : 'active-caption');
    }
  });
}

function setCopilotMode(mode) {
  const next = CopilotProtocol.normalizeMode(mode);
  if (config.copilotMode === next) return;
  config.copilotMode = next;
  saveConfig();
  applyCopilotModeUI();
  addSysMsg(next === 'practice'
    ? '🎙 Mode switched: Spoken Script (direct read-aloud draft grounded in your profile, no bullet hints)'
    : '💬 Mode switched: Caption & Translation Only (script hidden)');
  publishCompanionState({
    ...lastFeedState,
    id: lastFeedState.id,
    mode: next,
    spoken_script: next === 'practice' ? lastFeedState.spoken_script : '',
    keywords: next === 'practice' ? lastFeedState.keywords : [],
    talking_points_en: next === 'practice' ? lastFeedState.talking_points_en : [],
    timestamp: Date.now()
  });
}


function publishCompanionState(partial) {
  const merged = CopilotProtocol.sanitizeFeedPayload({
    ...lastFeedState,
    ...partial,
    mode: CopilotProtocol.normalizeMode(partial?.mode || config.copilotMode),
    timestamp: partial?.timestamp || Date.now()
  });
  lastFeedState = merged;
  if (window.electron && typeof window.electron.companionPublish === 'function') {
    try { window.electron.companionPublish(merged); } catch (_) {}
  }
}

// ══════════════════════════════════════════════
//  SETTINGS TOGGLE
// ══════════════════════════════════════════════

// ══════════════════════════════════════════════
//  SAVE & START
// ══════════════════════════════════════════════
// Switch the Electron window between the full side-panel and the small compact square.
function applyWindowMode(mode) {
  document.body.classList.toggle('compact', mode === 'compact');
  if (window.electron && typeof window.electron.setWindowMode === 'function') {
    try { window.electron.setWindowMode(mode); } catch (e) {}
  }
}


function updateProviderIndicator() {
  const el = document.getElementById('providerIndicator');
  if (!el) return;
  // Show the first provider that will actually be tried.
  const p = getProviderOrder().find(x => x === 'ollama' ? config.ollamaEnabled : getKey(x));
  if (p) { el.textContent = p.toUpperCase(); el.style.display = 'block'; return; }
  el.style.display = 'none';
}

// ══════════════════════════════════════════════
//  AUDIO DEVICES
// ══════════════════════════════════════════════
async function loadAudioDevices() {
  try {
    // Briefly open the mic only to unlock device labels, then release it immediately
    // so we don't leave the microphone active (which would light the OS mic indicator).
    const probe = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
    if (probe) probe.getTracks().forEach(t => t.stop());
    const devs = await navigator.mediaDevices.enumerateDevices();
    const inputs = devs.filter(d => d.kind === 'audioinput');
    // Populate the main device select plus the two diarization selects from the same list.
    [['audioDeviceLive', 'audioDeviceId'],
     ['interviewerDevice', 'interviewerDeviceId'],
     ['myMicDevice', 'myMicDeviceId']].forEach(([selId, cfgId]) => {
      const sel = document.getElementById(selId);
      if (!sel) return;
      sel.innerHTML = '';
      inputs.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || 'Microphone ' + d.deviceId.slice(0, 6);
        if (config[cfgId] === d.deviceId) opt.selected = true;
        sel.appendChild(opt);
      });
    });
  } catch(e) {}
}

function applyDiarizeUI() {
  const box = document.getElementById('diarizeDevices');
  if (box) box.style.display = config.diarize ? 'flex' : 'none';
}

// ══════════════════════════════════════════════
//  ANSWER MODE — Manual vs Auto answer
// ══════════════════════════════════════════════
function setAnswerMode(mode) {
  if (mode !== 'auto') mode = 'manual';
  if (config.answerMode === mode) return;
  // Stop whatever is running in the old mode so the mic is never captured twice.
  if (manualRecording) stopManualRecording();
  if (isListening) stopListening();
  config.answerMode = mode;
  saveConfig();
  applyAnswerModeUI();
}

function applyAnswerModeUI() {
  const mode = config.answerMode === 'auto' ? 'auto' : 'manual';
  document.querySelectorAll('#answerModeSwitch .mode-btn')
    .forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  const hint = document.getElementById('answerModeHint');
  if (hint) {
    hint.textContent = mode === 'auto'
      ? 'Press Ctrl+Shift+L once. The app keeps listening and answers every time the speaker pauses. Press again to stop.' +
        ' If it cuts a question in the middle, set Silence threshold below to 2.5s.' +
        (config.diarize ? '' : ' Tip: turn on "Distinguish interviewer\'s voice" below, so it does not answer your own words.')
      : 'Press Ctrl+Shift+L to start recording a question, press again to stop and get the answer.';
  }
  updateListenStatus(isListening);
}

// One entry point for Ctrl+Shift+L and the record button, whatever the mode.
async function toggleRecord() {
  if (manualRecording) return stopManualRecording();
  if (isListening)     return stopListening();
  if (manualStarting || listenStarting) return;   // still opening the mic
  if (config.answerMode === 'auto') await startListening();
  else await startManualRecording();
}

// ══════════════════════════════════════════════
//  SYSTEM PROMPT
// ══════════════════════════════════════════════
function buildSystemPrompt() {
  return CopilotProtocol.buildCopilotSystemPrompt({
    mode: config.copilotMode,
    replyLang: config.replyLang,
    position: config.position,
    academicProfile: localProfileText || config.resume,
    customPrompt: config.customPrompt
  });
}


function bindCoreUIEvents() {
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => switchTab(t.dataset.tab)));
  document.querySelectorAll('#copilotModeSwitch .copilot-mode-btn')
    .forEach(b => b.addEventListener('click', () => setCopilotMode(b.dataset.cmode)));
  document.getElementById('replyLang')?.addEventListener('change', (e) => {
    config.replyLang = CopilotProtocol.normalizeReplyLang(e.target.value);
    saveConfig();
  });
  applyCopilotModeUI();
  btnToggleSet.addEventListener('click', () => {
    const collapsed = settingsPanelEl.classList.contains('collapsed');
    settingsPanelEl.classList.toggle('collapsed', !collapsed);
    btnToggleSet.classList.toggle('active', collapsed);
    config.settingsOpen = collapsed;
    saveConfig();
    // Opening settings restores the full panel window so everything is usable again.
    if (collapsed) applyWindowMode('full');
  });
  btnSave.addEventListener('click', () => {
    readFormToConfig();
    const hasKey = ALL_PROVIDERS.some(p => config[cfgKey(p)]);
    if (!hasKey && !config.ollamaEnabled) { alert('Enter at least one API key OR enable Ollama'); return; }
    config.settingsOpen = false;
    saveConfig();
    renderPriorityList();
    settingsPanelEl.classList.add('collapsed');
    btnToggleSet.classList.remove('active');
    updateProviderIndicator();
    updateOnboardingCard();
    addSysMsg(config.answerMode === 'auto'
      ? '✓ Session started · Screenshot: Ctrl+Shift+Space · Auto answer: Ctrl+Shift+L (on / off)'
      : '✓ Session started · Screenshot: Ctrl+Shift+Space · Record question: Ctrl+Shift+L (start / stop)');
    setStatus('READY', '');
    applyWindowMode('compact');  // shrink to the small semi-transparent session square
  });
  document.getElementById('btnRefreshDevices')?.addEventListener('click', loadAudioDevices);
  document.getElementById('diarizeEnabled')?.addEventListener('change', (e) => {
    config.diarize = e.target.checked;
    saveConfig();
    applyDiarizeUI();
    // If we're mid-session, restart listening so the new source layout takes effect.
    if (isListening) { stopListening(); startListening(); }
    applyAnswerModeUI();
  });
  document.querySelectorAll('#answerModeSwitch .mode-btn')
    .forEach(b => b.addEventListener('click', () => setAnswerMode(b.dataset.mode)));
}

function initCoreConfigAndUI() {
  // ══════════════════════════════════════════════
  //  INIT — load saved config
  // ══════════════════════════════════════════════
  try {
    const saved = JSON.parse(localStorage.getItem('ghost-v3') || '{}');
    Object.assign(config, saved);
    // Migrate legacy configs that only had a single primaryProvider (no ordered list yet).
    if (!Array.isArray(saved.providerOrder) && saved.primaryProvider) {
      config.providerOrder = [saved.primaryProvider, ...ORDERABLE_PROVIDERS.filter(p => p !== saved.primaryProvider)];
    }
    config.copilotMode = CopilotProtocol.normalizeMode(config.copilotMode);
    config.replyLang   = CopilotProtocol.normalizeReplyLang(config.replyLang);
    if (saved.position === undefined) config.position = CopilotProtocol.DEFAULT_POSITION;
    if (saved.resume === undefined)   config.resume   = CopilotProtocol.DEFAULT_ACADEMIC_PROFILE;
    // Migrate overly short silence/slice defaults that clipped multi-sentence questions
    if (saved.silenceThresh === 1800 || saved.silenceThresh === 800 || saved.silenceThresh === 1000) config.silenceThresh = 1300;
    if (saved.liveSliceMs === 1500 || saved.liveSliceMs === 1200) config.liveSliceMs = 2500;
    // Migrate deprecated/congested Gemini defaults to live-verified 3.1 Flash Lite
    if (['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-3.5-flash-lite'].includes(config.modelGemini)) {
      config.modelGemini = 'gemini-3.1-flash-lite';
    }
    // Drop outdated Anthropic model ids that no longer exist (would 400).
    if (['claude-sonnet-4-6', 'claude-opus-4-6'].includes(config.modelAnthropic)) {
      config.modelAnthropic = 'claude-sonnet-5-5';
    }
    normalizeProviderOrder();

    const fields = ['keyGroq','keyAnthropic','keyGemini','keyOpenAI','keyDeepseek','keyZai',
      'modelGroq','modelAnthropic','modelGemini','modelOpenAI','modelDeepseek','modelZai',
      'position','resume','customPrompt','silenceThresh','liveSliceMs','whisperLang','replyLang','ollamaModel','ollamaUrl'];
    fields.forEach(id => {
      const el = document.getElementById(id);
      if (el && config[id] !== undefined) el.value = config[id];
    });
    const liveTransChk = document.getElementById('liveTranslateEnabled');
    if (liveTransChk) liveTransChk.checked = config.liveTranslate !== false;
    const bmEl = document.getElementById('companionBindMode');
    if (bmEl && config.companionBindMode) bmEl.value = config.companionBindMode;
    const ollamaChk = document.getElementById('ollamaEnabled');
    if (ollamaChk) ollamaChk.checked = !!config.ollamaEnabled;

    const diarChk = document.getElementById('diarizeEnabled');
    if (diarChk) diarChk.checked = !!config.diarize;
    applyDiarizeUI();

    // Sync groq key to audio tab display
    if (config.keyGroq) {
      const el = document.getElementById('keyGroqAudio');
      if (el) el.value = config.keyGroq;
      updateKeyStatus('groq', config.keyGroq);
      document.getElementById('ks-groq-audio').className = 'key-status ' + (config.keyGroq.length > 6 ? 'active' : 'inactive');
    }

    // Key dots
    ALL_PROVIDERS.forEach(p => {
      const k = config[cfgKey(p)];
      if (k) updateKeyStatus(p, k);
    });

    renderPriorityList();

    // Settings: always open on startup so user always sees their keys
    // User can collapse manually with ⚙ button
  } catch(e) {}

  // Ensure the priority list renders even if the init try/catch above bailed early.
  if (!document.getElementById('providerPriority')?.children.length) {
    normalizeProviderOrder();
    renderPriorityList();
  }

  loadAudioDevices();
}
