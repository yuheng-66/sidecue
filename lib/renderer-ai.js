// ══════════════════════════════════════════════
//  AI PROVIDERS
// ══════════════════════════════════════════════
function getProviderOrder() {
  // Only the providers the user clicked, in click order. Nothing picked → all, default order.
  const order = (Array.isArray(config.providerOrder) && config.providerOrder.length)
    ? [...config.providerOrder]
    : ['gemini','groq','zai','anthropic','openai','deepseek','ollama'];
  return order.filter(p => p !== 'ollama' || config.ollamaEnabled);
}
function getKey(p) {
  return config[cfgKey(p)] || '';
}
function getModel(p) {
  return config[cfgModel(p)] || '';
}

// Which providers can actually read an image (so screenshots aren't silently dropped).
// Groq/Ollama depend on the selected model — gpt-oss / most Ollama models are text-only.
function providerSupportsVision(p) {
  if (p === 'anthropic' || p === 'gemini' || p === 'openai') return true;
  if (p === 'groq')   return /vision|llama-4|scout|maverick|llava/i.test(config.modelGroq || '');
  if (p === 'ollama') return /llava|vision|moondream|bakllava|minicpm|qwen2.*vl/i.test(config.ollamaModel || '');
  if (p === 'zai')    return /vision|4\.5v|^glm-4\.6/i.test(config.modelZai || '');
  return false; // deepseek: text-only
}

function aiBusyNote() {
  addSysMsg('⏳ Please wait — previous request is still processing.');
}

// Keep memory bounded: cap history and drop base64 images from all but the latest.
function trimMessages() {
  const MAX = 40;
  if (messages.length > MAX) messages = messages.slice(-MAX);
  let keptImage = false;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i] && messages[i]._image) {
      if (keptImage) delete messages[i]._image;
      else keptImage = true;
    }
  }
}

