// ══════════════════════════════════════════════
//  AUDIO RECORDING — MediaRecorder + silence detection
// ══════════════════════════════════════════════
async function toggleListen() {
  if (!isListening) await startListening();
  else stopListening();
}

async function resolveAudioInput(source) {
  const want = source === 'mic' ? 'mic' : 'system';
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    const inputs = devs.filter(d => d.kind === 'audioinput');
    const isLoopback = d => /blackhole|loopback|vb-cable|stereo mix/i.test(d.label || '');
    if (want === 'system') {
      const bh = inputs.find(isLoopback);
      if (bh) return { deviceId: bh.deviceId, label: bh.label || 'System Audio', actualSource: 'system' };
    }
    const mic = inputs.find(d => !isLoopback(d) && /macbook|built-in|earpods|airpods|microphone|麥克風/i.test(d.label || ''))
      || inputs.find(d => !isLoopback(d))
      || inputs[0];
    if (mic) return { deviceId: mic.deviceId, label: mic.label || 'Microphone', actualSource: isLoopback(mic) ? 'system' : 'mic' };
  } catch (_) {}
  return { deviceId: config.audioDeviceId || '', label: want === 'system' ? 'System Audio' : 'Microphone', actualSource: want };
}

async function startListening() {
  if (isListening || listenStarting) return;   // guard double Ctrl+Shift+L before isListening flips
  listenStarting = true;
  readFormToConfig();

  if (!canTranscribe()) {
    addError('For voice transcription, add a Groq, OpenAI, or Gemini key (Chat tab → AI Providers, or Audio).');
    listenStarting = false;
    return;
  }

  // Never run auto-listen and manual record at the same time (double mic capture).
  if (manualRecording) stopManualRecording();

  try {
    let deviceId = '';
    let activeLabel = '';
    let activeSource = config.audioSource === 'mic' ? 'mic' : 'system';

    if (config.diarize) {
      deviceId = config.interviewerDeviceId || document.getElementById('interviewerDevice')?.value || config.audioDeviceId;
      activeLabel = 'Interviewer Channel';
    } else {
      const resolved = await resolveAudioInput(activeSource);
      deviceId = resolved.deviceId || document.getElementById('audioDeviceLive')?.value || config.audioDeviceId;
      activeLabel = resolved.label;
      activeSource = resolved.actualSource;
      if (deviceId) {
        config.audioDeviceId = deviceId;
        const sel = document.getElementById('audioDeviceLive');
        if (sel) sel.value = deviceId;
      }
    }

    // Don't force sampleRate — let browser/OS decide, Whisper handles any rate
    // echoCancellation: false preserves clean BlackHole / meeting audio
    const audioConstraints = deviceId
      ? { deviceId: { exact: deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      : { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

    currentStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });

    // Analyser for silence detection only — no resampling needed
    analyserCtx  = new AudioContext();
    const source = analyserCtx.createMediaStreamSource(currentStream);
    analyserNode = analyserCtx.createAnalyser();
    analyserNode.fftSize = 1024;
    analyserNode.smoothingTimeConstant = 0.3;
    source.connect(analyserNode);

    vadTracker.reset();
    lastLiveTransZh = '';
    lastSttLatencyMs = null;
    slicePipeline.resetEpoch(turnEpoch);
    liveTranslator.reset(turnEpoch);
    isListening = true;
    listenStarting = false;
    setStatus('LISTENING', 'listening');
    updateListenStatus(true);
    showListenBar();
    publishCompanionState({
      status: 'LISTENING',
      mode: config.copilotMode,
      audio_source: activeSource,
      audio_device_label: activeLabel
    });
    startRecordingChunk();

    // Diarization: also monitor my own mic so we know when I'm speaking vs the interviewer.
    if (config.diarize) {
      startMyMicMonitor(config.myMicDeviceId || document.getElementById('myMicDevice')?.value);
    }

  } catch(err) {
    addError('Microphone error: ' + err.message);
    // Clean up anything we half-acquired so we don't leak the mic / AudioContext.
    try { analyserCtx?.close(); } catch(e) {}
    analyserCtx = null; analyserNode = null;
    currentStream?.getTracks().forEach(t => t.stop());
    currentStream = null;
    listenStarting = false;
  }
}

function stopListening() {
  isListening      = false;
  listenStarting   = false;
  isRecordingChunk = false;
  currentSliceHasSpeech = false;
  pendingStopMode  = 'discard';
  turnEpoch       += 1;
  liveTurnBuffer   = '';
  turnCompleted    = false;
  lastLiveTransZh  = '';
  slicePipeline.resetEpoch(turnEpoch);
  liveTranslator.reset(turnEpoch);
  vadTracker.reset();
  renderDesktopLiveBanner({ visible: false });
  stopMyMicMonitor();
  clearInterval(silenceInterval); silenceInterval = null;
  clearTimeout(autoMaxTimer);     autoMaxTimer = null;
  setStatus('READY', '');
  updateListenStatus(false);
  removeListenBar();
  stopVolumeMeter();
  publishCompanionState({ status: 'READY', mode: config.copilotMode, live_caption_active: false });

  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch(e) {}
  }
  mediaRecorder = null; audioChunks = [];

  try { analyserCtx?.close(); } catch(e) {}
  analyserCtx = null; analyserNode = null;

  currentStream?.getTracks().forEach(t => t.stop());
  currentStream = null;
}

