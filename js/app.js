// Главная точка входа: сборка интерактивной сцены, SVG-зон, клавиатуры,
// двухбуферного видео-директора, панели бронирования и fallback для <dialog closedby="any">.

import { DEFAULT_IDLE_URL, PROPERTIES, formatRub, getPropertyById } from './resortData.js';
import { DirectorState, SeamlessVideoDirector } from './videoDirector.js';
import { BookingUI } from './bookingUI.js';
import { StudioPanel } from './studioPanel.js';

function installDialogLightDismissFallback() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

function buildHotspotsSvg(svgEl, onSelect, onHover) {
  const ns = 'http://www.w3.org/2000/svg';
  svgEl.innerHTML = '';

  for (const prop of PROPERTIES) {
    const g = document.createElementNS(ns, 'g');
    g.setAttribute('class', 'hotspot-zone');
    g.setAttribute('tabindex', '0');
    g.setAttribute('role', 'button');
    g.setAttribute('aria-label', `${prop.name}, от ${formatRub(prop.pricePerNight)} за ${prop.unitLabel}`);
    g.dataset.propId = prop.id;

    // 1. Кликабельный полигон крыши
    const poly = document.createElementNS(ns, 'polygon');
    poly.setAttribute('class', 'hotspot-poly');
    poly.setAttribute('points', prop.polygon);
    g.appendChild(poly);

    // 2. Пульсирующий маячок в центре
    const pulse = document.createElementNS(ns, 'circle');
    pulse.setAttribute('class', 'hotspot-pulse');
    pulse.setAttribute('cx', String(prop.pin.x));
    pulse.setAttribute('cy', String(prop.pin.y));
    pulse.setAttribute('r', '16');
    g.appendChild(pulse);

    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('class', 'hotspot-dot');
    dot.setAttribute('cx', String(prop.pin.x));
    dot.setAttribute('cy', String(prop.pin.y));
    dot.setAttribute('r', '13');
    g.appendChild(dot);

    const num = document.createElementNS(ns, 'text');
    num.setAttribute('class', 'hotspot-num');
    num.setAttribute('x', String(prop.pin.x));
    num.setAttribute('y', String(prop.pin.y + 0.5));
    num.textContent = prop.keyNum;
    g.appendChild(num);

    // 3. Компактная плашка с названием и ценой
    const px = Math.max(82, Math.min(494, prop.pin.x + prop.labelOffset.dx));
    const py = Math.max(52, prop.pin.y + prop.labelOffset.dy);
    const pillW = prop.id === 'pavilion' ? 142 : 124;
    const pillH = 40;

    const pillBg = document.createElementNS(ns, 'rect');
    pillBg.setAttribute('class', 'hotspot-pill-bg');
    pillBg.setAttribute('x', String(px - pillW / 2));
    pillBg.setAttribute('y', String(py - pillH / 2));
    pillBg.setAttribute('width', String(pillW));
    pillBg.setAttribute('height', String(pillH));
    pillBg.setAttribute('rx', '12');
    g.appendChild(pillBg);

    const title = document.createElementNS(ns, 'text');
    title.setAttribute('class', 'hotspot-pill-title');
    title.setAttribute('x', String(px));
    title.setAttribute('y', String(py - 4));
    title.setAttribute('text-anchor', 'middle');
    title.textContent = prop.shortName;
    g.appendChild(title);

    const price = document.createElementNS(ns, 'text');
    price.setAttribute('class', 'hotspot-pill-price');
    price.setAttribute('x', String(px));
    price.setAttribute('y', String(py + 12));
    price.setAttribute('text-anchor', 'middle');
    price.textContent = `от ${formatRub(prop.pricePerNight)}`;
    g.appendChild(price);

    g.addEventListener('click', () => onSelect(prop.id));
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelect(prop.id);
      }
    });
    g.addEventListener('mouseenter', () => onHover(prop.id));
    g.addEventListener('mouseleave', () => onHover(null));
    svgEl.appendChild(g);
  }
}

