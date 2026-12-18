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

  const DEFAULT_POSITION = '2027 Fall MS in ECE / AI / ML / Data Science';

  // Strictly grounded in verified user context from BUILD_SPEC.md — never invent grades, jobs, papers, or projects.
  const DEFAULT_ACADEMIC_PROFILE = [
    'Education: B.S. in Industrial Engineering & Management, National Chiao Tung University (NCTU).',
    'Coursework: Calculus, Linear Algebra, Engineering Mathematics.',
    'Target & Interests: Machine Learning, Artificial Intelligence, and graduate programs in ECE / ML / Data Science (Target: 2027 Fall).',
    'Note: Replace or append with your actual CV, SOP, and verified projects before mock interview practice.'
  ].join('\n');

  const GEMINI_MODELS = [
    { id: 'gemini-3.5-flash-lite', label: '3.5 Flash Lite (Recommended ⚡)' },
    { id: 'gemini-flash-lite-latest', label: 'Flash-Lite Latest' },
    { id: 'gemini-flash-latest', label: 'Flash Latest' },
    { id: 'gemini-3.5-flash', label: '3.5 Flash' }
  ];

  const SAMPLE_QUESTIONS = [
    'Could you tell me about your academic background and why you are interested in pursuing a master’s degree in machine learning or ECE?',
    'How does your linear algebra and engineering mathematics coursework prepare you for graduate-level machine learning?',
    'What research areas or technical problems in AI are you most excited to explore during your graduate studies?'
  ];

  function normalizeMode(mode) {
    return mode === 'practice' ? 'practice' : DEFAULT_MODE;
  }

  function buildCopilotSystemPrompt(opts = {}) {
    const mode = normalizeMode(opts.mode);
    const position = String(opts.position || '').trim();
    const academicProfile = String(opts.academicProfile || '').trim();
    const customPrompt = String(opts.customPrompt || '').trim();

    const lines = [
      'You are an academic interview language-support and practice assistant.',
      'The provided personal profile is the only source of claims about the candidate.',
      'Translate the latest complete utterance/question into concise Traditional Chinese (Taiwan, 繁體中文), retaining English technical terms as needed.',
      mode === 'practice'
        ? 'Mode: MOCK / AUTHORIZED PRACTICE. Return 2 to 3 short conversational English talking points grounded strictly in the candidate\'s actual background, clearly separating generic technical knowledge from personal accomplishments.'
        : 'Mode: CAPTION & TRANSLATION ONLY. Do NOT output answer suggestions. Always set "talking_points_en" to an empty array [].',
      'Never invent experience, grades, GPA, employment, research results, publications, projects, or achievements.',
      'When candidate details are unknown, say so rather than fabricating; ask for clarification if the question is ambiguous.',
      'Do not speak aloud or pretend to be the candidate.',
      '',
      'Output STRICT JSON only (no markdown fences, no extra prose) matching this exact schema:',
      '{"question_en":"...","translation_zh_tw":"...","talking_points_en":[]}',
      '- "question_en": the latest English utterance/question (clean punctuation only, keep original meaning).',
      '- "translation_zh_tw": accurate, concise Traditional Chinese (Taiwan) translation preserving key English technical terms.',
      mode === 'practice'
        ? '- "talking_points_en": array of 2 to 3 short, conversational English talking points (strings, max 3 items).'
        : '- "talking_points_en": MUST be [] (empty array).'
    ];

    // Privacy guard: only attach personal academic profile when in practice mode.
    if (mode === 'practice') {
      if (position) {
        lines.push('', `Target Program / Role:\n${position}`);
      }
      if (academicProfile) {
        lines.push('', `Candidate Academic Profile (ONLY allowed source of personal claims):\n${academicProfile}`);
      } else {
        lines.push('', 'Candidate Academic Profile: (none provided — do not claim any personal background; provide only generic conceptual talking points or note what is unknown).');
      }
    }

    if (customPrompt) {
      lines.push('', `Additional user instructions (must not override anti-fabrication or caption-only rules):\n${customPrompt}`);
    }

    return lines.join('\n');
  }

  function buildCopilotUserPrompt(utterance, opts = {}) {
    const mode = normalizeMode(opts.mode);
    const speaker = opts.speaker === 'INTERVIEWER' ? 'the interviewer' : 'the speaker';
    const clean = String(utterance || '').trim();
    const task = mode === 'practice'
      ? 'Return strict JSON with question_en, translation_zh_tw, and 2-3 grounded talking_points_en.'
      : 'Return strict JSON with question_en, translation_zh_tw, and talking_points_en as [].';
    return `Latest utterance from ${speaker}:\n"${clean}"\n\n${task}`;
  }

  function extractJsonCandidate(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return null;

    // 1. Direct JSON parse
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch (_) {}

    // 2. Markdown ```json ... ``` fenced block
    const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch && fenceMatch[1]) {
      try {
        const parsed = JSON.parse(fenceMatch[1].trim());
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      } catch (_) {}
    }

    // 3. First balanced-ish {...} substring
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

      let talking_points_en = [];
      if (mode === 'practice' && Array.isArray(parsed.talking_points_en)) {
        talking_points_en = parsed.talking_points_en
          .map(item => (typeof item === 'string' ? item.trim() : ''))
          .filter(Boolean)
          .slice(0, 3);
      }

      return {
        mode,
        question_en,
        translation_zh_tw: translation_zh_tw || '(無法解析翻譯內容)',
        talking_points_en,
        parse_fallback: !translation_zh_tw
      };
    }

    // Graceful fallback when a provider outputs plain text instead of JSON
    return {
      mode,
      question_en: fallbackQuestionEn,
      translation_zh_tw: raw || '(模型未回傳內容)',
      talking_points_en: [],
      parse_fallback: true
    };
  }

  function extractGeminiText(responseJson) {
    const parts = responseJson?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return '';
    // Gemini 2.5 models may emit { thought: true, text: "..." } parts before the real output.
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
    const includeThinkingBudget = opts.disableThinking !== false && /^gemini-2\.5-flash/i.test(model);

    const generationConfig = {
      maxOutputTokens: opts.maxOutputTokens || 1200,
      temperature: typeof opts.temperature === 'number' ? opts.temperature : 0.2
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

  // Strictly allowlist fields safe for the read-only mobile companion feed.
  // Never passes API keys, full CV/SOP/profile, headers, or local paths.
  function sanitizeFeedPayload(input = {}) {
    const mode = normalizeMode(input.mode);
    const safeStatusList = ['READY', 'LISTENING', 'RECORDING', 'TRANSCRIBING', 'THINKING', 'DONE', 'ERROR'];
    const rawStatus = String(input.status || 'READY').toUpperCase();
    const status = safeStatusList.includes(rawStatus) ? rawStatus : 'READY';

    const question_en = typeof input.question_en === 'string' ? input.question_en.trim().slice(0, 2000) : '';
    const translation_zh_tw = typeof input.translation_zh_tw === 'string' ? input.translation_zh_tw.trim().slice(0, 3000) : '';

    let talking_points_en = [];
    if (mode === 'practice' && Array.isArray(input.talking_points_en)) {
      talking_points_en = input.talking_points_en
        .map(s => (typeof s === 'string' ? s.trim().slice(0, 400) : ''))
        .filter(Boolean)
        .slice(0, 3);
    }

    const latency_ms = Number.isFinite(input.latency_ms) && input.latency_ms >= 0
      ? Math.round(input.latency_ms)
      : null;

    const provider = typeof input.provider === 'string' ? input.provider.trim().slice(0, 40) : '';
    const model = typeof input.model === 'string' ? input.model.trim().slice(0, 80) : '';
    const speaker = typeof input.speaker === 'string' ? input.speaker.trim().slice(0, 24) : '';
    const id = typeof input.id === 'string' && input.id.trim()
      ? input.id.trim().slice(0, 64)
      : `evt-${Date.now()}`;
    const timestamp = Number.isFinite(input.timestamp) ? input.timestamp : Date.now();
    const is_sample = Boolean(input.is_sample);

    return {
      id,
      timestamp,
      mode,
      status,
      speaker,
      question_en,
      translation_zh_tw,
      talking_points_en,
      latency_ms,
      provider,
      model,
      is_sample
    };
  }

  return {
    DEFAULT_MODE,
    ALLOWED_MODES,
    DEFAULT_POSITION,
    DEFAULT_ACADEMIC_PROFILE,
    GEMINI_MODELS,
    SAMPLE_QUESTIONS,
    normalizeMode,
    buildCopilotSystemPrompt,
    buildCopilotUserPrompt,
    extractJsonCandidate,
    parseCopilotResponse,
    extractGeminiText,
    buildGeminiRequestBody,
    sanitizeFeedPayload
  };
});