function renderDesktopLiveBanner(opts = {}) {
  const banner = document.getElementById('liveCaptionBanner');
  if (!banner) return;
  if (!opts.visible || (!opts.en && !opts.zh)) {
    banner.classList.remove('show');
    return;
  }
  const statusEl = document.getElementById('liveBannerStatus');
  const latEl = document.getElementById('liveBannerLatency');
  const enEl = document.getElementById('liveBannerEn');
  const zhEl = document.getElementById('liveBannerZh');
  if (statusEl) statusEl.textContent = opts.isFinal ? '● FINALIZING REPLY' : '● LIVE CAPTION';
  if (latEl) {
    const parts = [];
    if (Number.isFinite(opts.sttMs) && opts.sttMs > 0) parts.push(`STT ${opts.sttMs}ms`);
    if (opts.translating) parts.push('翻譯中…');
    latEl.textContent = parts.join(' · ');
  }
  if (enEl) enEl.textContent = opts.en || '';
  if (zhEl) zhEl.textContent = opts.zh || '';
  banner.classList.add('show');
}

const vadTracker = CaptionPipeline.createAdaptiveVad({
  minThreshold: 4.5,
  maxThreshold: 18,
  multiplier: 1.75,
  margin: 2.5
});

const liveTranslator = CaptionPipeline.createCoalescedTranslator({
  minChars: 6,
  debounceMs: 260,
  translate: (text, signal) => translateCaptionFast(text, signal),
  onTranslated: ({ sourceText, translation, epoch }) => {
    if (epoch !== turnEpoch || turnCompleted || !translation) return;
    lastLiveTransZh = translation;
    renderDesktopLiveBanner({
      visible: true,
      isFinal: false,
      en: liveTurnBuffer || sourceText,
      zh: translation,
      sttMs: lastSttLatencyMs,
      translating: false
    });
    publishCompanionState({
      id: 'live-' + epoch,
      mode: config.copilotMode,
      status: isListening ? 'LISTENING' : 'DONE',
      speaker: config.diarize ? 'INTERVIEWER' : 'HEARD',
      question_en: liveTurnBuffer || sourceText,
      translation_zh_tw: translation,
      is_partial_translation: true,
      spoken_script: '',
      keywords: [],
      talking_points_en: [],
      stt_latency_ms: lastSttLatencyMs,
      live_caption_active: true
    });
  }
});

