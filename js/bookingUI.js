// Упрощённая демо-панель бронирования: только заголовок, даты, гости и кнопка с суммой.

import { formatRub } from './resortData.js';

function toInputDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function diffDays(startStr, endStr) {
  const s = new Date(`${startStr}T00:00:00`);
  const e = new Date(`${endStr}T00:00:00`);
  const ms = e - s;
  return Number.isFinite(ms) ? Math.round(ms / 86400000) : 0;
}

function formatRuDate(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

export class BookingUI {
  constructor({ sheetEl, welcomeEl, confirmDialog, onCloseRequest }) {
    this.sheetEl = sheetEl;
    this.welcomeEl = welcomeEl;
    this.confirmDialog = confirmDialog;
    this.onCloseRequest = onCloseRequest || (() => {});

    this.property = null;
    this.guests = 2;

    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);
    const checkout = new Date(today);
    checkout.setDate(today.getDate() + 3);

    this.checkIn = toInputDate(tomorrow);
    this.checkOut = toInputDate(checkout);
    this.todayStr = toInputDate(today);

    this._bindDialog();
    this._bindForm();
  }

  _bindDialog() {
    if (!this.confirmDialog) return;
    this.confirmDialog.addEventListener('close', () => {
      this.confirmDialog.returnValue = '';
    });
  }

  _bindForm() {
    this.titleEl = this.sheetEl.querySelector('[data-field="title"]');
    this.metaEl = this.sheetEl.querySelector('[data-field="meta"]');
    this.formEl = this.sheetEl.querySelector('#booking-form');
    this.checkInInput = this.sheetEl.querySelector('#booking-checkin');
    this.checkOutInput = this.sheetEl.querySelector('#booking-checkout');
    this.guestsValEl = this.sheetEl.querySelector('[data-field="guests"]');
    this.btnMinus = this.sheetEl.querySelector('[data-action="guests-minus"]');
    this.btnPlus = this.sheetEl.querySelector('[data-action="guests-plus"]');
    this.submitCtaEl = this.sheetEl.querySelector('[data-field="submit-cta"]');
    this.errorEl = this.sheetEl.querySelector('[data-field="error"]');
    this.closeMobileBtn = this.sheetEl.querySelector('[data-action="sheet-close"]');

    this.checkInInput.min = this.todayStr;
    this.checkInInput.value = this.checkIn;
    this.checkOutInput.min = this.checkIn;
    this.checkOutInput.value = this.checkOut;

    this.checkInInput.addEventListener('change', () => {
      this.checkIn = this.checkInInput.value;
      if (diffDays(this.checkIn, this.checkOut) < 1) {
        const next = new Date(`${this.checkIn}T00:00:00`);
        next.setDate(next.getDate() + 1);
        this.checkOut = toInputDate(next);
        this.checkOutInput.value = this.checkOut;
      }
      this.checkOutInput.min = this.checkIn;
      this._updatePrice();
    });

    this.checkOutInput.addEventListener('change', () => {
      this.checkOut = this.checkOutInput.value;
      this._updatePrice();
    });

    this.btnMinus.addEventListener('click', () => {
      if (this.guests > 1) {
        this.guests -= 1;
        this._updateGuestsUI();
      }
    });

    this.btnPlus.addEventListener('click', () => {
      const max = this.property ? this.property.maxGuests : 6;
      if (this.guests < max) {
        this.guests += 1;
        this._updateGuestsUI();
      }
    });

    this.closeMobileBtn.addEventListener('click', () => this.onCloseRequest());

    this.formEl.addEventListener('submit', (e) => {
      e.preventDefault();
      this._handleSubmit();
    });
  }

  open(property) {
    this.property = property;
    this.guests = Math.min(2, property.maxGuests);
    this.errorEl.textContent = '';

    this.titleEl.textContent = property.name;
    this.metaEl.textContent = `${property.areaM2} м² · до ${property.maxGuests} гостей · ★ ${property.rating} · ${formatRub(property.pricePerNight)}/${property.unitLabel}`;

    this._updateGuestsUI();
    this._updatePrice();

    this.welcomeEl.classList.add('is-hidden');
    this.sheetEl.classList.remove('is-hidden');
  }

  close() {
    this.sheetEl.classList.add('is-hidden');
    this.welcomeEl.classList.remove('is-hidden');
  }

  _updateGuestsUI() {
    const max = this.property ? this.property.maxGuests : 6;
    this.guestsValEl.textContent = String(this.guests);
    this.btnMinus.disabled = this.guests <= 1;
    this.btnPlus.disabled = this.guests >= max;
  }

  _computeTotals() {
    if (!this.property) return { nights: 1, total: 0 };
    const nights = Math.max(1, diffDays(this.checkIn, this.checkOut));
    return { nights, total: nights * this.property.pricePerNight };
  }

  _updatePrice() {
    if (!this.property) return;
    const rawDiff = diffDays(this.checkIn, this.checkOut);
    if (rawDiff < 1) {
      this.errorEl.textContent = 'Дата выезда должна быть позже даты заезда.';
    } else {
      this.errorEl.textContent = '';
    }
    const { total } = this._computeTotals();
    this.submitCtaEl.textContent = `Забронировать · ${formatRub(total)}`;
  }

  _handleSubmit() {
    if (!this.property) return;
    const rawDiff = diffDays(this.checkIn, this.checkOut);
    if (rawDiff < 1) {
      this.errorEl.textContent = 'Выберите корректный диапазон дат (минимум 1 ночь).';
      this.checkOutInput.focus();
      return;
    }
    this.errorEl.textContent = '';

    const { nights, total } = this._computeTotals();
    const code = `RO-${Math.floor(100000 + Math.random() * 899999)}`;

    const voucher = this.confirmDialog.querySelector('[data-field="voucher"]');
    voucher.innerHTML = `
      <span class="voucher-code">Бронь ${code}</span>
      <div class="voucher-row"><span>Объект</span><strong>${this.property.name}</strong></div>
      <div class="voucher-row"><span>Даты</span><strong>${formatRuDate(this.checkIn)} — ${formatRuDate(this.checkOut)} (${nights})</strong></div>
      <div class="voucher-row"><span>Гостей</span><strong>${this.guests}</strong></div>
      <div class="voucher-row" style="border-top:1px solid rgba(255,255,255,0.12);padding-top:8px;margin-top:4px;">
        <span>Итого (демо)</span>
        <strong style="color:#f0b167;font-size:1.05rem;">${formatRub(total)}</strong>
      </div>
    `;

    this.confirmDialog.showModal();
  }
}
