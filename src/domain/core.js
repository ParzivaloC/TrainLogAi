/* ============================================================
   Доменное ядро: оценка 1ПМ, дробный объём и детекция плато.
   Чистые классы-сервисы без DOM и без побочных эффектов —
   поэтому ядро работает и в браузере, и в Node-тестах.
   ============================================================ */
/*__NODE_ONLY_START__*/
const { MUSCLES, SEED_EXERCISES } = require('./catalog.js');
const { UnitConverter, KG_PER_LB, toKg, fromKg } = require('./units.js');
const { SetRules } = require('./session.js');
/*__NODE_ONLY_END__*/

/* ============================================================
   Estimator — расчётный 1ПМ через сменные формулы-стратегии.

   Эпли:   1ПМ = w * (1 + r/30)
   Бжицки: 1ПМ = w * 36 / (37 - r)

   Обе хорошо валидируются в диапазоне 2–10 повторов (r ≈ 0.99 для жима).
   Дальше ~10 повторов начинает доминировать межиндивидуальный
   разброс выносливости. Для приседа со штангой ни одна формула
   не показала приемлемой точности (DiStasio, 2014) — поэтому
   присед понижается в уверенности независимо от числа повторов.
   ============================================================ */
class Estimator {
  /* Все формулы принимают вес В КИЛОГРАММАХ.
     Для Эпли и Бжицки единицы не важны (множитель сокращается),
     но у Марзагао в знаменателе стоит ln(w) — там единицы критичны,
     поэтому нормализация обязательна для всех, чтобы не было соблазна
     вызвать формулу «как есть». */
  static FORMULAS = {
    epley: {
      label: 'Эпли',
      // При r=1 обязан вернуть ровно w; исходная формула даёт 1.033w.
      fn: (w, r) => (r === 1 ? w : w * (1 + r / 30))
    },
    brzycki: {
      label: 'Бжицки',
      // Полюс при r=37; дальше не определена.
      fn: (w, r) => (r >= 37 ? null : w * 36 / (37 - r))
    },
    marzagao: {
      label: 'Марзагао',
      // 1ПМ = w * (1 + (r-1)^0.85 / k(w)),  k(w) = -2.55 + 4.58*ln(w), w в кг.
      // k(w) уходит в ноль около 1.75 кг, поэтому авторы ставят ограничитель k >= 0.5.
      fn: (w, r) => {
        if (r === 1) return w;
        const k = Math.max(0.5, -2.55 + 4.58 * Math.log(w));
        return w * (1 + Math.pow(r - 1, 0.85) / k);
      },
      // Выведена на подходах со свободным весом и тренажёрами; упражнения
      // с весом тела из датасета исключены, поэтому там её не применяем.
      appliesTo: opts => !opts.bodyweight
    }
  };

  static CONFIDENCE = {
    measured:   { rank: 3, label: 'Измерено',  note: 'Истинный одноповторный максимум. Оценка не применялась.' },
    good:       { rank: 2, label: 'Надёжно',   note: 'В диапазоне 2–10 повторов, где формулы Эпли и Бжицки валидированы.' },
    low:        { rank: 1, label: 'Низкая',    note: 'Здесь оценка деградирует — использовать только как ориентир.' },
    unreliable: { rank: 0, label: 'Ненадёжно', note: 'За пределами любого валидированного диапазона. Показано для полноты, не для планирования.' }
  };

  /** Расхождение формул выше этого порога само по себе понижает уверенность. */
  static SPREAD_DEMOTE_PCT = 15;

