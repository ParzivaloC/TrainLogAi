/* ============================================================
   Таймер отдыха: чистая логика расписания без DOM и таймеров.
   Интерфейсный слой только показывает обратный отсчёт, а правила
   «сколько отдыхать по умолчанию» и формат времени тестируются
   отдельно от браузера.
   ============================================================ */
class RestSchedule {
  static COMPOUND_SECONDS = 180;
  static ISOLATION_SECONDS = 90;
  static DEFAULT_SECONDS = 120;

  /** Базовые и многосуставные движения отдыхают дольше изоляции. */
  static defaultSeconds(def) {
    if (!def) return RestSchedule.DEFAULT_SECONDS;
    return def.pattern === 'isolation' ? RestSchedule.ISOLATION_SECONDS : RestSchedule.COMPOUND_SECONDS;
  }

  /** Секунды → «ММ:СС» (всегда две цифры в минутах и секундах). */
  static format(seconds) {
    const s = Math.max(0, Math.ceil(Number(seconds) || 0));
    const m = Math.floor(s / 60), r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  /** Подпись пресета кнопки: 90 → «1:30». */
  static presetLabel(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    const m = Math.floor(s / 60), r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { RestSchedule };
}