function buildHouseLists(desktopListEl, mobileBarEl, onSelect, onHover) {
  desktopListEl.innerHTML = '';
  mobileBarEl.innerHTML = '';

  for (const prop of PROPERTIES) {
    // Desktop card button
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'house-item';
    btn.dataset.propId = prop.id;
    btn.innerHTML = `
      <span class="house-item-left">
        <span class="house-item-num">${prop.keyNum}</span>
        <span class="house-item-text">
          <span class="house-item-name">${prop.name}</span>
          <span class="house-item-meta">${prop.areaM2} м² · до ${prop.maxGuests} гостей</span>
        </span>
      </span>
      <span class="house-item-price">${formatRub(prop.pricePerNight)}</span>
    `;
    btn.addEventListener('click', () => onSelect(prop.id));
    btn.addEventListener('mouseenter', () => onHover(prop.id));
    btn.addEventListener('mouseleave', () => onHover(null));
    desktopListEl.appendChild(btn);

    // Mobile pill chip — короткие чистые названия
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'mobile-chip';
    chip.dataset.propId = prop.id;
    chip.textContent = prop.shortName;
    chip.addEventListener('click', () => onSelect(prop.id));
    mobileBarEl.appendChild(chip);
  }
}

function main() {
  installDialogLightDismissFallback();

  const videoIdle = document.getElementById('video-idle');
  const videoFlyIn = document.getElementById('video-flyin');
  const videoFlyOut = document.getElementById('video-flyout');
  const hotspotsSvg = document.getElementById('hotspot-overlay');
  const desktopList = document.getElementById('desktop-house-list');
  const mobileBar = document.getElementById('mobile-house-bar');
  const mobileTopbar = document.getElementById('mobile-topbar');
  const backBtn = document.getElementById('btn-back');
  const hintEl = document.getElementById('stage-hint');
  const pauseBtn = document.getElementById('btn-pause-motion');
  const mobilePauseBtn = document.getElementById('mobile-btn-pause');
  const studioBtns = document.querySelectorAll('[data-action="open-studio"]');
  const debugToggleBtn = document.getElementById('btn-toggle-debug');
  const compareBtns = document.querySelectorAll('[data-action="toggle-compare-raw"]');
  const launchChalet2Btns = document.querySelectorAll('[data-action="launch-chalet-2"]');
  const debugHud = document.getElementById('debug-hud');

  const confirmDialog = document.getElementById('booking-confirm-dialog');
  const studioDialog = document.getElementById('studio-dialog');
  const sheetEl = document.getElementById('booking-sheet');
  const welcomeEl = document.getElementById('welcome-seam-card');

  const bookingUI = new BookingUI({
    sheetEl,
    welcomeEl,
    confirmDialog,
    onCloseRequest: () => director.returnToOverview(),
  });

  const setHovered = (propId) => {
    for (const el of document.querySelectorAll('.hotspot-zone, .house-item')) {
      el.classList.toggle('is-hovered', Boolean(propId) && el.dataset.propId === propId);
    }
  };

  const setDebugVisible = (visible) => {
    if (debugHud) debugHud.classList.toggle('is-hidden', !visible);
    if (debugToggleBtn) debugToggleBtn.setAttribute('aria-pressed', String(visible));
    const cb = studioDialog ? studioDialog.querySelector('#studio-debug-toggle') : null;
    if (cb) cb.checked = visible;
  };

  const director = new SeamlessVideoDirector({
    videoIdle,
    videoFlyIn,
    videoFlyOut,
    idleUrl: DEFAULT_IDLE_URL,
    properties: PROPERTIES,
    onStateChange: ({ state, propertyId }) => {
      const isOverview = state === DirectorState.IDLE;
      const isAtHouse = state === DirectorState.AT_HOUSE;
      const isFlyingIn = state === DirectorState.FLYING_IN;

      hotspotsSvg.classList.toggle('is-hidden', !isOverview);
      if (hintEl) hintEl.classList.toggle('is-hidden', !isOverview);
      if (mobileBar) mobileBar.classList.toggle('is-hidden', !isOverview);
      if (mobileTopbar) mobileTopbar.classList.toggle('is-hidden', !isOverview);
      backBtn.classList.toggle('is-hidden', isOverview);

      for (const item of document.querySelectorAll('.house-item')) {
        item.classList.toggle('is-active', Boolean(propertyId) && item.dataset.propId === propertyId && !isOverview);
      }

      if (isAtHouse && propertyId) {
        const prop = getPropertyById(propertyId);
        if (prop) bookingUI.open(prop);
      } else if (isFlyingIn && propertyId) {
        bookingUI.close();
      } else if (state === DirectorState.FLYING_OUT || isOverview) {
        bookingUI.close();
      }
    },
    onTelemetry: (t) => {
      if (!debugHud || debugHud.classList.contains('is-hidden')) return;
      debugHud.querySelector('[data-dbg="state"]').textContent = t.state;
      debugHud.querySelector('[data-dbg="clip"]').textContent = t.clipKey;
      debugHud.querySelector('[data-dbg="active"]').textContent = t.activeLayerName;
      debugHud.querySelector('[data-dbg="layers"]').textContent = `A:${t.layerAOpacity}  B:${t.layerBOpacity}`;
      debugHud.querySelector('[data-dbg="time"]').textContent = `${t.currentTime.toFixed(2)}s / ${t.duration.toFixed(2)}s`;
      debugHud.querySelector('[data-dbg="fade"]').textContent = `${t.crossfadeMs}мс · Bridge:${t.motionBridge ? 'ON' : 'OFF'}${t.holdingFinalFrame ? ' · HOLD' : ''}`;
    },
  });

  const studio = studioDialog
    ? new StudioPanel({
        dialogEl: studioDialog,
        director,
        debugHudEl: debugHud,
        onToggleDebug: setDebugVisible,
      })
    : null;

  const handleSelectHouse = () => {
    // В демо-режиме клик по любому зданию всегда открывает Шале №2 с реальным AI-пролётом
    director.flyToHouse('chalet_2');
  };

  buildHotspotsSvg(hotspotsSvg, handleSelectHouse, setHovered);
  buildHouseLists(desktopList, mobileBar, handleSelectHouse, setHovered);

  backBtn.addEventListener('click', () => director.returnToOverview());

  const syncPauseLabels = (paused) => {
    const label = paused ? 'Возобновить фон' : 'Пауза фона';
    if (pauseBtn) pauseBtn.textContent = label;
    if (mobilePauseBtn) mobilePauseBtn.textContent = paused ? '▶' : '⏸';
  };

  const handleTogglePause = () => {
    const paused = director.togglePause();
    syncPauseLabels(paused);
  };
  if (pauseBtn) pauseBtn.addEventListener('click', handleTogglePause);
  if (mobilePauseBtn) mobilePauseBtn.addEventListener('click', handleTogglePause);

  for (const btn of studioBtns) {
    if (studio) btn.addEventListener('click', () => studio.open());
  }

  if (debugToggleBtn && debugHud) {
    debugToggleBtn.addEventListener('click', () => {
      const next = debugHud.classList.contains('is-hidden');
      setDebugVisible(next);
    });
  }

  const syncCompareBtns = (isRaw) => {
    for (const btn of compareBtns) {
      btn.setAttribute('aria-pressed', String(isRaw));
      btn.textContent = isRaw ? 'Сырой стык (ДО фикса)' : 'Бесшовный стык (ФИКС)';
    }
  };
  for (const btn of compareBtns) {
    btn.addEventListener('click', () => {
      const nextRaw = !director.compareRawMode;
      director.setCompareRawMode(nextRaw);
      syncCompareBtns(nextRaw);
    });
  }

  for (const btn of launchChalet2Btns) {
    btn.addEventListener('click', () => {
      director.flyToHouse('chalet_2');
    });
  }

  // Клавиатурная навигация: Esc возвращает на карту, 1-4 перелетают к домикам
  document.addEventListener('keydown', (e) => {
    if ((studioDialog && studioDialog.open) || (confirmDialog && confirmDialog.open)) return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

    if (e.key === 'Escape' && director.state !== DirectorState.IDLE) {
      director.returnToOverview();
      return;
    }
    const prop = PROPERTIES.find((p) => p.keyNum === e.key);
    if (prop) {
      director.flyToHouse('chalet_2');
    }
  });

  // Разблокируем все 3 видео-слоя на первом же тапе (критично для iOS Safari / мобильного Chrome)
  const unlockOnce = () => director.unlockMobileVideos();
  document.addEventListener('pointerdown', unlockOnce, { once: true, passive: true });
  document.addEventListener('touchstart', unlockOnce, { once: true, passive: true });

  director.start();
}

main();
