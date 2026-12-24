/* ============================================================
   Личные рекорды по рабочим подходам.

   Разминка в рекорды не попадает. Для упражнений с весом тела
   при нулевом отягощении 1ПМ не считается (формулы требуют вес),
   но рекорд по повторам всё равно фиксируется.
   ============================================================ */
/*__NODE_ONLY_START__*/
const { SetRules } = require('./session.js');
const { Estimator } = require('./core.js');
/*__NODE_ONLY_END__*/

class PersonalRecords {
  static _betterWeight(candidate, current) {
    return !current || candidate.weight > current.weight ||
      (candidate.weight === current.weight && candidate.reps > current.reps);
  }

  static _betterReps(candidate, current) {
    return !current || candidate.reps > current.reps ||
      (candidate.reps === current.reps && candidate.weight > current.weight);
  }

  /** @returns {null|object} рекорды упражнения в килограммах (канонические единицы). */
  static bestForExercise(sessions, exerciseId, def, unit = 'kg') {
    if (!def) return null;
    const opts = { unit, bodyweight: !!def.bodyweight, estimable: def.estimable };
    let e1rm = null, weight = null, reps = null, lastDate = null, setsCount = 0;
    for (const session of (sessions || [])) {
      for (const entry of (session.entries || [])) {
        if (entry.exerciseId !== exerciseId) continue;
        for (const set of SetRules.working(entry.sets)) {
          const w = Number(set.weight), r = Number(set.reps);
          if (!Number.isFinite(w) || w < 0 || !Number.isFinite(r) || r <= 0) continue;
          setsCount++;
          if (!lastDate || session.date > lastDate) lastDate = session.date;
          const cand = { weight: w, reps: r, date: session.date };
          if (PersonalRecords._betterWeight(cand, weight)) weight = cand;
          if (PersonalRecords._betterReps(cand, reps)) reps = cand;
          if (w > 0) {
            const est = Estimator.estimate(w, r, def.pattern, opts);
            if (est) {
              const candE = { value: est.point, weight: w, reps: r, date: session.date, confidence: est.confidence };
              if (!e1rm || candE.value > e1rm.value) e1rm = candE;
            }
          }
        }
      }
    }
    if (!setsCount) return null;
    return {
      exerciseId, name: def.name, e1rm, weight, reps,
      lastDate, setsCount
    };
  }

  /** Все упражнения, по которым есть хотя бы один рабочий подход. */
  static all(sessions, exercises, unit = 'kg') {
    const out = [];
    for (const def of (exercises || [])) {
      const r = PersonalRecords.bestForExercise(sessions, def.id, def, unit);
      if (r) out.push(r);
    }
    out.sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || '') || a.name.localeCompare(b.name));
    return out;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { PersonalRecords };
}
