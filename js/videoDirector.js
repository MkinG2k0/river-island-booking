// Двух-/трёхслойный движок бесшовных видео-переходов с выделенными предзагруженными слоями.
// Почему 3 постоянных <video> (idle, flyIn, flyOut) без poster и без смены src:
//  1. На iOS Safari и мобильном Chrome смена src + .load() сбрасывает gesture-unlock,
//     показывает poster (anchor.jpg) и даёт чёрный кадр/прыжок на кнопку «Назад».
//  2. Постоянные слои загружаются 1 раз, прогреваются на первом же тапе пользователя
//     и переключаются мгновенно через opacity (нижний остаётся 1, верхний 0 -> 1).
//  3. Защита hasObservedStart исключает мгновенный пропуск flyOut из-за устаревшего currentTime.

export const DirectorState = Object.freeze({
  IDLE: 'IDLE',
  FLYING_IN: 'FLYING_IN',
  AT_HOUSE: 'AT_HOUSE',
  FLYING_OUT: 'FLYING_OUT',
});

export class SeamlessVideoDirector {
  constructor({ videoIdle, videoFlyIn, videoFlyOut, idleUrl, properties, onStateChange, onTelemetry }) {
    this.videoIdle = videoIdle;
    this.videoFlyIn = videoFlyIn;
    this.videoFlyOut = videoFlyOut;
    this.allVideos = [videoIdle, videoFlyIn, videoFlyOut];
    this.activeEl = videoIdle;
    this.stageEl = videoIdle.parentElement;

    this.state = DirectorState.IDLE;
    this.currentPropertyId = null;
    this.currentClipKey = 'idle';
    this.idleUrl = idleUrl;
    this.properties = properties;
    this.onStateChange = onStateChange || (() => {});
    this.onTelemetry = onTelemetry || (() => {});

    this.crossfadeMs = 240;
    this.flyOutSpeed = 1.0;
    this.enableMotionBridge = true;
    this.compareRawMode = false;
    this.paused = false;
    this.unlocked = false;
    this.holdingFinalFrame = false;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.transitionSeq = 0;
    this.swapTimer = null;
    this.bridgeTimer = null;
    this.activeCleanup = null;
    this.rafHandle = null;
    this.customUrls = new Map();

    this._initLayers();
    this._setupReducedMotionListener();
  }

  _initLayers() {
    for (const v of this.allVideos) {
      v.muted = true;
      v.defaultMuted = true;
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.setAttribute('webkit-playsinline', '');
      v.setAttribute('muted', '');
      v.preload = 'auto';
      v.removeAttribute('poster');
      v.style.transition = 'none';
      v.style.opacity = '0';
      v.style.zIndex = '0';
    }
    this.videoIdle.loop = true;
    this.videoIdle.style.zIndex = '1';
    this.videoIdle.style.opacity = '1';
    this.videoFlyIn.loop = false;
    this.videoFlyOut.loop = false;
  }

  _setupReducedMotionListener() {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handler = (e) => {
      this.reducedMotion = e.matches;
    };
    if (mq.addEventListener) mq.addEventListener('change', handler);
  }