// Single serialized path for every AI request (voice, manual, screenshot, follow-up).
// Supports aborting stale in-flight requests so newer questions or "Answer Now" never wait.
async function runAIExchange(opts = {}) {
  const idle = opts.idleStatus || ['READY', ''];
  if (isThinking) {
    if (opts.interruptible && activeReplyAbort) {
      try { activeReplyAbort.abort(); } catch (_) {}
      // Brief yield for previous finally block to reset state
      await new Promise(r => setTimeout(r, 30));
    } else {
      aiBusyNote(); setStatus(idle[0], idle[1]); return;
    }
  }
  isThinking = true;
  if (btnSend) btnSend.disabled = true;

  const ctrl = new AbortController();
  activeReplyAbort = ctrl;
  await refreshLocalProfile();
  const activeMode = CopilotProtocol.normalizeMode(config.copilotMode);
  const rawQuestionEn = String(opts.questionEn || opts.content || '').trim();
  const userMsg = opts.userMsg || { role: 'user', content: opts.content || '' };
  messages.push(userMsg);
  trimMessages();

  const exchangeId = 'msg-' + Date.now();
  const startedAt = performance.now();
  const thinking = addThinking();
  setStatus('THINKING', 'thinking');
  const existingLiveTrans = !opts.isSample && lastLiveTransZh ? lastLiveTransZh : '';
  publishCompanionState({
    id: exchangeId,
    mode: activeMode,
    status: 'THINKING',
    speaker: opts.speaker || '',
    question_en: rawQuestionEn,
    translation_zh_tw: existingLiveTrans || '正在生成中…',
    is_partial_translation: Boolean(existingLiveTrans),
    spoken_script: activeMode === 'practice' ? '正在生成開口與關鍵字…' : '',
    keywords: [],
    talking_points_en: [],
    latency_ms: null,
    is_sample: Boolean(opts.isSample),
    live_caption_active: false
  });

  try {
    const { text, provider, model } = await askAI(messages, { expectJson: !opts.rawMarkdown, signal: ctrl.signal });
    if (ctrl.signal.aborted) {
      thinking.remove();
      return;
    }
    const latencyMs = Math.round(performance.now() - startedAt);
    messages.push({ role: 'assistant', content: text });
    trimMessages();
    thinking.remove();

    if (opts.rawMarkdown) {
      addAIMessage(text, provider, model, latencyMs);
    } else {
      const parsed = CopilotProtocol.parseCopilotResponse(text, {
        fallbackQuestionEn: rawQuestionEn,
        mode: activeMode
      });
      addCopilotMessage(parsed, provider, model, latencyMs);
      const newerLiveActive = !opts.isSample && !turnCompleted && Boolean(liveTurnBuffer);
      publishCompanionState({
        id: exchangeId,
        mode: parsed.mode,
        status: isListening ? 'LISTENING' : 'DONE',
        speaker: opts.speaker || '',
        question_en: newerLiveActive ? liveTurnBuffer : parsed.question_en,
        translation_zh_tw: newerLiveActive ? (lastLiveTransZh || parsed.translation_zh_tw) : parsed.translation_zh_tw,
        spoken_script: parsed.spoken_script,
        keywords: parsed.keywords,
        talking_points_en: parsed.talking_points_en,
        latency_ms: latencyMs,
        stt_latency_ms: Number.isFinite(opts.sttLatencyMs) ? opts.sttLatencyMs : lastSttLatencyMs,
        is_partial_translation: newerLiveActive ? Boolean(lastLiveTransZh) : false,
        provider,
        model,
        is_sample: Boolean(opts.isSample),
        live_caption_active: newerLiveActive
      });
      if (!newerLiveActive) {
        renderDesktopLiveBanner({ visible: false });
      }
    }

    if (opts.successStatus) {
      setStatus(opts.successStatus[0], opts.successStatus[1]);
      setTimeout(() => setStatus(idle[0], idle[1]), 2000);
    } else {
      setStatus(idle[0], idle[1]);
    }
  } catch (err) {
    thinking.remove();
    const i = messages.indexOf(userMsg);
    if (i >= 0) messages.splice(i, 1);
    if (ctrl.signal.aborted || err.name === 'AbortError') {
      return;
    }
    addError(err.message);
    setStatus('ERROR', 'error');
    publishCompanionState({
      id: exchangeId,
      mode: activeMode,
      status: 'ERROR',
      question_en: rawQuestionEn,
      translation_zh_tw: '處理失敗：' + String(err.message || 'Unknown error').slice(0, 160),
      talking_points_en: [],
      live_caption_active: false
    });
    setTimeout(() => setStatus(idle[0], idle[1]), 3000);
  } finally {
    if (activeReplyAbort === ctrl) {
      activeReplyAbort = null;
      isThinking = false;
      if (btnSend) btnSend.disabled = false;
    }
  }
}

async function askAI(msgs, opts = {}) {
  // Keep a bit more context for follow-ups. Drop empty turns: every provider rejects a
  // message without text with a 400, and one bad turn would break the whole chat.
  const trimmed = msgs.slice(-6).filter(m => m._image || (typeof m.content === 'string' && m.content.trim()));
  const errors = [];

  // If the request includes a screenshot, prefer vision-capable providers so the
  // image isn't dropped. Fall back to the full order only if none support vision.
  let order = getProviderOrder();
  if (trimmed.some(m => m._image)) {
    const vision = order.filter(providerSupportsVision);
    if (vision.length) order = vision;
    else addSysMsg('⚠ No selected provider can see images — response will be text-only. Add Gemini/Groq/OpenAI/Anthropic.');
  }

  for (const provider of order) {
    try {
      let result, model;
      if (provider === 'ollama') {
        if (!config.ollamaEnabled || !config.ollamaModel) continue;
        model = config.ollamaModel;
        result = await callOllama(model, trimmed, opts);
      } else {
        const key = getKey(provider);
        if (!key) continue;
        model = getModel(provider);
        result = await callProvider(provider, key, model, trimmed, opts);
      }
      // A blank answer (e.g. a reasoning model that used its whole budget thinking) must not
      // reach the chat history — treat it as a failure and try the next provider.
      if (typeof result !== 'string' || !result.trim()) throw new Error('empty response');
      return { text: result, provider, model };
    } catch(err) {
      const msg = err.message || '';
      const is429 = /429|rate.?limit|quota|exceeded|tokens? per/i.test(msg);
      errors.push(`${provider}: ${msg.slice(0, 80)}`);
      addSysMsg(`⚡ ${provider} → ${msg.slice(0, 100)}`);
      if (is429) await new Promise(r => setTimeout(r, 500));
    }
  }

  throw new Error('All providers unavailable. ' + (errors[0] || 'Check API keys / whether Ollama is running.'));
}

