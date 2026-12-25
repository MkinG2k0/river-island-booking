// AI Видео-студия: пошаговая схема склейки 2 РЕАЛЬНЫХ AI-видео,
// быстрый тест пары (idle.mp4 + flyin.mp4 к Шале №2 A-Frame),
// переключатель Motion-Bridge и готовые команды prep_seamless_pair.py.

import { FFMPEG_NORMALIZE_CMD, IDLE_AI_PROMPT, PROPERTIES } from './resortData.js';

const PREP_EXTRACT_CMD = `python scripts/prep_seamless_pair.py extract-frames ^
  --idle my_idle.mp4 ^
  --house-photo assets/chalet_2_front.jpg`;

const PREP_PAIR_CMD = `python scripts/prep_seamless_pair.py prepare ^
  --idle my_idle.mp4 ^
  --flyin my_flyin.mp4 ^
  --target chalet_2`;

export class StudioPanel {
  constructor({ dialogEl, director, debugHudEl, onToggleDebug }) {
    this.dialog = dialogEl;
    this.director = director;
    this.debugHudEl = debugHudEl;
    this.onToggleDebug = onToggleDebug || (() => {});

    this._bindTabs();
    this._bindControls();
    this._renderQuickPairUploads();
    this._renderUploadSlots();
    this._renderPrompts();

    this.dialog.addEventListener('close', () => {
      this.dialog.returnValue = '';
    });
  }

  open(tab = null) {
    if (tab) {
      const targetTab = this.dialog.querySelector(`.studio-tab[data-tab="${tab}"]`);
      if (targetTab) targetTab.click();
    }
    this.dialog.showModal();
  }

  _bindTabs() {
    const tabs = Array.from(this.dialog.querySelectorAll('.studio-tab'));
    const panels = Array.from(this.dialog.querySelectorAll('.studio-panel'));
    for (const tab of tabs) {
      tab.addEventListener('click', () => {
        const target = tab.dataset.tab;
        for (const t of tabs) {
          t.setAttribute('aria-selected', t === tab ? 'true' : 'false');
        }
        for (const p of panels) {
          p.classList.toggle('is-active', p.dataset.panel === target);
        }
      });
    }
  }

  _bindControls() {
    const fadeSlider = this.dialog.querySelector('#studio-crossfade');
    const fadeVal = this.dialog.querySelector('[data-field="crossfade-val"]');
    const speedSlider = this.dialog.querySelector('#studio-flyout-speed');
    const speedVal = this.dialog.querySelector('[data-field="speed-val"]');
    const bridgeCheck = this.dialog.querySelector('#studio-bridge-toggle');
    const debugCheck = this.dialog.querySelector('#studio-debug-toggle');

    if (fadeSlider) {
      fadeSlider.value = String(this.director.crossfadeMs);
      fadeVal.textContent = `${this.director.crossfadeMs} мс`;
      fadeSlider.addEventListener('input', () => {
        const ms = Number(fadeSlider.value);
        this.director.setCrossfadeMs(ms);
        fadeVal.textContent = `${ms} мс`;
      });
    }

    if (speedSlider) {
      speedSlider.value = String(this.director.flyOutSpeed);
      speedVal.textContent = `${this.director.flyOutSpeed.toFixed(1)}×`;
      speedSlider.addEventListener('input', () => {
        const rate = Number(speedSlider.value);
        this.director.setFlyOutSpeed(rate);
        speedVal.textContent = `${rate.toFixed(1)}×`;
      });
    }

    if (bridgeCheck) {
      bridgeCheck.checked = this.director.enableMotionBridge;
      bridgeCheck.addEventListener('change', () => {
        this.director.setMotionBridge(bridgeCheck.checked);
      });
    }

    if (debugCheck) {
      debugCheck.addEventListener('change', () => {
        this.onToggleDebug(debugCheck.checked);
      });
    }
  }