const slicePipeline = CaptionPipeline.createOrderedSlicePipeline({
  maxConcurrency: 3,
  transcribe: async (blob) => {
    if (!blob || blob.size < 1000) return '';
    return transcribeAudio(blob);
  },
  onPartialCommit: (entry) => {
    if (entry.epoch !== turnEpoch) return;
    if (entry.text) {
      if (turnCompleted) {
        liveTurnBuffer = '';
        turnCompleted = false;
        lastLiveTransZh = '';
        liveTranslator.reset(entry.epoch);
      }
      // Cumulative snapshots contain the full utterance from start to now — replace cleanly instead of stitching fragments
      liveTurnBuffer = entry.text;
      if (Number.isFinite(entry.latencyMs) && entry.latencyMs > 0) {
        lastSttLatencyMs = entry.latencyMs;
      }
      addTranscriptLog((entry.isFinal ? '✓ ' : '… ') + entry.text);

      const wantLiveTrans = config.liveTranslate !== false && !entry.isFinal;
      const zhPreview = entry.isFinal
        ? (lastLiveTransZh || '正在生成最終翻譯…')
        : (lastLiveTransZh || (wantLiveTrans ? '即時翻譯中…' : ''));

      renderDesktopLiveBanner({
        visible: true,
        isFinal: entry.isFinal,
        en: liveTurnBuffer,
        zh: zhPreview,
        sttMs: lastSttLatencyMs,
        translating: wantLiveTrans && !lastLiveTransZh
      });

      // Push LIVE caption immediately to companion before waiting for Stage 2 LLM!
      publishCompanionState({
        id: 'live-' + entry.epoch,
        mode: config.copilotMode,
        status: entry.isFinal ? 'THINKING' : (isListening ? 'LISTENING' : 'DONE'),
        speaker: config.diarize ? 'INTERVIEWER' : 'HEARD',
        question_en: liveTurnBuffer,
        translation_zh_tw: zhPreview,
        is_partial_translation: !entry.isFinal && Boolean(zhPreview),
        spoken_script: entry.isFinal && config.copilotMode === 'practice' ? '正在生成開口與關鍵字…' : '',
        keywords: [],
        talking_points_en: [],
        stt_latency_ms: lastSttLatencyMs,
        live_caption_active: !entry.isFinal
      });

      if (wantLiveTrans) {
        liveTranslator.schedule(liveTurnBuffer, { epoch: entry.epoch });
      }
    }
    if (!entry.isFinal) {
      setStatus(isListening ? 'LISTENING' : 'READY', isListening ? 'listening' : '');
    }
  },
  onFinalTurn: ({ epoch }) => {
    if (epoch !== turnEpoch || turnCompleted) return;
    const fullTurn = liveTurnBuffer.trim();
    if (fullTurn.length >= 2) {
      turnCompleted = true;
      liveTranslator.reset(epoch);
      triggerTurnReply(fullTurn, epoch);
    } else {
      setStatus(isListening ? 'LISTENING' : 'READY', isListening ? 'listening' : '');
    }
  },
  onError: (err) => {
    addError('Transcription error: ' + (err?.message || 'Unknown error'));
    setStatus(isListening ? 'LISTENING' : 'READY', isListening ? 'listening' : '');
  }
});