// Ollama — local, no key, no rate limits. Requires `ollama serve` running on host.
async function callOllama(model, msgs, opts = {}) {
  const base = (config.ollamaUrl || 'http://localhost:11434').replace(/\/+$/, '');
  const sys = opts.systemPrompt !== undefined ? opts.systemPrompt : buildSystemPrompt();
  const apiMsgs = [];
  if (sys) apiMsgs.push({ role: 'system', content: sys });
  apiMsgs.push(...msgs.filter(m => !m._image).map(m => ({ role: m.role, content: m.content })));
  const res = await fetch(base + '/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: apiMsgs, stream: false }),
    signal: opts.signal
  });
  if (!res.ok) {
    const t = await res.text().catch(() => res.statusText);
    throw new Error(`Ollama ${res.status}: ${t.slice(0, 150)}`);
  }
  const d = await res.json();
  if (d?.message?.content) return d.message.content;
  throw new Error('Ollama: unexpected response — model installed? (ollama pull ' + model + ')');
}

async function callProvider(p, k, m, msgs, opts = {}) {
  if (p === 'groq')      return callGroq(k, m, msgs, opts);
  if (p === 'anthropic') return callAnthropic(k, m, msgs, opts);
  if (p === 'gemini')    return callGemini(k, m, msgs, opts);
  if (p === 'openai')    return callOpenAI(k, m, msgs, opts);
  if (p === 'deepseek')  return callDeepseek(k, m, msgs, opts);
  if (p === 'zai')       return callZai(k, m, msgs, opts);
  throw new Error('Unknown provider: ' + p);
}

