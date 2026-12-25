// Двухбуферный движок бесшовных видео-переходов (Zero-Flash Double-Buffered Video Director).
// Поддерживает два режима:
//  - Полный (4 клипа): idle -> flyIn -> houseIdle -> flyOut -> idle.
//  - Режим 2 AI-видео: если пользователь загрузил только idle.mp4 + flyIn.mp4 для дома
//    (без отдельного houseIdle/flyOut), flyIn останавливается на реальном последнем кадре
//    (фасад A-Frame дома!), а возврат назад плавно возвращает в idle с Motion-Bridge.
//
// Motion-Bridge:
//  При клике в случайную секунду (например t = 3.7s) фаза волн реки в idle и в flyIn[0]
//  не совпадает. Лёгкий композитный micro-push (scale 1 -> 1.022) + micro-blur (1.2px -> 0)
//  на момент кроссфейда маскирует растворение волн и воспринимается как естественный рывок дрона.

export const DirectorState = Object.freeze({
  IDLE: 'IDLE',
  FLYING_IN: 'FLYING_IN',
  AT_HOUSE: 'AT_HOUSE',
  FLYING_OUT: 'FLYING_OUT',
});

export class SeamlessVideoDirector {
  constructor({ layerA, layerB, idleUrl, properties, onStateChange, onTelemetry }) {
    this.layers = [layerA, layerB];
    this.stageEl = layerA.parentElement;
    this.activeIdx = 0;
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
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.transitionSeq = 0;
    this.nearEndTimer = null;
    this.swapTimer = null;
    this.bridgeTimer = null;
    this.rafHandle = null;
    this.customUrls = new Map();
    this.preloadPool = new Map();
    this.layerOpacities = [1, 0];
    this.holdingFinalFrame = false;

    this._initLayers();
    this._setupReducedMotionListener();
  }

  _initLayers() {
    for (const v of this.layers) {
      v.muted = true;
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.setAttribute('muted', '');
      v.preload = 'auto';
    }
    this.layers[0].style.zIndex = '1';
    this.layers[0].style.opacity = '1';
    this.layers[0].style.transition = 'none';
    this.layers[1].style.zIndex = '2';
    this.layers[1].style.opacity = '0';
    this.layers[1].style.transition = 'none';
  }

  _setupReducedMotionListener() {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handler = (e) => {
      this.reducedMotion = e.matches;
    };
    if (mq.addEventListener) mq.addEventListener('change', handler);
  }

  get activeLayer() {
    return this.layers[this.activeIdx];
  }

  get standbyLayer() {
    return this.layers[1 - this.activeIdx];
  }

  hasCustomFlyInWithoutHouseIdle(propertyId) {
    if (!propertyId) return false;
    const prop = this.properties.find((p) => p.id === propertyId);
    if (prop && prop.holdOnArrival && !this.customUrls.has(`houseIdle:${propertyId}`)) {
      return true;
    }
    return (
      this.customUrls.has(`flyIn:${propertyId}`) &&
      !this.customUrls.has(`houseIdle:${propertyId}`)
    );
  }

  hasCustomFlyInWithoutFlyOut(propertyId) {
    return (
      Boolean(propertyId) &&
      this.customUrls.has(`flyIn:${propertyId}`) &&
      !this.customUrls.has(`flyOut:${propertyId}`)
    );
  }

  setCompareRawMode(isRaw) {
    this.compareRawMode = Boolean(isRaw);
    if (this.compareRawMode) {
      this.crossfadeMs = 0;
      this.enableMotionBridge = false;
    } else {
      this.crossfadeMs = 240;
      this.enableMotionBridge = true;
    }
    this._emitTelemetry();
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
    if (kind === 'houseIdle') return prop.videos.houseIdle;
    if (kind === 'flyOut') return prop.videos.flyOut;
    return this.idleUrl;
  }

  setCustomClip(slotKey, blobUrl) {
    if (!blobUrl) {
      this.customUrls.delete(slotKey);
    } else {
      this.customUrls.set(slotKey, blobUrl);
    }
    if (this.currentClipKey === slotKey) {
      const isLoop = slotKey === 'idle' || slotKey.startsWith('houseIdle:');
      this._transitionTo(slotKey, { loop: isLoop });
    }
    this._emitTelemetry();
  }

  setCrossfadeMs(ms) {
    this.crossfadeMs = Math.max(0, Math.min(800, Number(ms) || 0));
  }

