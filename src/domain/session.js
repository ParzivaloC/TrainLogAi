/* ============================================================
   Правила подхода, сессии и проверка резервной копии.

   Здесь собраны инварианты, которые нельзя размазывать по UI:
   - разминочный подход помечается флагом warmup и не участвует
     в объёме, 1ПМ, тоннаже, рекордах и диагностике;
   - упражнения с весом тела можно записать с нулевым отягощением;
   - импортированные данные очищаются от опасных id и мусора.
   ============================================================ */
/*__NODE_ONLY_START__*/
const { MUSCLES } = require('./catalog.js');
/*__NODE_ONLY_END__*/

class SetRules {
  static isWarmup(set) { return !!(set && set.warmup === true); }

  /** Только рабочие подходы: разминка остаётся в истории, но не в расчётах. */
  static working(sets) {
    return (Array.isArray(sets) ? sets : []).filter(s => s && !SetRules.isWarmup(s));
  }

  static hasWeightValue(set) {
    return set.weight !== '' && set.weight !== null && set.weight !== undefined && typeof set.weight !== 'boolean';
  }

  /** Пригоден ли подход к сохранению. Для веса тела допустим вес 0. */
  static isValid(set, def) {
    if (!set || typeof set !== 'object') return false;
    const reps = Number(set.reps);
    if (!Number.isFinite(reps) || reps <= 0) return false;
    const weight = SetRules.hasWeightValue(set) ? Number(set.weight) : (def && def.bodyweight ? 0 : NaN);
    if (!Number.isFinite(weight) || weight < 0) return false;
    if (weight === 0) return !!(def && def.bodyweight);
    return weight > 0;
  }

  /** Канонический подход для хранилища (вес уже в кг) или null, если он неполный. */
  static normalize(set, def) {
    if (!SetRules.isValid(set, def)) return null;
    const weight = SetRules.hasWeightValue(set) ? Number(set.weight) : 0;
    const out = {
      weight: +weight.toFixed(4),
      reps: +Number(set.reps)
    };
    if (set.rpe !== '' && set.rpe !== null && set.rpe !== undefined && typeof set.rpe !== 'boolean' &&
        Number.isFinite(+set.rpe) && +set.rpe > 0) out.rpe = +set.rpe;
    if (SetRules.isWarmup(set)) out.warmup = true;
    return out;
  }
}

class BackupValidator {
  static ID_RE = /^[A-Za-zА-Яа-яЁё0-9_-]{1,64}$/u;
  static ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
  static PATTERNS = new Set(['squat', 'hinge', 'leg-press', 'horizontal-push', 'vertical-push', 'horizontal-pull', 'vertical-pull', 'isolation']);

  static isIsoDate(value) {
    if (typeof value !== 'string' || !BackupValidator.ISO_RE.test(value)) return false;
    const d = new Date(value + 'T00:00:00');
    return !Number.isNaN(d.getTime());
  }

  static safeId(raw) {
    return typeof raw === 'string' && BackupValidator.ID_RE.test(raw) ? raw : null;
  }

  static newId(prefix, taken) {
    let id;
    do {
      id = prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    } while (taken && taken.has(id));
    return id;
  }

  static seedExercises() {
    return SEED_EXERCISES.map(e => ({ ...e, contributions: { ...e.contributions } }));
  }

  /** Очищает каталог: только известные поля, мышцы и безопасные id. */
  static sanitizeExercises(list) {
    if (!Array.isArray(list)) return BackupValidator.seedExercises();
    const out = [];
    const ids = new Set();
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const id = BackupValidator.safeId(raw.id);
      if (!id || ids.has(id)) continue;
      const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '';
      if (!name) continue;
      const contributions = {};
      if (raw.contributions && typeof raw.contributions === 'object') {
        for (const m of MUSCLES) {
          const v = raw.contributions[m.id];
          if (v === 1 || v === 0.5) contributions[m.id] = v;
        }
      }
      if (!Object.keys(contributions).length) continue;
      const ex = {
        id,
        name,
        group: typeof raw.group === 'string' && raw.group.trim() ? raw.group.trim().slice(0, 40) : 'Прочее',
        pattern: BackupValidator.PATTERNS.has(raw.pattern) ? raw.pattern : 'isolation',
        contributions
      };
      if (raw.custom === true) ex.custom = true;
      if (raw.bodyweight === true) ex.bodyweight = true;
      if (raw.estimable === false) ex.estimable = false;
      out.push(ex);
      ids.add(id);
    }
    return out.length ? out : BackupValidator.seedExercises();
  }

  /** Подходы одной записи: без опасных полей, только канонические значения. */
  static sanitizeEntries(entries, exercises) {
    const exMap = new Map((exercises || []).map(e => [e.id, e]));
    const out = [];
    for (const en of (Array.isArray(entries) ? entries : [])) {
      if (!en || typeof en !== 'object') continue;
      const exerciseId = BackupValidator.safeId(en.exerciseId);
      if (!exerciseId) continue;
      const def = exMap.get(exerciseId) || null;
      if (!def) continue;   // запись об упражнении, которого нет в каталоге, бесполезна
      const sets = (Array.isArray(en.sets) ? en.sets : [])
        .map(st => SetRules.normalize(st, def))
        .filter(Boolean);
      if (sets.length) out.push({ exerciseId, sets });
    }
    return out;
  }

  static sanitizeSessions(list, exercises) {
    if (!Array.isArray(list)) return [];
    const ids = new Set();
    const out = [];
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      if (!BackupValidator.isIsoDate(raw.date)) continue;
      let id = BackupValidator.safeId(raw.id);
      if (!id || ids.has(id)) id = BackupValidator.newId('s', ids);
      ids.add(id);
      out.push({ id, date: raw.date, entries: BackupValidator.sanitizeEntries(raw.entries, exercises) });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }

  static sanitizeTemplates(list, exercises) {
    if (!Array.isArray(list)) return [];
    const ids = new Set();
    const out = [];
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const entries = BackupValidator.sanitizeEntries(raw.entries, exercises);
      if (!entries.length) continue;
      let id = BackupValidator.safeId(raw.id);
      if (!id || ids.has(id)) id = BackupValidator.newId('t', ids);
      ids.add(id);
      const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 60) : 'Шаблон';
      out.push({ id, name, entries, updatedAt: Number.isFinite(+raw.updatedAt) ? +raw.updatedAt : Date.now() });
    }
    return out;
  }

  /** Приводит импортированное состояние к безопасному виду. */
  static sanitizeState(state) {
    const exercises = BackupValidator.sanitizeExercises(state.exercises);
    return {
      ...state,
      exercises,
      sessions: BackupValidator.sanitizeSessions(state.sessions, exercises),
      templates: BackupValidator.sanitizeTemplates(state.templates, exercises)
    };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { SetRules, BackupValidator };
}