// Groq — OpenAI-compatible (supports vision on gpt-oss models)
async function callGroq(key, model, msgs, opts = {}) {
  const sys = opts.systemPrompt !== undefined ? opts.systemPrompt : buildSystemPrompt();
  const apiMsgs = sys ? [{ role: 'system', content: sys }] : [];
  apiMsgs.push(...msgs.map(m => m._image
      ? { role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${m._image}` } }, { type: 'text', text: m.content }] }
      : { role: m.role, content: m.content }));
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
    body: JSON.stringify({ model, max_tokens: opts.maxOutputTokens || 1200, messages: apiMsgs }),
    signal: opts.signal
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(`${res.status}: ${e.error?.message || res.statusText}`); }
  return (await res.json()).choices[0].message.content;
}

async function callAnthropic(key, model, msgs, opts = {}) {
  const sys = opts.systemPrompt !== undefined ? opts.systemPrompt : buildSystemPrompt();
  const apiMsgs = msgs.map(m => m._image
    ? { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: m._image } }, { type: 'text', text: m.content }] }
    : { role: m.role, content: m.content });
  // Anthropic requires the first message to be a 'user' turn — drop any leading
  // assistant messages left over after slice(-6), otherwise it 400s mid-conversation.
  while (apiMsgs.length && apiMsgs[0].role !== 'user') apiMsgs.shift();
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    // Newer Claude models think before answering and thinking counts toward max_tokens,
    // so leave room for both — 1200 could be spent entirely on thinking.
    body: JSON.stringify({ model, max_tokens: opts.maxOutputTokens || 8000, system: sys, messages: apiMsgs }),
    signal: opts.signal
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(`${res.status}: ${e.error?.message || res.statusText}`); }
  const d = await res.json();
  if (d.stop_reason === 'refusal') throw new Error('Anthropic: request declined');
  // content[0] is a 'thinking' block on Sonnet 5.5 / Opus 5.5 — collect the text blocks instead.
  const text = (d.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  if (!text) throw new Error(`Anthropic: empty response (${d.stop_reason || 'unknown'})`);
  return text;
}

const geminiChatSelector = CaptionPipeline.createModelSelector([
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest'
]);

const geminiTranscribeSelector = CaptionPipeline.createModelSelector(
  Array.isArray(CopilotProtocol.GEMINI_TRANSCRIBE_MODELS)
    ? CopilotProtocol.GEMINI_TRANSCRIBE_MODELS
    : ['gemini-3.1-flash-lite', 'gemini-transcribe-1', 'gemini-3.5-transcribe']
);

async function callGemini(key, model, msgs, opts = {}) {
  const contents = [];
  for (const m of msgs) {
    const role = m.role === 'assistant' ? 'model' : 'user';
    const parts = m._image
      ? [{ inline_data: { mime_type: 'image/png', data: m._image } }, { text: m.content }]
      : [{ text: m.content }];
    if (contents.length && contents[contents.length - 1].role === role)
      contents[contents.length - 1].parts.push(...parts);
    else contents.push({ role, parts });
  }

  // Fast fallback chain with failure cooldown so unhealthy models are skipped automatically
  const requested = [model];
  for (const fb of ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest']) {
    if (!requested.includes(fb)) requested.push(fb);
  }
  const candidates = geminiChatSelector.getOrdered(requested);
  const sys = opts.systemPrompt !== undefined ? opts.systemPrompt : buildSystemPrompt();

  let lastErr = null;
  for (const candidateModel of candidates) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent`;
    const sendReq = async (disableThinking) => {
      const body = CopilotProtocol.buildGeminiRequestBody({
        model: candidateModel,
        systemPrompt: sys,
        contents,
        expectJson: opts.expectJson !== false,
        maxOutputTokens: opts.maxOutputTokens,
        temperature: opts.temperature,
        disableThinking
      });
      return fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal: opts.signal
      });
    };

    let res = await sendReq(true);
    if (!res.ok && res.status === 400) {
      const errJson = await res.json().catch(() => ({}));
      const errMsg = errJson.error?.message || res.statusText;
      // Retry once without thinkingConfig (some Gemini models return generic 400 INVALID_ARGUMENT)
      res = await sendReq(false);
      if (!res.ok && res.status === 400) {
        const retryJson = await res.json().catch(() => ({}));
        lastErr = new Error(`400: ${retryJson.error?.message || errMsg}`);
        geminiChatSelector.markFailure(candidateModel);
        continue;
      }
    }
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      lastErr = new Error(`${res.status}: ${e.error?.message || res.statusText}`);
      if (res.status === 503 || res.status === 404 || res.status === 429) {
        geminiChatSelector.markFailure(candidateModel);
        continue;
      }
      throw lastErr;
    }
    const d = await res.json();
    const txt = CopilotProtocol.extractGeminiText(d);
    if (txt) {
      geminiChatSelector.markSuccess(candidateModel);
      return txt;
    }
    geminiChatSelector.markFailure(candidateModel);
    lastErr = new Error('Gemini: unexpected empty response');
  }
  throw lastErr || new Error('Gemini unavailable');
}

