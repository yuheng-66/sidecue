(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CopilotProtocol = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_MODE = 'caption-only';
  const ALLOWED_MODES = ['caption-only', 'practice'];
  const ALLOWED_REPLY_LANGS = ['auto', 'zh-TW', 'en'];

  const DEFAULT_POSITION = 'Software / ML Engineer or Graduate Program Candidate';

  // Generic public-safe template — users replace this in Settings or gitignored local profile.md.
  const DEFAULT_ACADEMIC_PROFILE = [
    'Education: [Your Degree, Major, and University — edit in Settings or local profile.md].',
    'Experience / Projects: [Add 2-4 verified internships, research projects, or production systems].',
    'Target Role / Program: [Add your target degree or engineering role].',
    'Note: Replace or append with your actual CV, SOP, and verified projects before using Spoken Script mode.'
  ].join('\n');

  const GEMINI_MODELS = [
    { id: 'gemini-3.1-flash-lite', label: '3.1 Flash Lite (Fastest ⚡)' },
    { id: 'gemini-3.5-flash-lite', label: '3.5 Flash Lite ⚡' },
    { id: 'gemini-flash-lite-latest', label: 'Flash-Lite Latest' },
    { id: 'gemini-3.8-flash', label: '3.8 Flash' },
    { id: 'gemini-4-neon', label: '4 Neon (Paid) 🧠' }
  ];

  const GEMINI_TRANSCRIBE_MODELS = [
    'gemini-3.1-flash-lite',
    'gemini-transcribe-1',
    'gemini-3.5-transcribe'
  ];

  function cleanTranscriptNoise(text) {
    let t = String(text || '').trim();
    if (!t) return '';
    // Strip SRT / WebVTT timestamp lines that fallback STT models occasionally hallucinate
    t = t.replace(/\b\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?\s*(?:-->|-)\s*\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?\b/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) return '';
    // Drop pure silence / non-speech tags or lone punctuation
    if (/^[\[\(（【]?\s*(silence|inaudible|noise|music|applause|blank_audio|靜音|無聲|雜音)\s*[\]\)）】]?\.?$/i.test(t)) {
      return '';
    }
    if (/^[.,!?;:。，！？；：、\s\-_…]+$/.test(t)) return '';
    return t;
  }

  // Merge rolling STT slices cleanly and deduplicate 1-4 overlapping boundary words/chars.
  function mergeTranscriptSegments(existing, incoming) {
    const a = String(existing || '').trim();
    const b = cleanTranscriptNoise(incoming);
    if (!b) return a;
    if (!a) return b;

    const norm = (s) => s.toLowerCase().replace(/[.,!?;:'"“”‘’。，！？、]/g, '');

    // Word-level boundary overlap (handles English & space-separated text)
    const aWords = a.split(/\s+/);
    const bWords = b.split(/\s+/);
    const maxW = Math.min(5, aWords.length, bWords.length);
    for (let k = maxW; k >= 1; k--) {
      const aTail = aWords.slice(-k).map(norm).join(' ');
      const bHead = bWords.slice(0, k).map(norm).join(' ');
      if (aTail && aTail === bHead) {
        const rest = bWords.slice(k).join(' ');
        return rest ? `${a} ${rest}` : a;
      }
    }

    // Character-level boundary overlap (handles CJK text without spaces)
    const isCjkTail = /[\u4e00-\u9fff]$/.test(a);
    const isCjkHead = /^[\u4e00-\u9fff]/.test(b);
    if (isCjkTail && isCjkHead) {
      const maxC = Math.min(8, a.length, b.length);
      for (let k = maxC; k >= 1; k--) {
        if (a.slice(-k) === b.slice(0, k)) {
          return a + b.slice(k);
        }
      }
      return a + b;
    }

    return `${a} ${b}`;
  }

  const SAMPLE_QUESTIONS = [
    'Could you walk me through a challenging technical project you built and the key trade-offs you made?',
    'Why are you interested in this role or graduate program, and what strengths do you bring?',
    'Tell me about a time you debugged a tricky performance or reliability issue from end to end.'
  ];

  function normalizeMode(mode) {
    return mode === 'practice' ? 'practice' : DEFAULT_MODE;
  }

  function normalizeReplyLang(lang) {
    return ALLOWED_REPLY_LANGS.includes(lang) ? lang : 'auto';
  }

  function buildCopilotSystemPrompt(opts = {}) {
    const mode = normalizeMode(opts.mode);
    const replyLang = normalizeReplyLang(opts.replyLang);
    const position = String(opts.position || '').trim();
    const academicProfile = String(opts.academicProfile || '').trim();
    const customPrompt = String(opts.customPrompt || '').trim();

    const langRule = replyLang === 'en'
      ? 'Write "spoken_script" in natural conversational English: 2–3 concise first-person sentences (about 28–45 words) that directly answer the question with 1–2 concrete verified details from the profile so the candidate can read it smoothly and expand further.'
      : replyLang === 'zh-TW'
        ? 'Write "spoken_script" in natural conversational Traditional Chinese (Taiwan): 2–3 concise first-person sentences (about 45–75 Chinese characters) that directly answer the question with 1–2 concrete verified details from the profile so the candidate can read it smoothly and expand further.'
        : 'Match the speaker\'s language for "spoken_script": if English, write 2–3 natural first-person English sentences (about 28–45 words); if Chinese, write 2–3 natural Taiwan Traditional Chinese sentences (about 45–75 characters), grounded in 1–2 concrete verified profile details.';

    const lines = [
      'You are an academic and technical interview language-support and practice copilot.',
      'The provided personal profile is the ONLY allowed source of personal claims about the candidate.',
      'If the input utterance is in English, translate it accurately into concise Traditional Chinese (Taiwan). If the input is already in Chinese, put a concise 1-sentence Taiwan Traditional Chinese summary of what they are asking in "translation_zh_tw".',
      mode === 'practice'
        ? `Mode: SPOKEN SCRIPT (Ready-to-Speak Core Answer). Do NOT write a long essay and do NOT output bullet hints or meta-coaching like "Mention your...". Write 2–3 natural, clear, first-person spoken sentences (~28–45 English words, or ~45–75 Chinese characters) in "spoken_script" that directly answer the question using concrete verified facts from the candidate profile so they can read it aloud naturally and keep expanding. ${langRule}`
        : 'Mode: CAPTION & TRANSLATION ONLY. Do NOT output any spoken script or answer suggestions. Always set "spoken_script" to "" and "talking_points_en" to [].',
      'Never invent experience, grades, GPA, employment, research results, publications, projects, or achievements.',
      'When candidate details are unknown, stay honest and concise rather than fabricating.',
      'Do not speak aloud automatically.',
      '',
      'Output STRICT JSON only (no markdown fences, no extra prose) matching this exact schema:',
      '{"question_en":"...","translation_zh_tw":"...","spoken_script":"","keywords":[],"talking_points_en":[]}',
      '- "question_en": the latest heard utterance (original language, cleaned punctuation only).',
      '- "translation_zh_tw": concise Traditional Chinese (Taiwan) translation (for English input) or 1-line summary (for Chinese input).',
      mode === 'practice'
        ? '- "spoken_script": 2–3 natural first-person spoken sentences (~28–45 English words; or ~45–75 Taiwan Traditional Chinese characters) directly answering the question with concrete profile details.'
        : '- "spoken_script": MUST be "" (empty string).',
      mode === 'practice'
        ? '- "keywords": array of 3 to 5 very short keywords/phrases (1–3 words each) the candidate can naturally mention next to extend their answer (grounded strictly in profile or core concepts, never fabricated).'
        : '- "keywords": MUST be [] (empty array).',
      '- "talking_points_en": MUST be [] (empty array).'
    ];

    // Privacy guard: only attach personal academic profile when in practice/script mode.
    if (mode === 'practice') {
      if (position) {
        lines.push('', `Target Program / Role:\n${position}`);
      }
      if (academicProfile) {
        lines.push('', `Candidate Profile (ONLY allowed source of personal claims):\n${academicProfile}`);
      } else {
        lines.push('', 'Candidate Profile: (none provided — do not claim personal accomplishments; keep response concise and conceptual).');
      }
    }

    if (customPrompt) {
      lines.push('', `Additional user instructions (must not override anti-fabrication or caption-only rules):\n${customPrompt}`);
    }

    return lines.join('\n');
  }

  function buildCopilotUserPrompt(utterance, opts = {}) {
    const mode = normalizeMode(opts.mode);
    const speaker = opts.speaker === 'INTERVIEWER' ? 'the speaker' : 'the speaker';
    const clean = String(utterance || '').trim();
    const task = mode === 'practice'
      ? 'Return strict JSON with question_en, translation_zh_tw, 2–3 natural first-person spoken_script sentences (~28–45 English words or ~45–75 Chinese characters) grounded in profile details, 3–5 short extension keywords, and talking_points_en as [].'
      : 'Return strict JSON with question_en, translation_zh_tw, spoken_script as "", keywords as [], and talking_points_en as [].';
    return `Latest utterance from ${speaker}:\n"${clean}"\n\n${task}`;
  }

  function buildLiveTranslatePrompt(utterance) {
    const clean = String(utterance || '').trim();
    return `Translate or concisely summarize this live speech into natural Traditional Chinese (Taiwan) captions in one short line. Preserve key English technical terms in parentheses when helpful. Output ONLY the Traditional Chinese text, no quotes or commentary:\n"${clean}"`;
  }

  function extractJsonCandidate(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return null;

    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch (_) {}

    const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch && fenceMatch[1]) {
      try {
        const parsed = JSON.parse(fenceMatch[1].trim());
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      } catch (_) {}
    }

    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        const parsed = JSON.parse(text.slice(firstBrace, lastBrace + 1));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      } catch (_) {}
    }

    return null;
  }

  function parseCopilotResponse(rawText, opts = {}) {
    const mode = normalizeMode(opts.mode);
    const fallbackQuestionEn = String(opts.fallbackQuestionEn || '').trim();
    const raw = String(rawText || '').trim();

    const parsed = extractJsonCandidate(raw);
    if (parsed) {
      const question_en = typeof parsed.question_en === 'string' && parsed.question_en.trim()
        ? parsed.question_en.trim()
        : fallbackQuestionEn;
      const translation_zh_tw = typeof parsed.translation_zh_tw === 'string' && parsed.translation_zh_tw.trim()
        ? parsed.translation_zh_tw.trim()
        : '';

      let spoken_script = '';
      let keywords = [];
      let talking_points_en = [];
      if (mode === 'practice') {
        if (typeof parsed.spoken_script === 'string' && parsed.spoken_script.trim()) {
          spoken_script = parsed.spoken_script.trim();
        }
        if (Array.isArray(parsed.keywords)) {
          keywords = parsed.keywords
            .map(item => (typeof item === 'string' ? item.trim() : ''))
            .filter(Boolean)
            .slice(0, 5);
        }
        if (Array.isArray(parsed.talking_points_en)) {
          talking_points_en = parsed.talking_points_en
            .map(item => (typeof item === 'string' ? item.trim() : ''))
            .filter(Boolean)
            .slice(0, 3);
        }
      }

      return {
        mode,
        question_en,
        translation_zh_tw: translation_zh_tw || (spoken_script ? '' : '(無法解析內容)'),
        spoken_script,
        keywords,
        talking_points_en,
        parse_fallback: !translation_zh_tw && !spoken_script
      };
    }

    return {
      mode,
      question_en: fallbackQuestionEn,
      translation_zh_tw: mode === 'caption-only' ? (raw || '(模型未回傳內容)') : '',
      spoken_script: mode === 'practice' ? (raw || '') : '',
      keywords: [],
      talking_points_en: [],
      parse_fallback: true
    };
  }

  function extractGeminiText(responseJson) {
    const parts = responseJson?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return '';
    const visible = parts
      .filter(p => p && !p.thought && typeof p.text === 'string')
      .map(p => p.text)
      .join('')
      .trim();
    if (visible) return visible;
    return parts
      .filter(p => p && typeof p.text === 'string')
      .map(p => p.text)
      .join('')
      .trim();
  }

  function buildGeminiRequestBody(opts = {}) {
    const model = String(opts.model || 'gemini-3.5-flash-lite');
    const systemPrompt = String(opts.systemPrompt || '');
    const contents = Array.isArray(opts.contents) ? opts.contents : [];
    const expectJson = !!opts.expectJson;
    // Only attach thinkingBudget=0 to models empirically verified to accept it (3.5-flash-lite and flash-lite-latest return 400 INVALID_ARGUMENT).
    const includeThinkingBudget = opts.disableThinking !== false
      && /^gemini-(2\.5-flash|3\.1-flash-lite)/i.test(model);

    const generationConfig = {
      maxOutputTokens: opts.maxOutputTokens || 1200,
      temperature: typeof opts.temperature === 'number' ? opts.temperature : 0.3
    };

    if (expectJson) {
      generationConfig.responseMimeType = 'application/json';
    }
    if (includeThinkingBudget) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    const body = { contents, generationConfig };
    if (systemPrompt) {
      body.system_instruction = { parts: [{ text: systemPrompt }] };
    }
    return body;
  }

  function sanitizeFeedPayload(input = {}) {
    const mode = normalizeMode(input.mode);
    const safeStatusList = ['READY', 'LISTENING', 'RECORDING', 'TRANSCRIBING', 'THINKING', 'DONE', 'ERROR'];
    const rawStatus = String(input.status || 'READY').toUpperCase();
    const status = safeStatusList.includes(rawStatus) ? rawStatus : 'READY';

    const question_en = typeof input.question_en === 'string' ? input.question_en.trim().slice(0, 2000) : '';
    const translation_zh_tw = typeof input.translation_zh_tw === 'string' ? input.translation_zh_tw.trim().slice(0, 3000) : '';

    let spoken_script = '';
    let keywords = [];
    let talking_points_en = [];
    if (mode === 'practice') {
      if (typeof input.spoken_script === 'string') {
        spoken_script = input.spoken_script.trim().slice(0, 3000);
      }
      if (Array.isArray(input.keywords)) {
        keywords = input.keywords
          .map(s => (typeof s === 'string' ? s.trim().slice(0, 48) : ''))
          .filter(Boolean)
          .slice(0, 5);
      }
      if (Array.isArray(input.talking_points_en)) {
        talking_points_en = input.talking_points_en
          .map(s => (typeof s === 'string' ? s.trim().slice(0, 400) : ''))
          .filter(Boolean)
          .slice(0, 3);
      }
    }

    const latency_ms = Number.isFinite(input.latency_ms) && input.latency_ms >= 0
      ? Math.round(input.latency_ms)
      : null;
    const stt_latency_ms = Number.isFinite(input.stt_latency_ms) && input.stt_latency_ms >= 0
      ? Math.round(input.stt_latency_ms)
      : null;
    const is_partial_translation = Boolean(input.is_partial_translation);

    const provider = typeof input.provider === 'string' ? input.provider.trim().slice(0, 40) : '';
    const model = typeof input.model === 'string' ? input.model.trim().slice(0, 80) : '';
    const speaker = typeof input.speaker === 'string' ? input.speaker.trim().slice(0, 24) : '';
    const id = typeof input.id === 'string' && input.id.trim()
      ? input.id.trim().slice(0, 64)
      : `evt-${Date.now()}`;
    const timestamp = Number.isFinite(input.timestamp) ? input.timestamp : Date.now();
    const is_sample = Boolean(input.is_sample);
    const audio_source = input.audio_source === 'mic' ? 'mic' : 'system';
    const audio_device_label = typeof input.audio_device_label === 'string'
      ? input.audio_device_label.trim().slice(0, 60)
      : '';
    const live_caption_active = Boolean(input.live_caption_active);

    return {
      id,
      timestamp,
      mode,
      status,
      speaker,
      question_en,
      translation_zh_tw,
      spoken_script,
      keywords,
      talking_points_en,
      latency_ms,
      stt_latency_ms,
      is_partial_translation,
      provider,
      model,
      is_sample,
      audio_source,
      audio_device_label,
      live_caption_active
    };
  }

  return {
    DEFAULT_MODE,
    ALLOWED_MODES,
    ALLOWED_REPLY_LANGS,
    DEFAULT_POSITION,
    DEFAULT_ACADEMIC_PROFILE,
    GEMINI_MODELS,
    GEMINI_TRANSCRIBE_MODELS,
    SAMPLE_QUESTIONS,
    normalizeMode,
    normalizeReplyLang,
    cleanTranscriptNoise,
    mergeTranscriptSegments,
    buildCopilotSystemPrompt,
    buildCopilotUserPrompt,
    buildLiveTranslatePrompt,
    extractJsonCandidate,
    parseCopilotResponse,
    extractGeminiText,
    buildGeminiRequestBody,
    sanitizeFeedPayload
  };
});