// Start ONE continuous gap-free recorder for the entire utterance:
// - While silent (idle): recycles cleanly every 4s to keep a fresh pre-roll with no stale silence.
// - While speaking: takes cumulative snapshots every ~2.5s WITHOUT stopping MediaRecorder (zero dropped words / zero mid-word chops).
// - On pause (~1.3s silence): stops cleanly and transcribes the full uninterrupted utterance for 100% completeness.
function startRecordingChunk() {
  if (!isListening || !currentStream) return;

  const localChunks = [];
  const sliceEpoch = turnEpoch;
  isRecordingChunk = true;
  currentSliceHasSpeech = false;
  pendingStopMode = 'final';

  let rec;
  try {
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/ogg';
    try {
      rec = new MediaRecorder(currentStream, { mimeType, audioBitsPerSecond: 48000 });
    } catch (_) {
      rec = new MediaRecorder(currentStream, { mimeType });
    }
  } catch(e) {
    rec = new MediaRecorder(currentStream);
  }
  mediaRecorder = rec;
  audioChunks = localChunks;

  rec.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) localChunks.push(e.data);
  };

  rec.onstop = () => {
    clearTimeout(autoMaxTimer); autoMaxTimer = null;
    const stopMode = pendingStopMode;
    pendingStopMode = 'final';
    if (!isRecordingChunk || stopMode === 'discard') {
      if (isListening && stopMode === 'discard') startRecordingChunk();
      return;
    }
    const blob = new Blob(localChunks, { type: rec.mimeType || 'audio/webm' });

    // Start fresh recorder immediately for the next question turn
    if (isListening) startRecordingChunk();

    const isFinal = stopMode === 'final';
    if (blob.size < 1000 && !isFinal) return;
    if (blob.size >= 1000 && sliceEpoch === turnEpoch) {
      setStatus('TRANSCRIBING', 'transcribing');
    }
    slicePipeline.enqueue(blob, isFinal, sliceEpoch);
  };

  rec.start(250);

  // Safety hard cap: finalize after 35s of continuous nonstop speech
  clearTimeout(autoMaxTimer);
  autoMaxTimer = setTimeout(() => {
    if (isListening && rec && rec.state === 'recording') {
      pendingStopMode = currentSliceHasSpeech ? 'final' : 'discard';
      try { rec.stop(); } catch(e) {}
    }
  }, 35000);

  detectSilence(rec, localChunks, sliceEpoch);
}

function detectSilence(rec, localChunks, sliceEpoch) {
  if (!isListening || !analyserNode) return;
  clearInterval(silenceInterval);

  const data      = new Uint8Array(analyserNode.frequencyBinCount);
  const silenceMs = Math.max(600, parseInt(config.silenceThresh, 10) || 1300);
  const sliceMs   = getLiveSliceMs();
  const sr       = (analyserCtx && analyserCtx.sampleRate) || 48000;
  const hzPerBin = sr / analyserNode.fftSize;
  const loBin    = Math.max(1, Math.floor(300 / hzPerBin));
  const hiBin    = Math.min(data.length - 1, Math.ceil(3400 / hzPerBin));
  const recStartedAt = Date.now();
  let silenceStart = null;
  let lastSnapshotAt = 0;
  let hasSpeech    = false;

  silenceInterval = setInterval(() => {
    if (!isListening || !analyserNode) { clearInterval(silenceInterval); silenceInterval = null; return; }

    analyserNode.getByteFrequencyData(data);

    let sum = 0, count = 0;
    for (let i = loBin; i <= hiBin; i++) { sum += data[i] * data[i]; count++; }
    const rms = count > 0 ? Math.sqrt(sum / count) : 0;

    let fullSum = 0;
    for (let i = 0; i < data.length; i++) fullSum += data[i] * data[i];
    const fullRms = Math.sqrt(fullSum / data.length);
    if (volBar) volBar.style.width = Math.min(100, fullRms * 1.2) + '%';

    const vad = vadTracker.update(rms);
    const isSilent = vad.isSilent;
    const now = Date.now();

    if (!isSilent) {
      if (!hasSpeech) {
        hasSpeech = true;
        lastSnapshotAt = now;
      }
      currentSliceHasSpeech = true;
      silenceStart = null;

      // Cumulative live snapshot WITHOUT stopping MediaRecorder (gap-free, full context!)
      if (now - lastSnapshotAt >= sliceMs && localChunks.length > 0 && sliceEpoch === turnEpoch) {
        lastSnapshotAt = now;
        const snapshotBlob = new Blob(localChunks, { type: rec.mimeType || 'audio/webm' });
        if (snapshotBlob.size >= 1500) {
          slicePipeline.enqueue(snapshotBlob, false, sliceEpoch);
        }
      }
    } else if (hasSpeech) {
      if (!silenceStart) silenceStart = now;
      if (now - silenceStart >= silenceMs) {
        if (rec && rec.state === 'recording') {
          hasSpeech = false;
          silenceStart = null;
          clearInterval(silenceInterval); silenceInterval = null;
          pendingStopMode = 'final';
          try { rec.stop(); } catch(e) {}
        }
      }
    } else if (now - recStartedAt >= 4000) {
      // Recycle idle silent buffer every 4s so pre-roll stays compact and crisp
      if (rec && rec.state === 'recording') {
        clearInterval(silenceInterval); silenceInterval = null;
        pendingStopMode = 'discard';
        try { rec.stop(); } catch(e) {}
      }
    }
  }, 60);
}