async function callOpenAI(key, model, msgs, opts = {}) {
  const sys = opts.systemPrompt !== undefined ? opts.systemPrompt : buildSystemPrompt();
  const apiMsgs = sys ? [{ role: 'system', content: sys }] : [];
  apiMsgs.push(...msgs.map(m => m._image
      ? { role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${m._image}` } }, { type: 'text', text: m.content }] }
      : { role: m.role, content: m.content }));
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
    body: JSON.stringify({ model, max_tokens: opts.maxOutputTokens || 1200, messages: apiMsgs }),
    signal: opts.signal
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(`${res.status}: ${e.error?.message || res.statusText}`); }
  return (await res.json()).choices[0].message.content;
}

async function callDeepseek(key, model, msgs, opts = {}) {
  const sys = opts.systemPrompt !== undefined ? opts.systemPrompt : buildSystemPrompt();
  const apiMsgs = sys ? [{ role: 'system', content: sys }] : [];
  apiMsgs.push(...msgs.map(m => ({ role: m.role, content: m.content })));
  const res = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
    body: JSON.stringify({ model, max_tokens: opts.maxOutputTokens || 1200, messages: apiMsgs }),
    signal: opts.signal
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(`${res.status}: ${e.error?.message || res.statusText}`); }
  return (await res.json()).choices[0].message.content;
}

// Z.ai (Zhipu) — OpenAI-compatible. Free tier for GLM-4.5-Flash. Auth: Bearer token.
// Docs: https://docs.z.ai/guides/overview/quick-start
async function callZai(key, model, msgs, opts = {}) {
  const sys = opts.systemPrompt !== undefined ? opts.systemPrompt : buildSystemPrompt();
  const apiMsgs = sys ? [{ role: 'system', content: sys }] : [];
  apiMsgs.push(...msgs.filter(m => !m._image).map(m => ({ role: m.role, content: m.content })));
  const res = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
    body: JSON.stringify({ model, max_tokens: opts.maxOutputTokens || 1200, messages: apiMsgs, stream: false }),
    signal: opts.signal
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(`${res.status}: ${e.error?.message || res.statusText}`); }
  return (await res.json()).choices[0].message.content;
}

// ══════════════════════════════════════════════
//  GROQ WHISPER TRANSCRIPTION
// ══════════════════════════════════════════════
async function transcribeWithGroq(audioBlob) {
  const key = config.keyGroq;
  if (!key) throw new Error('Groq API key not set');

  // Convert to wav-compatible format if needed
  const formData = new FormData();
  // Groq accepts webm — use it directly
  formData.append('file', audioBlob, 'audio.webm');
  formData.append('model', 'whisper-large-v3-turbo');
  if (config.whisperLang) formData.append('language', config.whisperLang);
  formData.append('response_format', 'json');

  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${key}` },
    body: formData
  });

  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error(`Whisper ${res.status}: ${e.error?.message || res.statusText}`);
  }
  const d = await res.json();
  return d.text?.trim() || '';
}

