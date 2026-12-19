(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CaptionPipeline = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function getNow(customNow) {
    if (typeof customNow === 'function') return customNow();
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  /**
   * Concurrent-capable ordered STT slice pipeline.
   * Audio chunks start transcribing immediately (up to `maxConcurrency` in flight),
   * results commit strictly in sequence order, and Stage-2 final-turn LLM generation
   * runs decoupled so a slower answer never blocks subsequent live captions.
   */
  function createOrderedSlicePipeline(options = {}) {
    const transcribe = options.transcribe;
    if (typeof transcribe !== 'function') {
      throw new TypeError('createOrderedSlicePipeline requires a transcribe function');
    }
    const onPartialCommit = typeof options.onPartialCommit === 'function' ? options.onPartialCommit : null;
    const onFinalTurn = typeof options.onFinalTurn === 'function' ? options.onFinalTurn : null;
    const onError = typeof options.onError === 'function' ? options.onError : null;
    const maxConcurrency = Math.max(1, Number(options.maxConcurrency) || 3);

    let currentEpoch = Number.isFinite(options.initialEpoch) ? options.initialEpoch : 0;
    let nextSeq = 0;
    let nextCommitSeq = 0;
    let inFlight = 0;
    const waitQueue = [];
    const completed = new Map();

    function acquireSlot() {
      if (inFlight < maxConcurrency) {
        inFlight += 1;
        return Promise.resolve();
      }
      return new Promise((resolve) => waitQueue.push(resolve));
    }

    function releaseSlot() {
      if (waitQueue.length > 0) {
        const next = waitQueue.shift();
        next();
      } else {
        inFlight = Math.max(0, inFlight - 1);
      }
    }

    function drain() {
      while (completed.has(nextCommitSeq)) {
        const entry = completed.get(nextCommitSeq);
        completed.delete(nextCommitSeq);
        nextCommitSeq += 1;

        if (!entry || entry.epoch !== currentEpoch) continue;

        if (onPartialCommit) {
          onPartialCommit(entry);
        }
        if (entry.isFinal && onFinalTurn && entry.epoch === currentEpoch) {
          // Decouple Stage 2 reply from STT commit loop so live captions never stall.
          Promise.resolve()
            .then(() => {
              if (entry.epoch === currentEpoch) {
                return onFinalTurn({
                  epoch: entry.epoch,
                  seq: entry.seq,
                  hadError: !entry.ok
                });
              }
            })
            .catch(() => {});
        }
      }
    }

    async function enqueue(blob, isFinal, epoch) {
      const taskEpoch = epoch !== undefined ? epoch : currentEpoch;
      if (taskEpoch !== currentEpoch) return null;

      const seq = nextSeq++;
      await acquireSlot();

      if (taskEpoch !== currentEpoch) {
        releaseSlot();
        completed.set(seq, {
          ok: false,
          stale: true,
          text: '',
          isFinal: Boolean(isFinal),
          seq,
          epoch: taskEpoch,
          latencyMs: 0
        });
        drain();
        return null;
      }

      const startedAt = getNow(options.now);
      let entry;
      try {
        const raw = await transcribe(blob, { epoch: taskEpoch, seq, isFinal: Boolean(isFinal) });
        const latencyMs = Math.max(0, Math.round(getNow(options.now) - startedAt));
        entry = {
          ok: true,
          text: String(raw || '').trim(),
          isFinal: Boolean(isFinal),
          seq,
          epoch: taskEpoch,
          latencyMs
        };
      } catch (err) {
        const latencyMs = Math.max(0, Math.round(getNow(options.now) - startedAt));
        if (taskEpoch === currentEpoch && onError) {
          onError(err, { seq, epoch: taskEpoch, isFinal: Boolean(isFinal) });
        }
        entry = {
          ok: false,
          error: err,
          text: '',
          isFinal: Boolean(isFinal),
          seq,
          epoch: taskEpoch,
          latencyMs
        };
      } finally {
        releaseSlot();
      }

      completed.set(seq, entry);
      drain();
      return entry;
    }

    function resetEpoch(nextEpoch) {
      currentEpoch = nextEpoch !== undefined ? nextEpoch : currentEpoch + 1;
      // Advance commit floor past already-allocated sequence numbers from previous epochs.
      nextCommitSeq = nextSeq;
      completed.clear();
      return currentEpoch;
    }

    function getStats() {
      return {
        currentEpoch,
        inFlight,
        queued: waitQueue.length,
        pendingOutOfOrder: completed.size,
        nextSeq,
        nextCommitSeq
      };
    }

    return {
      enqueue,
      resetEpoch,
      getStats
    };
  }

  /**
   * Debounced + abortable live incremental translator for partial rolling captions.
   * Ensures newer partial utterances coalesce cleanly and abort any slower superseded call.
   */
  function createCoalescedTranslator(options = {}) {
    const translate = options.translate;
    if (typeof translate !== 'function') {
      throw new TypeError('createCoalescedTranslator requires a translate function');
    }
    const onTranslated = typeof options.onTranslated === 'function' ? options.onTranslated : null;
    const onError = typeof options.onError === 'function' ? options.onError : null;
    const minChars = Math.max(1, Number(options.minChars) || 6);
    const debounceMs = Math.max(0, Number.isFinite(options.debounceMs) ? options.debounceMs : 280);

    let currentEpoch = Number.isFinite(options.initialEpoch) ? options.initialEpoch : 0;
    let timer = null;
    let pending = null;
    let activeCtrl = null;
    let lastScheduledText = '';
    let lastTranslatedText = '';

    async function flush() {
      timer = null;
      const job = pending;
      pending = null;
      if (!job || job.epoch !== currentEpoch) return null;

      if (activeCtrl) {
        try { activeCtrl.abort(); } catch (_) {}
      }
      const ctrl = typeof AbortController !== 'undefined'
        ? new AbortController()
        : { signal: { aborted: false }, abort() { this.signal.aborted = true; } };
      activeCtrl = ctrl;

      const startedAt = getNow(options.now);
      try {
        const translated = await translate(job.text, ctrl.signal, job.meta);
        if (ctrl.signal.aborted || job.epoch !== currentEpoch) return null;
        const clean = String(translated || '').trim();
        if (!clean) return null;
        lastTranslatedText = job.text;
        const payload = {
          sourceText: job.text,
          translation: clean,
          epoch: job.epoch,
          latencyMs: Math.max(0, Math.round(getNow(options.now) - startedAt)),
          meta: job.meta
        };
        if (onTranslated) onTranslated(payload);
        return payload;
      } catch (err) {
        if (ctrl.signal.aborted || (err && err.name === 'AbortError') || job.epoch !== currentEpoch) {
          return null;
        }
        if (onError) onError(err, job);
        return null;
      } finally {
        if (activeCtrl === ctrl) activeCtrl = null;
      }
    }

    function schedule(text, meta = {}) {
      const clean = String(text || '').trim();
      const targetEpoch = meta.epoch !== undefined ? meta.epoch : currentEpoch;
      if (targetEpoch !== currentEpoch) return false;
      if (clean.length < minChars) return false;
      if (clean === lastScheduledText || clean === lastTranslatedText) return false;

      lastScheduledText = clean;
      pending = { text: clean, epoch: targetEpoch, meta };
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { flush().catch(() => {}); }, debounceMs);
      return true;
    }

    function reset(nextEpoch) {
      currentEpoch = nextEpoch !== undefined ? nextEpoch : currentEpoch + 1;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      pending = null;
      lastScheduledText = '';
      lastTranslatedText = '';
      if (activeCtrl) {
        try { activeCtrl.abort(); } catch (_) {}
        activeCtrl = null;
      }
      return currentEpoch;
    }

    return {
      schedule,
      flush,
      reset,
      getEpoch: () => currentEpoch
    };
  }

  /**
   * Lightweight adaptive voice-activity noise-floor tracker.
   * Calibrates briefly on startup frames, then updates noise floor on silent frames only
   * so active speech never desensitizes pause detection.
   */
  function createAdaptiveVad(options = {}) {
    const minThreshold = Number.isFinite(options.minThreshold) ? options.minThreshold : 4.5;
    const maxThreshold = Number.isFinite(options.maxThreshold) ? options.maxThreshold : 18;
    const multiplier = Number.isFinite(options.multiplier) ? options.multiplier : 1.75;
    const margin = Number.isFinite(options.margin) ? options.margin : 2.5;
    const alpha = Number.isFinite(options.alpha) ? options.alpha : 0.08;
    const calibrationFrames = Number.isFinite(options.calibrationFrames) ? options.calibrationFrames : 5;

    let floor = Number.isFinite(options.initialFloor) ? options.initialFloor : 2.0;
    let frames = 0;

    function clamp(v, lo, hi) {
      return Math.min(hi, Math.max(lo, v));
    }

    function computeThreshold() {
      return clamp(Math.max(minThreshold, floor * multiplier, floor + margin), minThreshold, maxThreshold);
    }

    function update(rms) {
      const val = Number.isFinite(rms) && rms >= 0 ? rms : 0;
      if (frames < calibrationFrames) {
        const capped = Math.min(val, maxThreshold * 0.65);
        floor = frames === 0 ? capped : (floor * frames + capped) / (frames + 1);
      }
      frames += 1;
      const threshold = computeThreshold();
      const isSilent = val < threshold;
      if (isSilent && frames > calibrationFrames) {
        floor = (1 - alpha) * floor + alpha * val;
      }
      return {
        isSilent,
        threshold: computeThreshold(),
        noiseFloor: floor
      };
    }

    function reset(nextFloor) {
      floor = Number.isFinite(nextFloor) ? nextFloor : (Number.isFinite(options.initialFloor) ? options.initialFloor : 2.0);
      frames = 0;
    }

    return {
      update,
      reset,
      getThreshold: computeThreshold,
      getFloor: () => floor
    };
  }

  /**
   * Tracks per-model health with sticky last-working preference and failure cooldowns
   * so rolling STT chunks skip 404/429/503 failing models immediately.
   */
  function createModelSelector(models, options = {}) {
    const baseList = Array.isArray(models)
      ? [...new Set(models.map(m => String(m || '').trim()).filter(Boolean))]
      : [];
    const defaultCooldownMs = Math.max(1000, Number(options.cooldownMs) || 60000);
    const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();

    let preferred = baseList[0] || '';
    const cooldownUntil = new Map();

    function getOrdered(explicitList) {
      const source = Array.isArray(explicitList) && explicitList.length
        ? [...new Set(explicitList.map(m => String(m || '').trim()).filter(Boolean))]
        : baseList;
      const t = nowFn();
      const active = [];
      const cooled = [];

      for (const m of source) {
        const until = cooldownUntil.get(m) || 0;
        if (until > t) cooled.push({ model: m, until });
        else active.push(m);
      }

      if (preferred && active.includes(preferred)) {
        active.splice(active.indexOf(preferred), 1);
        active.unshift(preferred);
      }

      cooled.sort((a, b) => a.until - b.until);
      return active.concat(cooled.map(x => x.model));
    }

    function markSuccess(model) {
      const m = String(model || '').trim();
      if (!m) return;
      preferred = m;
      cooldownUntil.delete(m);
    }

    function markFailure(model, opts = {}) {
      const m = String(model || '').trim();
      if (!m) return;
      const ms = Number.isFinite(opts.cooldownMs) ? Math.max(0, opts.cooldownMs) : defaultCooldownMs;
      const t = nowFn();
      cooldownUntil.set(m, t + ms);
      if (preferred === m) {
        const nextActive = baseList.find(x => x !== m && (cooldownUntil.get(x) || 0) <= t);
        if (nextActive) preferred = nextActive;
      }
    }

    function reset() {
      preferred = baseList[0] || '';
      cooldownUntil.clear();
    }

    return {
      getOrdered,
      markSuccess,
      markFailure,
      reset
    };
  }

  return {
    createOrderedSlicePipeline,
    createCoalescedTranslator,
    createAdaptiveVad,
    createModelSelector
  };
});