async function triggerTurnReply(fullTurn, sliceEpoch) {
  if (sliceEpoch !== turnEpoch || !fullTurn) return;
  if (activeTab !== 'chat') switchTab('chat');
  const speaker = config.diarize ? 'INTERVIEWER' : 'HEARD';
  addTranscribedMessage(fullTurn, speaker);
  await runAIExchange({
    content: buildVoiceUserContent(fullTurn, speaker),
    questionEn: fullTurn,
    speaker,
    sttLatencyMs: lastSttLatencyMs,
    interruptible: true,
    idleStatus: isListening ? ['LISTENING', 'listening'] : ['READY', '']
  });
}

function triggerAnswerNow() {
  const epoch = turnEpoch;
  // If audio is actively being spoken in the current slice, stop & finalize it immediately
  if (isListening && mediaRecorder && mediaRecorder.state === 'recording' && currentSliceHasSpeech) {
    clearInterval(silenceInterval); silenceInterval = null;
    pendingStopMode = 'final';
    try { mediaRecorder.stop(); } catch (_) {}
    return;
  }
  const stats = slicePipeline.getStats();
  if (stats.inFlight > 0 || stats.queued > 0) {
    slicePipeline.enqueue(null, true, epoch);
    return;
  }
  // Otherwise answer immediately using whatever live captions are already on screen
  const buffered = liveTurnBuffer.trim();
  if (buffered.length >= 2) {
    turnCompleted = true;
    liveTranslator.reset(epoch);
    triggerTurnReply(buffered, epoch);
  }
}

function resetNextQuestion() {
  turnEpoch += 1;
  liveTurnBuffer = '';
  turnCompleted = false;
  lastLiveTransZh = '';
  lastSttLatencyMs = null;
  currentSliceHasSpeech = false;
  slicePipeline.resetEpoch(turnEpoch);
  liveTranslator.reset(turnEpoch);
  renderDesktopLiveBanner({ visible: false });
  if (activeReplyAbort) {
    try { activeReplyAbort.abort(); } catch (_) {}
  }
  if (isListening && mediaRecorder && mediaRecorder.state === 'recording') {
    clearInterval(silenceInterval); silenceInterval = null;
    pendingStopMode = 'discard';
    try { mediaRecorder.stop(); } catch (_) {}
  }
  publishCompanionState({
    id: 'next-' + Date.now(),
    mode: config.copilotMode,
    status: isListening ? 'LISTENING' : 'READY',
    question_en: '',
    translation_zh_tw: '',
    spoken_script: '',
    keywords: [],
    talking_points_en: [],
    latency_ms: null,
    stt_latency_ms: null,
    is_partial_translation: false,
    live_caption_active: false
  });
}

// Auto-mode volume bar is driven inside the detectSilence interval; this just resets it.
function stopVolumeMeter() {
  if (volBar) volBar.style.width = '0%';
}