// OpenAI Whisper — fallback transcription
async function transcribeWithOpenAI(audioBlob) {
  const key = config.keyOpenAI;
  if (!key) throw new Error('OpenAI key not set');
  const fd = new FormData();
  fd.append('file', audioBlob, 'audio.webm');
  fd.append('model', 'whisper-1');
  if (config.whisperLang) fd.append('language', config.whisperLang);
  fd.append('response_format', 'json');
  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${key}` },
    body: fd
  });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error(`OpenAI Whisper ${res.status}: ${e.error?.message || res.statusText}`);
  }
  return (await res.json()).text?.trim() || '';
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

// Gemini multimodal — high-accuracy cumulative transcription using gemini-3.1-flash-lite primary + sticky fallback + 10s timeout.
async function transcribeWithGemini(audioBlob) {
  const key = config.keyGemini;
  if (!key) throw new Error('Gemini key not set');
  const b64 = await blobToBase64(audioBlob);
  if (!b64) throw new Error('Gemini: empty audio');
  const langHint = config.whisperLang ? ` The spoken language is "${config.whisperLang}".` : '';
  const sttPrompt = `Transcribe the spoken words verbatim in the original spoken language (English or Traditional Chinese). Output ONLY the clean spoken text with proper punctuation, no timestamps, no labels, and no commentary. If there is only silence, background music, or unintelligible noise with no clear speech, output an empty string.${langHint}`;
  const candidates = geminiTranscribeSelector.getOrdered();

  let lastErr = null;
  for (const model of candidates) {
    const genCfg = { maxOutputTokens: 350, temperature: 0 };
    if (/^gemini-(2\.5-flash|3\.1-flash-lite)/i.test(model)) {
      genCfg.thinkingConfig = { thinkingBudget: 0 };
    }
    const body = {
      contents: [{ role: 'user', parts: [
        { inline_data: { mime_type: (audioBlob.type || 'audio/webm').split(';')[0], data: b64 } },
        { text: sttPrompt }
      ] }],
      generationConfig: genCfg
    };
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 10000);
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal: ctrl.signal
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        lastErr = new Error(`Gemini audio ${res.status}: ${e.error?.message || res.statusText}`);
        if (res.status === 503 || res.status === 404 || res.status === 429) {
          geminiTranscribeSelector.markFailure(model);
          continue;
        }
        throw lastErr;
      }
      const d = await res.json();
      geminiTranscribeSelector.markSuccess(model);
      return CopilotProtocol.cleanTranscriptNoise(CopilotProtocol.extractGeminiText(d));
    } catch (err) {
      if (err && err.name === 'AbortError') {
        lastErr = new Error(`Gemini audio timeout (${model})`);
        geminiTranscribeSelector.markFailure(model);
        continue;
      }
      throw err;
    } finally {
      clearTimeout(tid);
    }
  }
  throw lastErr || new Error('Gemini transcription unavailable');
}

async function translateCaptionFast(text, signal) {
  const prompt = CopilotProtocol.buildLiveTranslatePrompt(text);
  const msgs = [{ role: 'user', content: prompt }];
  const order = getProviderOrder();
  for (const p of order) {
    try {
      if (p === 'ollama') {
        if (!config.ollamaEnabled || !config.ollamaModel) continue;
        return await callOllama(config.ollamaModel, msgs, { systemPrompt: '', signal });
      }
      const key = getKey(p);
      if (!key) continue;
      const model = p === 'gemini' ? (config.modelGemini || 'gemini-3.1-flash-lite') : getModel(p);
      return await callProvider(p, key, model, msgs, {
        systemPrompt: '',
        expectJson: false,
        maxOutputTokens: 180,
        temperature: 0.1,
        signal
      });
    } catch (err) {
      if (signal?.aborted || (err && err.name === 'AbortError')) throw err;
    }
  }
  return '';
}

// True if any transcription-capable provider has a key.
function canTranscribe() {
  return !!(config.keyGemini || config.keyGroq || config.keyOpenAI);
}

// Try available transcription providers following provider priority (Gemini-first by default).
async function transcribeAudio(audioBlob) {
  const map = {
    gemini: ['Gemini',         () => transcribeWithGemini(audioBlob)],
    groq:   ['Groq Whisper',   () => transcribeWithGroq(audioBlob)],
    openai: ['OpenAI Whisper', () => transcribeWithOpenAI(audioBlob)]
  };
  const baseOrder = getProviderOrder().filter(p => p in map);
  ['gemini', 'groq', 'openai'].forEach(p => { if (!baseOrder.includes(p)) baseOrder.push(p); });

  const attempts = [];
  for (const p of baseOrder) {
    if (getKey(p)) attempts.push(map[p]);
  }
  if (!attempts.length) throw new Error('No voice transcription key. Add a Gemini, Groq, or OpenAI key.');

  const errs = [];
  for (const [name, fn] of attempts) {
    try {
      const t = await fn();
      return (t || '').trim();
    } catch (e) {
      errs.push(`${name}: ${(e.message || '').slice(0, 70)}`);
    }
  }
  throw new Error('Transcription failed → ' + errs.join(' · '));
}

// Wrap a transcript with the structured Copilot protocol prompt.
function buildVoiceUserContent(transcript, speaker) {
  return CopilotProtocol.buildCopilotUserPrompt(transcript, {
    mode: config.copilotMode,
    speaker
  });
}