  setFlyOutSpeed(rate) {
    this.flyOutSpeed = Math.max(0.75, Math.min(2.2, Number(rate) || 1.0));
    if (this.state === DirectorState.FLYING_OUT && this.activeLayer) {
      this.activeLayer.playbackRate = this.flyOutSpeed;
    }
  }

  setMotionBridge(enabled) {
    this.enableMotionBridge = Boolean(enabled);
    this._emitTelemetry();
  }

  _triggerMotionBridge(direction = 'in', durationMs = 280) {
    if (!this.enableMotionBridge || this.reducedMotion || durationMs < 60) return;
    if (this.bridgeTimer) {
      clearTimeout(this.bridgeTimer);
      this.bridgeTimer = null;
    }
    const cls = direction === 'out' ? 'is-motion-bridge-out' : 'is-motion-bridge-in';
    this.stageEl.style.setProperty('--bridge-ms', `${durationMs}ms`);
    this.stageEl.classList.remove('is-motion-bridge-in', 'is-motion-bridge-out');
    // Force reflow so rapid repeated transitions re-trigger the animation cleanly
    void this.stageEl.offsetWidth;
    this.stageEl.classList.add(cls);
    this.bridgeTimer = setTimeout(() => {
      this.stageEl.classList.remove('is-motion-bridge-in', 'is-motion-bridge-out');
    }, durationMs + 40);
  }

  preloadAll() {
    // Предзагружаем только активные демо-клипы Шале №2, чтобы не тратить трафик на лишние ~10 МБ
    const urls = new Set();
    const chalet2 = this.properties.find((p) => p.id === 'chalet_2');
    if (chalet2) {
      urls.add(chalet2.videos.flyIn);
      urls.add(chalet2.videos.flyOut);
    }
    for (const url of urls) {
      if (url === this.idleUrl || this.preloadPool.has(url)) continue;
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.preload = 'auto';
      v.src = url;
      this.preloadPool.set(url, v);
    }
  }

  async start() {
    const v = this.activeLayer;
    v.src = this.getSlotUrl('idle');
    v.loop = true;
    v.playbackRate = 1.0;
    v.currentTime = 0;
    this.currentClipKey = 'idle';
    this.holdingFinalFrame = false;
    this._setState(DirectorState.IDLE, null);
    try {
      await v.play();
    } catch {
      // Браузер может ждать жест пользователя; poster/anchor.jpg останется виден
    }
    this._startTelemetryLoop();
  }

  togglePause() {
    this.paused = !this.paused;
    const active = this.activeLayer;
    if (this.paused) {
      active.pause();
    } else if (!this.holdingFinalFrame) {
      active.play().catch(() => {});
    }
    this._emitTelemetry();
    return this.paused;
  }

  /** Выбрать дом: плавный пролёт -> цикл у дома (или стоп-кадр в режиме 2 AI-видео) */
  async flyToHouse(propertyId) {
    if (!propertyId) return;
    if (this.state === DirectorState.AT_HOUSE && this.currentPropertyId === propertyId) {
      return;
    }
    if (this.state === DirectorState.FLYING_IN && this.currentPropertyId === propertyId) {
      return;
    }

    const seq = ++this.transitionSeq;
    this._clearPendingTimers();
    this.paused = false;
    this.holdingFinalFrame = false;

    const flyInKey = `flyIn:${propertyId}`;
    const houseIdleKey = `houseIdle:${propertyId}`;
    const twoVideoMode = this.hasCustomFlyInWithoutHouseIdle(propertyId);

    if (this.reducedMotion && !twoVideoMode) {
      this._setState(DirectorState.AT_HOUSE, propertyId);
      await this._transitionTo(houseIdleKey, { loop: true, seq, fadeMs: 220 });
      return;
    }

    this._setState(DirectorState.FLYING_IN, propertyId);
    const fadeMs = this.compareRawMode ? 0 : Math.max(120, this.crossfadeMs);
    const ok = await this._transitionTo(flyInKey, {
      loop: false,
      seq,
      fadeMs,
      bridgeDirection: 'in',
      holdFinalFrame: twoVideoMode,
      onNearEnd: twoVideoMode
        ? (videoEl) => {
            if (seq !== this.transitionSeq) return;
            // Режим 2 AI-видео: аккуратно фиксируем реальный последний кадр AI-ролика (фасад A-Frame!)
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
          }
        : () => {
            if (seq !== this.transitionSeq) return;
            this._setState(DirectorState.AT_HOUSE, propertyId);
            this._transitionTo(houseIdleKey, {
              loop: true,
              seq,
              fadeMs: Math.max(180, this.crossfadeMs),
            });
          },
    });

    if (!ok && seq === this.transitionSeq && !twoVideoMode) {
      this._setState(DirectorState.AT_HOUSE, propertyId);
      await this._transitionTo(houseIdleKey, { loop: true, seq });
    }
  }