// Monitor MY microphone purely for voice activity, so we can show when the user is
// talking (vs the interviewer). Does NOT transcribe or send anything to the AI.
async function startMyMicMonitor(deviceId) {
  try {
    const constraints = deviceId
      ? { deviceId: { exact: deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      : { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    myMicStream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
    myMicCtx  = new AudioContext();
    const src = myMicCtx.createMediaStreamSource(myMicStream);
    myMicNode = myMicCtx.createAnalyser();
    myMicNode.fftSize = 1024;
    myMicNode.smoothingTimeConstant = 0.3;
    src.connect(myMicNode);

    const data = new Uint8Array(myMicNode.frequencyBinCount);
    const sr = myMicCtx.sampleRate || 48000;
    const hzPerBin = sr / myMicNode.fftSize;
    const loBin = Math.max(1, Math.floor(300 / hzPerBin));
    const hiBin = Math.min(data.length - 1, Math.ceil(3400 / hzPerBin));
    const ind = document.getElementById('meSpeakingInd');

    myMicInterval = setInterval(() => {
      if (!myMicNode) return;
      myMicNode.getByteFrequencyData(data);
      let sum = 0, count = 0;
      for (let i = loBin; i <= hiBin; i++) { sum += data[i] * data[i]; count++; }
      const rms = count ? Math.sqrt(sum / count) : 0;
      userSpeaking = rms >= 10;
      if (ind) ind.textContent = userSpeaking ? '🗣 You are speaking…' : '🎧 Listening to the speaker…';
    }, 80);
  } catch (err) {
    addSysMsg('⚠ My microphone is not available for voice separation: ' + err.message);
  }
}

function stopMyMicMonitor() {
  clearInterval(myMicInterval); myMicInterval = null;
  try { myMicCtx?.close(); } catch (e) {}
  myMicCtx = null; myMicNode = null;
  myMicStream?.getTracks().forEach(t => t.stop());
  myMicStream = null;
  userSpeaking = false;
  const ind = document.getElementById('meSpeakingInd');
  if (ind) ind.textContent = '';
}

// ══════════════════════════════════════════════
//  MANUAL RECORD — Tap to start, tap to stop. Always works.
// ══════════════════════════════════════════════
let manualRecording  = false;
let manualStream     = null;
let manualRecorder   = null;
let manualChunks     = [];
let manualMaxTimer   = null;
let manualVolCtx     = null;
let manualVolNode    = null;
let manualVolRAF     = null;
let manualStartTime  = 0;
let manualTickInt    = null;

async function toggleManualRecord() {
  if (manualRecording) stopManualRecording();
  else await startManualRecording();
}

let manualStarting = false;
async function startManualRecording() {
  if (manualRecording || manualStarting) return;   // guard double-tap before stream is ready
  manualStarting = true;
  readFormToConfig();
  if (!canTranscribe()) {
    manualStarting = false;
    addError('For voice transcription, add a Groq, OpenAI, or Gemini key.');
    return;
  }
  // Don't fight with auto mode
  if (isListening) stopListening();

  try {
    const deviceId = document.getElementById('audioDeviceLive')?.value || config.audioDeviceId;
    const constraints = deviceId
      ? { audio: { deviceId: { exact: deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } }
      : { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } };

    manualStream = await navigator.mediaDevices.getUserMedia(constraints);
    manualChunks = [];

    let mimeType = '';
    if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) mimeType = 'audio/webm;codecs=opus';
    else if (MediaRecorder.isTypeSupported('audio/webm'))   mimeType = 'audio/webm';
    else if (MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')) mimeType = 'audio/ogg;codecs=opus';

    manualRecorder = mimeType ? new MediaRecorder(manualStream, { mimeType }) : new MediaRecorder(manualStream);

    manualRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) manualChunks.push(e.data);
    };

    manualRecorder.onstop = async () => {
      const blob = new Blob(manualChunks, { type: manualRecorder.mimeType || 'audio/webm' });
      manualChunks = [];
      stopManualVolumeMeter();
      if (manualVolCtx) { try { manualVolCtx.close(); } catch(e){} manualVolCtx = null; manualVolNode = null; }
      manualStream?.getTracks().forEach(t => t.stop());
      manualStream = null;
      manualRecorder = null;
      clearInterval(manualTickInt);
      updateRecordUI(false);

      if (blob.size < 1000) {
        addError('Recording too short (<1KB). Speak longer or closer to the microphone.');
        setStatus('READY', '');
        return;
      }

      await processManualRecording(blob);
    };

    manualRecorder.start(100);
    manualRecording  = true;
    manualStarting   = false;
    manualStartTime  = Date.now();
    updateRecordUI(true);
    setStatus('LISTENING', 'listening');

    // Volume meter
    manualVolCtx = new AudioContext();
    const src    = manualVolCtx.createMediaStreamSource(manualStream);
    manualVolNode = manualVolCtx.createAnalyser();
    manualVolNode.fftSize = 1024;
    manualVolNode.smoothingTimeConstant = 0.3;
    src.connect(manualVolNode);
    startManualVolumeMeter();

    // Live timer
    manualTickInt = setInterval(() => updateRecordUI(true), 250);

    // Safety: auto-stop after 90s
    clearTimeout(manualMaxTimer);
    manualMaxTimer = setTimeout(() => {
      if (manualRecording) {
        addSysMsg('⏱ 90s reached — auto-stopping');
        stopManualRecording();
      }
    }, 90000);

  } catch(err) {
    addError('Microphone error: ' + err.message);
    // Stop any tracks we acquired before the failure so the mic doesn't stay live.
    try { manualStream?.getTracks().forEach(t => t.stop()); } catch(e) {}
    try { manualVolCtx?.close(); } catch(e) {}
    manualStream = null; manualVolCtx = null; manualVolNode = null;
    manualRecording = false;
    manualStarting = false;
    clearInterval(manualTickInt);
    clearTimeout(manualMaxTimer);
    updateRecordUI(false);
    setStatus('READY', '');
  }
}

function stopManualRecording() {
  if (!manualRecording) return;
  manualRecording = false;
  clearTimeout(manualMaxTimer);
  setStatus('TRANSCRIBING', 'transcribing');
  if (manualRecorder && manualRecorder.state !== 'inactive') {
    try { manualRecorder.stop(); } catch(e) {}
  }
}

function startManualVolumeMeter() {
  const data = new Uint8Array(manualVolNode.frequencyBinCount);
  function tick() {
    if (!manualVolNode || !manualRecording) return;
    manualVolNode.getByteFrequencyData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / data.length);
    if (volBar) volBar.style.width = Math.min(100, rms * 1.2) + '%';
    manualVolRAF = requestAnimationFrame(tick);
  }
  tick();
}
function stopManualVolumeMeter() {
  cancelAnimationFrame(manualVolRAF);
  if (volBar) volBar.style.width = '0%';
}