  static classify(reps, pattern) {
    const reasons = [];
    let level;

    if (reps <= 0 || !Number.isFinite(reps)) return { level: 'unreliable', reasons: ['Некорректное число повторов.'] };

    if (reps === 1) {
      level = 'measured';
    } else if (reps <= 10) {
      level = 'good';
    } else if (reps <= 15) {
      level = 'low';
      reasons.push('Больше 10 повторов: межиндивидуальный разброс выносливости начинает доминировать над оценкой.');
    } else {
      level = 'unreliable';
      reasons.push('Далеко за валидированным диапазоном — формулы экстраполируют.');
    }

    // Понижение для приседа накладывается поверх вердикта по числу повторов.
    if (pattern === 'squat' && level !== 'unreliable') {
      const demoted = level === 'measured' ? 'measured' : 'low';
      if (demoted !== level) {
        reasons.push('Присед: ни одна формула не показала приемлемой точности для приседа со штангой (DiStasio, 2014).');
        level = demoted;
      } else if (level === 'low') {
        reasons.push('Присед: для этого движения формулы ненадёжны дополнительно.');
      }
    }

    return { level, reasons };
  }

  static median(xs) {
    const a = xs.slice().sort((x, y) => x - y);
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  /**
   * @param {number} weight  вес в единицах opts.unit
   * @param {number} reps
   * @param {string} pattern паттерн движения
   * @param {{unit?:'kg'|'lb', bodyweight?:boolean, estimable?:boolean}} [opts]
   * @returns {null|object} значения возвращаются в тех же единицах, что и вход
   */
  static estimate(weight, reps, pattern, opts) {
    opts = opts || {};
    const unit = opts.unit === 'lb' ? 'lb' : 'kg';
    const w = Number(weight), r = Number(reps);
    if (opts.estimable === false) return null;      // упражнения на время
    if (!Number.isFinite(w) || w <= 0) return null;
    if (!Number.isFinite(r) || r <= 0) return null;

    const wKg = toKg(w, unit);
    const byFormula = {};
    const vals = [];
    for (const [key, f] of Object.entries(Estimator.FORMULAS)) {
      if (f.appliesTo && !f.appliesTo(opts)) { byFormula[key] = null; continue; }
      const kg = f.fn(wKg, r);
      const v = (kg === null || !Number.isFinite(kg)) ? null : fromKg(kg, unit);
      byFormula[key] = v;
      if (v !== null) vals.push(v);
    }
    if (!vals.length) return null;

    const point = Estimator.median(vals);
    const low = Math.min(...vals);
    const high = Math.max(...vals);
    const spread = high - low;
    const spreadPct = point > 0 ? (spread / point) * 100 : 0;

    const { level, reasons } = Estimator.classify(r, pattern);
    let confidence = level;

    // Сильное расхождение формул — самостоятельный признак ненадёжности,
    // независимый от числа повторов. Ярче всего проявляется на лёгкой изоляции,
    // где Марзагао расходится с классикой на десятки процентов.
    if (spreadPct > Estimator.SPREAD_DEMOTE_PCT && confidence !== 'measured') {
      const order = ['unreliable', 'low', 'good'];
      const i = order.indexOf(confidence);
      if (i > 0) confidence = order[i - 1];
      reasons.push(`Формулы расходятся на ${spreadPct.toFixed(0)} % — на лёгких весах классические уравнения и Марзагао дают принципиально разные оценки, и проверить, кто прав, нечем.`);
    }

    if (opts.bodyweight) {
      reasons.push('Упражнение с весом тела: учитывается только внешнее отягощение, поэтому оценка занижена и формула Марзагао не применяется.');
    }

    return {
      ...byFormula,
      byFormula,
      formulasUsed: vals.length,
      mean: point,          // историческое имя поля; теперь это медиана
      point, low, high, spread, spreadPct,
      unit,
      confidence,
      confidenceLabel: Estimator.CONFIDENCE[confidence].label,
      confidenceNote: Estimator.CONFIDENCE[confidence].note,
      reasons
    };
  }

  /** Лучший подход в упражнении по медиане 1ПМ; ненадёжные отбрасываются, если есть пригодные. */
  static bestSet(sets, pattern, opts) {
    let best = null;
    for (const s of SetRules.working(sets)) {
      const est = Estimator.estimate(s.weight, s.reps, pattern, opts);
      if (!est) continue;
      const cand = { set: s, est };
      if (!best) { best = cand; continue; }
      const bRank = Estimator.CONFIDENCE[best.est.confidence].rank;
      const cRank = Estimator.CONFIDENCE[cand.est.confidence].rank;
      // Пригодная оценка важнее более высокой, но ненадёжной.
      if (cRank === 0 && bRank > 0) continue;
      if (bRank === 0 && cRank > 0) { best = cand; continue; }
      if (cand.est.mean > best.est.mean) best = cand;
    }
    return best;
  }
}

/* ============================================================
   VolumeAnalyzer — дробные недельные подходы по мышечным группам.

   Сознательно НЕ моделирует потолок MRV. Мета-регрессия 2024 года
   (67 исследований, n=2058) показала положительный наклон
   «объём — гипертрофия» с апостериорной вероятностью 100 % и
   убывающей отдачей — а не перевёрнутую U. Сигнализировать
   «объём слишком велик» значило бы закодировать народную мудрость,
   которую данные не подтверждают. Вместо этого мы сообщаем режим
   предельной отдачи, в котором находится нагрузка.
   ============================================================ */
class VolumeAnalyzer {