  /** Вернуться на общий план */
  async returnToOverview() {
    if (this.state === DirectorState.IDLE || this.state === DirectorState.FLYING_OUT) {
      return;
    }

    const fromPropId = this.currentPropertyId;
    const seq = ++this.transitionSeq;
    this._clearPendingTimers();
    this.paused = false;
    this.holdingFinalFrame = false;

    const twoVideoNoFlyOut = this.hasCustomFlyInWithoutFlyOut(fromPropId);

    if (this.reducedMotion || !fromPropId || twoVideoNoFlyOut) {
      this._setState(DirectorState.IDLE, null);
      await this._transitionTo('idle', {
        loop: true,
        seq,
        fadeMs: Math.max(220, this.crossfadeMs),
        bridgeDirection: twoVideoNoFlyOut ? 'out' : null,
      });
      return;
    }

    const flyOutKey = `flyOut:${fromPropId}`;
    this._setState(DirectorState.FLYING_OUT, fromPropId);
    const ok = await this._transitionTo(flyOutKey, {
      loop: false,
      seq,
      playbackRate: this.flyOutSpeed,
      onNearEnd: () => {
        if (seq !== this.transitionSeq) return;
        this._setState(DirectorState.IDLE, null);
        this._transitionTo('idle', {
          loop: true,
          seq,
          fadeMs: Math.max(180, this.crossfadeMs),
        });
      },
    });
    if (!ok && seq === this.transitionSeq) {
      this._setState(DirectorState.IDLE, null);
      await this._transitionTo('idle', { loop: true, seq });
    }
  }

  _clearPendingTimers() {
    if (this.nearEndTimer) {
      clearTimeout(this.nearEndTimer);
      this.nearEndTimer = null;
    }
    if (this.swapTimer) {
      clearTimeout(this.swapTimer);
      this.swapTimer = null;
    }
  }

  _setState(nextState, propertyId) {
    this.state = nextState;
    this.currentPropertyId = propertyId;
    this.onStateChange({ state: nextState, propertyId, clipKey: this.currentClipKey });
    this._emitTelemetry();
  }

