/* ============================================================
   Единицы измерения веса.

   Инвариант: в хранилище вес лежит ТОЛЬКО в килограммах.
   Единицы влияют на отображение и ввод, но не на данные.
   Конвертация происходит строго на границах интерфейса.
   ============================================================ */
const KG_PER_LB = 0.45359237;

const toKg = (w, unit) => (unit === 'lb' ? w * KG_PER_LB : w);
const fromKg = (w, unit) => (unit === 'lb' ? w / KG_PER_LB : w);

/** Объект-конвертер для одного выбранного пользователем режима единиц. */
class UnitConverter {
  constructor(unit = 'kg') {
    this.unit = unit === 'lb' ? 'lb' : 'kg';
  }

  /** Килограммы из хранилища → число в единицах пользователя. */
  toDisplay(kg) { return fromKg(kg, this.unit); }

  /** Число, введённое пользователем → килограммы для хранилища. */
  fromDisplay(value) { return toKg(value, this.unit); }

  /** Подпись единиц: «кг» или «фн». */
  get label() { return this.unit === 'lb' ? 'фн' : 'кг'; }

  /** Готовая строка «число + единицы». */
  format(kg, digits = 1) {
    const n = this.toDisplay(kg);
    return (Number.isFinite(n) ? n.toFixed(digits) : '—') + ' ' + this.label;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { KG_PER_LB, toKg, fromKg, UnitConverter };
}