  /**
   * Синхронно разблокирует и буферизует все 3 видео-слоя на первом тапе/клике пользователя
   * (критично для iOS Safari и мобильного Chrome, чтобы «← На карту» и «✕» проигрывали flyOut).
   */
  unlockMobileVideos() {
    if (this.unlocked) return;
    this.unlocked = true;
    for (const v of this.allVideos) {
      if (v === this.activeEl) continue;
      if (!v.paused) continue;
      try {
        v.muted = true;
        const p = v.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            // Если за время промиса видео уже стало активным — НЕ ставим на паузу!
            if (v !== this.activeEl) {
              v.pause();
              try {
                v.currentTime = 0;
              } catch {
                // ok
              }
            }
          }).catch(() => {});
        }
      } catch {
        // ok
      }
    }
  }

  _getVideoForRole(role) {
    if (role === 'idle') return this.videoIdle;
    if (role === 'flyIn') return this.videoFlyIn;
    if (role === 'flyOut') return this.videoFlyOut;
    return this.videoIdle;
  }

  _ensureSrc(video, url) {
    const current = video.dataset.loadedUrl || video.getAttribute('src') || '';
    if (current !== url) {
      video.src = url;
      video.dataset.loadedUrl = url;
      video.load();
    } else if (!video.dataset.loadedUrl) {
      video.dataset.loadedUrl = current;
    }
  }

  getSlotUrl(slotKey) {
    if (this.customUrls.has(slotKey)) {
      return this.customUrls.get(slotKey);
    }
    if (slotKey === 'idle') return this.idleUrl;
    const [kind, ...rest] = slotKey.split(':');
    const propId = rest.join(':');
    const prop = this.properties.find((p) => p.id === propId);
    if (!prop) return this.idleUrl;
    if (kind === 'flyIn') {
      if (this.compareRawMode && prop.rawFlyIn) return prop.rawFlyIn;
      return prop.videos.flyIn;
    }
    if (kind === 'flyOut') return prop.videos.flyOut;
    return this.idleUrl;
  }

  setCompareRawMode(isRaw) {
    this.compareRawMode = Boolean(isRaw);
    this.crossfadeMs = this.compareRawMode ? 0 : 240;
    this.enableMotionBridge = !this.compareRawMode;
    this._emitTelemetry();
  }

  setCustomClip(slotKey, blobUrl) {
    if (!blobUrl) {
      this.customUrls.delete(slotKey);
    } else {
      this.customUrls.set(slotKey, blobUrl);
    }
    if (slotKey === 'idle') this._ensureSrc(this.videoIdle, this.getSlotUrl('idle'));
    if (slotKey.startsWith('flyIn:')) this._ensureSrc(this.videoFlyIn, this.getSlotUrl(slotKey));
    if (slotKey.startsWith('flyOut:')) this._ensureSrc(this.videoFlyOut, this.getSlotUrl(slotKey));
    this._emitTelemetry();
  }

  setCrossfadeMs(ms) {
    this.crossfadeMs = Math.max(0, Math.min(800, Number(ms) || 0));
  }

  setFlyOutSpeed(rate) {
    this.flyOutSpeed = Math.max(0.75, Math.min(2.2, Number(rate) || 1.0));
    if (this.state === DirectorState.FLYING_OUT) {
      this.videoFlyOut.playbackRate = this.flyOutSpeed;
    }
  }

  setMotionBridge(enabled) {
    this.enableMotionBridge = Boolean(enabled);
    this._emitTelemetry();
  }

  _triggerMotionBridge(direction = 'in', durationMs = 240) {
    if (!this.enableMotionBridge || this.reducedMotion || durationMs < 60) return;
    if (this.bridgeTimer) {
      clearTimeout(this.bridgeTimer);
      this.bridgeTimer = null;
    }
    const cls = direction === 'out' ? 'is-motion-bridge-out' : 'is-motion-bridge-in';
    this.stageEl.style.setProperty('--bridge-ms', `${durationMs}ms`);
    this.stageEl.classList.remove('is-motion-bridge-in', 'is-motion-bridge-out');
    void this.stageEl.offsetWidth;
    this.stageEl.classList.add(cls);
    this.bridgeTimer = setTimeout(() => {
      this.stageEl.classList.remove('is-motion-bridge-in', 'is-motion-bridge-out');
    }, durationMs + 40);
  }

  preloadAll() {
    // Все 3 <video> уже смонтированы в DOM с preload="auto" — дополнительно дёргать ничего не нужно.
  }

  async start() {
    this.activeEl = this.videoIdle;
    this._ensureSrc(this.videoIdle, this.getSlotUrl('idle'));
    this.videoIdle.loop = true;
    this.videoIdle.playbackRate = 1.0;
    this.videoIdle.style.zIndex = '1';
    this.videoIdle.style.opacity = '1';
    this.currentClipKey = 'idle';
    this.holdingFinalFrame = false;
    this._setState(DirectorState.IDLE, null);
    try {
      await this.videoIdle.play();
    } catch {
      // Браузер может ждать первый жест пользователя
    }
    this._startTelemetryLoop();
  }

  togglePause() {
    this.paused = !this.paused;
    if (this.paused) {
      this.activeEl.pause();
    } else if (!this.holdingFinalFrame) {
      this.activeEl.play().catch(() => {});
    }
    this._emitTelemetry();
    return this.paused;
  }

  /** Пролёт к дому: всегда плавный flyIn -> фиксация на реальном финальном кадре спальни */
  async flyToHouse(propertyId) {
    if (!propertyId) return;
    if (this.state === DirectorState.AT_HOUSE && this.currentPropertyId === propertyId) return;
    if (this.state === DirectorState.FLYING_IN && this.currentPropertyId === propertyId) return;

    this.unlockMobileVideos();

    const seq = ++this.transitionSeq;
    this._clearPendingTimers();
    this.paused = false;
    this.holdingFinalFrame = false;

    const flyInKey = `flyIn:${propertyId}`;
    this._setState(DirectorState.FLYING_IN, propertyId);

    const fadeMs = this.compareRawMode ? 0 : Math.max(120, this.crossfadeMs);
    const ok = await this._transitionToLayer({
      role: 'flyIn',
      clipKey: flyInKey,
      loop: false,
      seq,
      fadeMs,
      bridgeDirection: 'in',
      holdFinalFrame: true,
      onNearEnd: (videoEl) => {
        if (seq !== this.transitionSeq) return;
        if (Number.isFinite(videoEl.duration) && videoEl.duration > 0.08) {
          try {
            videoEl.currentTime = Math.max(0, videoEl.duration - 0.04);
          } catch {
            // ok
          }
        }
        videoEl.pause();
        this.holdingFinalFrame = true;
        this._setState(DirectorState.AT_HOUSE, propertyId);
      },
    });

    if (!ok && seq === this.transitionSeq) {
      this._setState(DirectorState.IDLE, null);
    }
  }

  /**
   * Возврат на карту: симметрично ВСЕГДА проигрывает flyOut на выделенном слое #video-flyout,
   * вне зависимости от prefers-reduced-motion, чтобы телефон и ПК вели себя одинаково!
   */
  async returnToOverview() {
    if (this.state === DirectorState.IDLE || this.state === DirectorState.FLYING_OUT) return;

    this.unlockMobileVideos();

    const fromPropId = this.currentPropertyId || 'chalet_2';
    const seq = ++this.transitionSeq;
    this._clearPendingTimers();
    this.paused = false;
    this.holdingFinalFrame = false;

    const flyOutKey = `flyOut:${fromPropId}`;
    this._setState(DirectorState.FLYING_OUT, fromPropId);

    const ok = await this._transitionToLayer({
      role: 'flyOut',
      clipKey: flyOutKey,
      loop: false,
      seq,
      fadeMs: Math.max(140, this.crossfadeMs),
      playbackRate: this.flyOutSpeed,
      holdFinalFrame: false,
      onNearEnd: () => {
        if (seq !== this.transitionSeq) return;
        this._setState(DirectorState.IDLE, null);
        this._transitionToLayer({
          role: 'idle',
          clipKey: 'idle',
          loop: true,
          seq,
          fadeMs: Math.max(180, this.crossfadeMs),
        });
      },
    });

    if (!ok && seq === this.transitionSeq) {
      this._setState(DirectorState.IDLE, null);
      await this._transitionToLayer({
        role: 'idle',
        clipKey: 'idle',
        loop: true,
        seq,
        fadeMs: 220,
      });
    }
  }

  _clearPendingTimers() {
    if (this.swapTimer) {
      clearTimeout(this.swapTimer);
      this.swapTimer = null;
    }
    if (this.activeCleanup) {
      this.activeCleanup();
      this.activeCleanup = null;
    }
  }

  _setState(nextState, propertyId) {
    this.state = nextState;
    this.currentPropertyId = propertyId;
    this.onStateChange({ state: nextState, propertyId, clipKey: this.currentClipKey });
    this._emitTelemetry();
  }

  _waitForRealFrame(video, seq, maxWaitMs = 3500) {
    return new Promise((resolve) => {
      let done = false;
      let timer = null;

      const finish = () => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        video.removeEventListener('timeupdate', onTime);
        video.removeEventListener('loadeddata', onData);
        resolve();
      };

      const checkReady = () => {
        if (seq !== this.transitionSeq) {
          finish();
          return;
        }
        if (video.readyState >= 2) {
          if (typeof video.requestVideoFrameCallback === 'function') {
            video.requestVideoFrameCallback(() => finish());
          } else if (video.currentTime > 0.005) {
            requestAnimationFrame(() => requestAnimationFrame(finish));
          }
        }
      };

      const onTime = () => {
        if (video.readyState >= 2 && video.currentTime > 0.005) {
          finish();
        }
      };

      const onData = () => checkReady();

      timer = setTimeout(finish, maxWaitMs);
      video.addEventListener('timeupdate', onTime);
      video.addEventListener('loadeddata', onData);
      checkReady();
    });
  }

  async _transitionToLayer({
    role,
    clipKey,
    loop = false,
    seq = this.transitionSeq,
    onNearEnd = null,
    playbackRate = 1.0,
    fadeMs = null,
    bridgeDirection = null,
    holdFinalFrame = false,
  }) {
    const target = this._getVideoForRole(role);
    const prev = this.activeEl;
    const url = this.getSlotUrl(clipKey);
    const effectiveFadeMs = fadeMs !== null ? fadeMs : this.crossfadeMs;

    this._ensureSrc(target, url);
    target.loop = loop;
    target.muted = true;
    target.playsInline = true;
    target.playbackRate = playbackRate;

    // Сбрасываем в начало (для idle можно продолжать плавный цикл без рывка)
    if (!loop) {
      try {
        target.currentTime = 0;
      } catch {
        // ok before metadata
      }
    }

    // Держим предыдущий слой полностью видимым под новым (никогда не затухаем его одновременно!)
    if (prev !== target) {
      prev.style.transition = 'none';
      prev.style.zIndex = '1';
      prev.style.opacity = '1';
      target.style.transition = 'none';
      target.style.zIndex = '2';
      target.style.opacity = '0';
    }

    try {
      await target.play();
    } catch (err) {
      console.warn('Video play failed:', role, url, err);
      return false;
    }
    if (seq !== this.transitionSeq) {
      if (target !== this.activeEl) target.pause();
      return false;
    }

    // Ждём настоящий декодированный кадр (до 3.5с на медленной мобильной сети,
    // удерживая предыдущий кадр спальни/карты без вспышки anchor.jpg!)
    if (prev !== target) {
      await this._waitForRealFrame(target, seq, 3500);
      if (seq !== this.transitionSeq) {
        target.pause();
        return false;
      }
    }

    this.currentClipKey = clipKey;
    if (bridgeDirection) {
      this._triggerMotionBridge(bridgeDirection, Math.max(200, effectiveFadeMs));
    }

    if (prev !== target) {
      target.getBoundingClientRect();
      target.style.transition = `opacity ${effectiveFadeMs}ms cubic-bezier(0.22, 1, 0.36, 1)`;
      target.style.opacity = '1';
    }
    this._emitTelemetry();

    if (!loop && onNearEnd) {
      let fired = false;
      let hasObservedStart = false;

      const cleanup = () => {
        target.removeEventListener('ended', onEnded);
        target.removeEventListener('timeupdate', onTimeUpdate);
      };

      const fireOnce = () => {
        if (fired || seq !== this.transitionSeq) return;
        fired = true;
        cleanup();
        onNearEnd(target);
      };

      const onEnded = () => {
        // Не реагируем на ложное ended до реального старта
        if (hasObservedStart || target.currentTime > 0.2) {
          fireOnce();
        }
      };

      const onTimeUpdate = () => {
        if (seq !== this.transitionSeq) {
          cleanup();
          return;
        }
        const dur = target.duration;
        const ct = target.currentTime;
        if (!Number.isFinite(dur) || dur <= 0.3) return;
        if (ct > 0.08 && ct < dur - 0.35) {
          hasObservedStart = true;
        }
        if (!hasObservedStart) return;

        if (holdFinalFrame) {
          if (dur - ct <= 0.06) fireOnce();
        } else {
          const leadSec = Math.min(effectiveFadeMs / 1000, dur * 0.25) * (target.playbackRate || 1.0);
          if (dur - ct <= Math.max(0.08, leadSec)) fireOnce();
        }
      };

      target.addEventListener('ended', onEnded);
      target.addEventListener('timeupdate', onTimeUpdate);
      this.activeCleanup = cleanup;
    }

    this.swapTimer = setTimeout(() => {
      if (seq !== this.transitionSeq) return;
      if (prev !== target) {
        prev.style.transition = 'none';
        prev.style.opacity = '0';
        prev.style.zIndex = '0';
        if (prev !== this.videoIdle) {
          prev.pause();
        }
      }
      target.style.transition = 'none';
      target.style.zIndex = '1';
      target.style.opacity = '1';
      this.activeEl = target;
      this._emitTelemetry();
    }, effectiveFadeMs + 28);

    return true;
  }

  _startTelemetryLoop() {
    let lastEmit = 0;
    const tick = (now) => {
      if (now - lastEmit > 120) {
        lastEmit = now;
        this._emitTelemetry();
      }
      this.rafHandle = requestAnimationFrame(tick);
    };
    this.rafHandle = requestAnimationFrame(tick);
  }

  _emitTelemetry() {
    const cur = this.activeEl;
    this.onTelemetry({
      state: this.state,
      propertyId: this.currentPropertyId,
      activeLayerName: cur ? cur.id : '-',
      clipKey: this.currentClipKey,
      currentTime: Number.isFinite(cur?.currentTime) ? cur.currentTime : 0,
      duration: Number.isFinite(cur?.duration) ? cur.duration : 0,
      layerAOpacity: Number(getComputedStyle(this.videoIdle).opacity || 0).toFixed(2),
      layerBOpacity: Number(getComputedStyle(this.videoFlyIn).opacity || 0).toFixed(2),
      paused: this.paused,
      crossfadeMs: this.crossfadeMs,
      flyOutSpeed: this.flyOutSpeed,
      motionBridge: this.enableMotionBridge,
      holdingFinalFrame: this.holdingFinalFrame,
      customCount: this.customUrls.size,
    });
  }

  destroy() {
    this._clearPendingTimers();
    if (this.bridgeTimer) clearTimeout(this.bridgeTimer);
    if (this.rafHandle) cancelAnimationFrame(this.rafHandle);
    for (const url of this.customUrls.values()) {
      URL.revokeObjectURL(url);
    }
    this.customUrls.clear();
  }
}