  _waitForFirstDecodedFrame(video) {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      const safety = setTimeout(finish, 450);

      if (typeof video.requestVideoFrameCallback === 'function') {
        video.requestVideoFrameCallback(() => {
          clearTimeout(safety);
          finish();
        });
        return;
      }

      const waitPaint = () => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            clearTimeout(safety);
            finish();
          });
        });
      };

      if (video.readyState >= 2) {
        waitPaint();
      } else {
        video.addEventListener('loadeddata', waitPaint, { once: true });
      }
    });
  }

  async _transitionTo(
    clipKey,
    {
      loop = false,
      seq = this.transitionSeq,
      onNearEnd = null,
      playbackRate = 1.0,
      fadeMs = null,
      bridgeDirection = null,
      holdFinalFrame = false,
    } = {}
  ) {
    const url = this.getSlotUrl(clipKey);
    const active = this.activeLayer;
    const standby = this.standbyLayer;
    const standbyIdx = 1 - this.activeIdx;
    const activeIdx = this.activeIdx;
    const effectiveFadeMs = fadeMs !== null ? fadeMs : this.reducedMotion ? 160 : this.crossfadeMs;

    standby.style.transition = 'none';
    standby.style.opacity = '0';
    standby.style.zIndex = '2';
    active.style.zIndex = '1';
    active.style.opacity = '1';
    this.layerOpacities[activeIdx] = 1;
    this.layerOpacities[standbyIdx] = 0;

    if (standby.dataset.clipUrl !== url) {
      standby.src = url;
      standby.dataset.clipUrl = url;
      standby.load();
    }
    standby.loop = loop;
    standby.muted = true;
    standby.playsInline = true;
    standby.playbackRate = playbackRate;
    try {
      standby.currentTime = 0;
    } catch {
      // ok before metadata
    }

    try {
      await standby.play();
    } catch (err) {
      console.warn('Video play deferred/failed:', url, err);
      return false;
    }
    if (seq !== this.transitionSeq) {
      standby.pause();
      return false;
    }

    await this._waitForFirstDecodedFrame(standby);
    if (seq !== this.transitionSeq) {
      standby.pause();
      return false;
    }

    this.currentClipKey = clipKey;
    if (bridgeDirection) {
      this._triggerMotionBridge(bridgeDirection, Math.max(200, effectiveFadeMs));
    }

    standby.getBoundingClientRect();
    standby.style.transition = `opacity ${effectiveFadeMs}ms cubic-bezier(0.22, 1, 0.36, 1)`;
    standby.style.opacity = '1';
    this.layerOpacities[standbyIdx] = 1;
    this._emitTelemetry();

    if (!loop && onNearEnd) {
      if (holdFinalFrame) {
        // Для реального AI-видео со стоп-кадром в конце НЕ используем wall-clock setTimeout:
        // ждём реального события 'ended' (или остатка < 0.06s), чтобы даже при холодной загрузке
        // ролик гарантированно долетел до финального кадра спальни!
        let fired = false;
        const finishAtEnd = () => {
          if (fired || seq !== this.transitionSeq) return;
          fired = true;
          standby.removeEventListener('ended', finishAtEnd);
          standby.removeEventListener('timeupdate', onTimeUpdate);
          onNearEnd(standby);
        };
        const onTimeUpdate = () => {
          if (seq !== this.transitionSeq) {
            standby.removeEventListener('timeupdate', onTimeUpdate);
            return;
          }
          if (Number.isFinite(standby.duration) && standby.duration > 0.2) {
            if (standby.duration - standby.currentTime <= 0.06) {
              finishAtEnd();
            }
          }
        };
        standby.addEventListener('ended', finishAtEnd, { once: true });
        standby.addEventListener('timeupdate', onTimeUpdate);
      } else {
        // Используем real playback timeupdate вместо wall-clock setTimeout, чтобы даже при
        // медленной буферизации переход произошёл именно за crossfadeMs до реального конца клипа.
        let fired = false;
        const finishNearEnd = () => {
          if (fired || seq !== this.transitionSeq) return;
          fired = true;
          standby.removeEventListener('ended', finishNearEnd);
          standby.removeEventListener('timeupdate', onTimeUpdate);
          onNearEnd(standby);
        };
        const onTimeUpdate = () => {
          if (seq !== this.transitionSeq) {
            standby.removeEventListener('timeupdate', onTimeUpdate);
            return;
          }
          const dur = standby.duration;
          if (!Number.isFinite(dur) || dur <= 0.2) return;
          const leadSec = Math.min(effectiveFadeMs / 1000, dur * 0.25) * (standby.playbackRate || 1.0);
          if (dur - standby.currentTime <= Math.max(0.08, leadSec)) {
            finishNearEnd();
          }
        };
        standby.addEventListener('ended', finishNearEnd, { once: true });
        standby.addEventListener('timeupdate', onTimeUpdate);
      }
    }

    this.swapTimer = setTimeout(() => {
      if (seq !== this.transitionSeq) return;
      active.style.transition = 'none';
      active.style.opacity = '0';
      active.style.zIndex = '0';
      active.pause();
      standby.style.transition = 'none';
      standby.style.zIndex = '1';
      standby.style.opacity = '1';
      this.activeIdx = standbyIdx;
      this.layerOpacities[standbyIdx] = 1;
      this.layerOpacities[activeIdx] = 0;
      this._emitTelemetry();
    }, effectiveFadeMs + 24);

    return true;
  }

  _startTelemetryLoop() {
    let lastEmit = 0;
    const tick = (now) => {
      if (now - lastEmit > 110) {
        lastEmit = now;
        this._emitTelemetry();
      }
      this.rafHandle = requestAnimationFrame(tick);
    };
    this.rafHandle = requestAnimationFrame(tick);
  }

  _emitTelemetry() {
    const a = this.layers[0];
    const b = this.layers[1];
    const cur = this.activeLayer;
    this.onTelemetry({
      state: this.state,
      propertyId: this.currentPropertyId,
      activeLayerName: this.activeIdx === 0 ? 'A' : 'B',
      clipKey: this.currentClipKey,
      currentTime: Number.isFinite(cur.currentTime) ? cur.currentTime : 0,
      duration: Number.isFinite(cur.duration) ? cur.duration : 0,
      layerAOpacity: Number(getComputedStyle(a).opacity || this.layerOpacities[0]).toFixed(2),
      layerBOpacity: Number(getComputedStyle(b).opacity || this.layerOpacities[1]).toFixed(2),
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