function updateRecordUI(rec) {
  const btn = document.getElementById('btnManualRecord');
  const lbl = document.getElementById('recordLabel');
  const tmr = document.getElementById('recordTimer');
  if (!btn) return;
  if (rec) showRecBar(); else removeRecBar();
  const icon = btn.querySelector('.record-icon');
  if (rec) {
    btn.classList.add('recording');
    if (icon) icon.textContent = '🎤';
    if (lbl) lbl.textContent = 'Stop & Answer';
    if (tmr) tmr.textContent = '🔴 ' + formatDuration(Date.now() - manualStartTime);
  } else if (config.answerMode === 'auto') {
    btn.classList.toggle('recording', isListening);
    if (icon) icon.textContent = '⚡';
    if (lbl) lbl.textContent = isListening ? 'Stop Auto Answer' : 'Start Auto Answer';
    if (tmr) tmr.textContent = '';
  } else {
    btn.classList.remove('recording');
    if (icon) icon.textContent = '🎤';
    if (lbl) lbl.textContent = 'Tap to Record';
    if (tmr) tmr.textContent = '';
  }
}
function formatDuration(ms) {
  const s = Math.floor(ms / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

async function processManualRecording(blob) {
  let transcript = '';
  try {
    transcript = await transcribeAudio(blob);
  } catch(err) {
    addError('Whisper: ' + err.message);
    setStatus('READY', '');
    return;
  }
  if (!transcript || transcript.length < 3) {
    addError('Could not recognize speech. Try again — speak more clearly.');
    setStatus('READY', '');
    return;
  }
  addTranscriptLog(transcript);
  if (activeTab !== 'chat') switchTab('chat');
  addTranscribedMessage(transcript);

  await runAIExchange({
    content: buildVoiceUserContent(transcript, 'HEARD'),
    questionEn: transcript,
    speaker: 'HEARD',
    idleStatus: ['READY', '']
  });
}