  /** Начало недели по понедельнику (ISO), в формате ГГГГ-ММ-ДД. */
  static weekStart(dateStr) {
    const d = new Date(dateStr + 'T00:00:00');
    if (isNaN(d)) return null;
    const dow = (d.getDay() + 6) % 7; // Пн = 0
    d.setDate(d.getDate() - dow);
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  static exerciseMap(exercises) {
    const m = {};
    for (const e of exercises) m[e.id] = e;
    return m;
  }

  /** @returns {Object<string, Object<string, number>>} начало недели -> мышца -> дробные подходы */
  static weeklyVolume(sessions, exercises) {
    const ex = VolumeAnalyzer.exerciseMap(exercises || []);
    const out = {};
    for (const s of (sessions || [])) {
      const wk = VolumeAnalyzer.weekStart(s.date);
      if (!wk) continue;
      out[wk] = out[wk] || {};
      for (const entry of (s.entries || [])) {
        const def = ex[entry.exerciseId];
        if (!def) continue;
        const n = SetRules.working(entry.sets).length;
        if (!n) continue;
        for (const [muscle, weight] of Object.entries(def.contributions || {})) {
          out[wk][muscle] = (out[wk][muscle] || 0) + n * weight;
        }
      }
    }
    return out;
  }

  /** Тоннаж сессии (вес × повторы) — метрика нагрузки, независимая от подсчёта подходов. */
  static sessionTonnage(session) {
    let t = 0;
    for (const entry of (session.entries || []))
      for (const s of SetRules.working(entry.sets))
        if (Number.isFinite(+s.weight) && Number.isFinite(+s.reps)) t += (+s.weight) * (+s.reps);
    return t;
  }

  /**
   * Режим предельной отдачи для недельного числа дробных подходов.
   * Границы ОПИСЫВАЮТ, где кривая «доза — ответ» крутая, а где пологая,
   * и НЕ являются предписанными потолками.
   */
  static regime(sets) {
    if (sets === 0)  return { key: 'none',        label: 'Не нагружалась',        note: 'За неделю не зафиксировано ни одного дробного подхода на эту группу.' };
    if (sets < 4)    return { key: 'minimal',     label: 'Ниже минимальной дозы', note: 'Меньше ~4 подходов в неделю. Прирост есть, но кривая круче всего сразу выше этой отметки.' };
    if (sets <= 10)  return { key: 'steep',       label: 'Зона крутого отклика',  note: 'Диапазон 5–10 подходов даёт наибольший эффект в расчёте на подход.' };
    if (sets <= 20)  return { key: 'diminishing', label: 'Убывающая отдача',      note: 'Всё ещё в плюс, но каждый следующий подход даёт меньше предыдущего.' };
    return             { key: 'flat',        label: 'Плоская отдача',        note: 'Наклон по данным по-прежнему положительный, но прибавка с подхода здесь мала относительно затрат времени и накопленного утомления.' };
  }

  /** Понедельник через n недель от данного (n может быть отрицательным). */
  static shiftWeek(wk, n) {
    const d = new Date(wk + 'T00:00:00');
    d.setDate(d.getDate() + 7 * n);
    const p = x => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  /**
   * Скользящее среднее за последние n КАЛЕНДАРНЫХ недель по мышцам плюс дельта неделя к неделе.
   * Окно отсчитывается от последней записанной недели. Недели без тренировок
   * входят в окно нулями: раньше их просто не было среди ключей, и после
   * перерыва среднее завышалось, а «прошлая неделя» сравнивалась с неделей
   * месячной давности.
   */
  static trend(weekly, nWeeks = 4) {
    const weeks = Object.keys(weekly).sort();
    const recent = [];
    if (weeks.length) {
      const lastWk = weeks[weeks.length - 1];
      const firstWk = weeks[0];
      for (let i = nWeeks - 1; i >= 0; i--) {
        const wk = VolumeAnalyzer.shiftWeek(lastWk, -i);
        if (wk >= firstWk) recent.push(wk);   // не выдумываем недели до начала дневника
      }
    }
    weekly = Object.assign({}, weekly);
    for (const wk of recent) weekly[wk] = weekly[wk] || {};
    const totals = {};
    for (const wk of recent)
      for (const [m, v] of Object.entries(weekly[wk]))
        totals[m] = (totals[m] || 0) + v;

    const out = {};
    for (const m of Object.keys(totals)) {
      const avg = totals[m] / (recent.length || 1);
      const last = recent.length ? (weekly[recent[recent.length - 1]][m] || 0) : 0;
      const prev = recent.length > 1 ? (weekly[recent[recent.length - 2]][m] || 0) : null;
      out[m] = {
        avg,
        last,
        delta: prev === null ? null : last - prev,
        regime: VolumeAnalyzer.regime(avg)
      };
    }
    return { weeks: recent, muscles: out };
  }
}

/* ============================================================
   StallDetector — детерминированный предфильтр для Тренера.
   Отмечает упражнение, чей лучший 1ПМ не растёт на горизонте окна.
   ============================================================ */
class StallDetector {
  /**
   * @param {object|string} defOrPattern определение упражнения либо (устар.) строка паттерна
   * @param {'kg'|'lb'} [unit]
   */
  static series(sessions, exerciseId, defOrPattern, unit) {
    const def = typeof defOrPattern === 'string' ? { pattern: defOrPattern } : (defOrPattern || {});
    const opts = { unit: unit || 'kg', bodyweight: !!def.bodyweight, estimable: def.estimable };
    const pts = [];
    for (const s of (sessions || [])) {
      for (const entry of (s.entries || [])) {
        if (entry.exerciseId !== exerciseId) continue;
        const best = Estimator.bestSet(entry.sets || [], def.pattern, opts);
        if (best) pts.push({
          date: s.date, mean: best.est.point, point: best.est.point,
          low: best.est.low, high: best.est.high,
          confidence: best.est.confidence, spreadPct: best.est.spreadPct, set: best.set
        });
      }
    }
    return pts.sort((a, b) => a.date.localeCompare(b.date));
  }

  /** Плато, если лучший 1ПМ в свежем окне не превысил прежний максимум сильнее шума. */
  static isStalled(points, window = 4, noisePct = 1.5) {
    if (points.length < window + 1) return { stalled: false, reason: 'Пока недостаточно точек данных.' };
    const recent = points.slice(-window);
    const prior = points.slice(0, -window);
    const priorBest = Math.max(...prior.map(p => p.mean));
    const recentBest = Math.max(...recent.map(p => p.mean));
    const gainPct = ((recentBest - priorBest) / priorBest) * 100;
    return {
      stalled: gainPct <= noisePct,
      gainPct,
      priorBest,
      recentBest,
      reason: gainPct <= noisePct
        ? `Лучший 1ПМ за последние ${window} сессий отличается от прежнего максимума на ${gainPct >= 0 ? '+' : ''}${gainPct.toFixed(1)} % — это в пределах шума измерения.`
        : `Лучший 1ПМ вырос на ${gainPct.toFixed(1)} % за последние ${window} сессий.`
    };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { MUSCLES, SEED_EXERCISES, Estimator, VolumeAnalyzer, StallDetector, UnitConverter, toKg, fromKg, KG_PER_LB };
}