  _renderQuickPairUploads() {
    const container = this.dialog.querySelector('[data-field="quick-pair-grid"]');
    if (!container) return;

    const pairSlots = [
      {
        key: 'idle',
        badge: 'Видео 1',
        label: 'Общий фон (idle.mp4)',
        hint: 'Неподвижная камера с живой рекой',
      },
      {
        key: 'flyIn:chalet_2',
        badge: 'Видео 2',
        label: 'Пролёт к Шале №2 (A-Frame)',
        hint: 'Real AI Fly-in: anchor → фасад. В режиме 2 видео задержится на финальном кадре!',
      },
    ];

    container.innerHTML = '';
    for (const slot of pairSlots) {
      const card = document.createElement('div');
      card.className = 'upload-slot upload-slot-featured';
      card.innerHTML = `
        <span class="arch-step-num" style="width:fit-content;margin-bottom:2px;">${slot.badge}</span>
        <strong>${slot.label}</strong>
        <span style="font-size:0.73rem;color:var(--text-secondary);line-height:1.35;">${slot.hint}</span>
        <input type="file" accept="video/mp4,video/webm" aria-label="Загрузить ${slot.label}">
        <span data-status style="color:var(--text-muted);font-size:0.72rem;">Ожидание вашего AI-файла (сейчас демо)</span>
      `;
      const input = card.querySelector('input');
      const status = card.querySelector('[data-status]');
      input.addEventListener('change', () => {
        const file = input.files && input.files[0];
        if (!file) return;
        const blobUrl = URL.createObjectURL(file);
        this.director.setCustomClip(slot.key, blobUrl);
        card.classList.add('is-custom');
        status.textContent = `Подключено: ${file.name}`;
        status.style.color = 'var(--accent-teal)';
      });
      container.appendChild(card);
    }
  }

  _renderUploadSlots() {
    const grid = this.dialog.querySelector('[data-field="upload-grid"]');
    if (!grid) return;

    const slots = PROPERTIES.flatMap((p) => [
      { key: `flyIn:${p.id}`, label: `Подлёт → ${p.shortName}` },
      { key: `houseIdle:${p.id}`, label: `Цикл у дома → ${p.shortName}` },
      { key: `flyOut:${p.id}`, label: `Отлёт ← ${p.shortName}` },
    ]);

    grid.innerHTML = '';
    for (const slot of slots) {
      const card = document.createElement('div');
      card.className = 'upload-slot';
      card.innerHTML = `
        <strong>${slot.label}</strong>
        <input type="file" accept="video/mp4,video/webm" aria-label="Загрузить видео для ${slot.label}">
        <span data-status style="color:var(--text-muted);font-size:0.72rem;">Используется демо-клип</span>
      `;
      const input = card.querySelector('input');
      const status = card.querySelector('[data-status]');
      input.addEventListener('change', () => {
        const file = input.files && input.files[0];
        if (!file) return;
        const blobUrl = URL.createObjectURL(file);
        this.director.setCustomClip(slot.key, blobUrl);
        card.classList.add('is-custom');
        status.textContent = `Активно: ${file.name}`;
        status.style.color = 'var(--accent-teal)';
      });
      grid.appendChild(card);
    }
  }

  _renderPrompts() {
    const container = this.dialog.querySelector('[data-field="prompts-list"]');
    if (!container) return;

    const chalet2 = PROPERTIES.find((p) => p.id === 'chalet_2');
    const items = [
      {
        title: 'Шаг A — Извлечь идеальные Start & End кадры из вашего idle.mp4 (Python + FFmpeg)',
        text: PREP_EXTRACT_CMD,
      },
      {
        title: 'Шаг B — Промпт для Видео 2: реальный пролёт к Шале №2 (A-Frame, First + Last Frame)',
        text: chalet2 ? chalet2.aiPromptFlyIn : '',
      },
      {
        title: 'Шаг C — Нормализовать пару, выровнять экспозицию и собрать обратный отлёт 1.45×',
        text: PREP_PAIR_CMD,
      },
      {
        title: 'Промпт для Видео 1: статичный живой цикл (idle.mp4) — First = Last = anchor.jpg',
        text: IDLE_AI_PROMPT,
      },
      {
        title: 'Базовая команда FFmpeg (если делаете вручную)',
        text: FFMPEG_NORMALIZE_CMD,
      },
    ];

    container.innerHTML = '';
    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'prompt-card';
      card.innerHTML = `
        <div class="prompt-card-head">
          <strong>${item.title}</strong>
          <button type="button" class="btn-copy">Копировать</button>
        </div>
        <pre class="prompt-code"></pre>
      `;
      card.querySelector('pre').textContent = item.text;
      const btn = card.querySelector('button');
      btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(item.text);
          const old = btn.textContent;
          btn.textContent = 'Скопировано!';
          setTimeout(() => {
            btn.textContent = old;
          }, 1400);
        } catch {
          btn.textContent = 'Выделите текст';
        }
      });
      container.appendChild(card);
    }
  }
}
