/* ============================================================
   Хранилище — единственный владелец персистентности.
   Класс WorkoutStore не знает про DOM: адаптер хранилища
   передаётся снаружи, поэтому его можно тестировать отдельно.
   ============================================================ */
/*__NODE_ONLY_START__*/
const { SEED_EXERCISES } = require('../domain/catalog.js');
const { BackupValidator } = require('../domain/session.js');
/*__NODE_ONLY_END__*/

/** Адаптер localStorage с ленивым доступом: конструктор не трогает браузер. */
class BrowserStorage {
  constructor(key) { this.key = key; }
  read() {
    try { return localStorage.getItem(this.key); } catch (e) { return null; }
  }
  write(value) { localStorage.setItem(this.key, value); }
}

class WorkoutStore {
  static KEY = 'trainlog.state';
  static SCHEMA = 6;

  constructor(storage) {
    this.storage = storage || new BrowserStorage(WorkoutStore.KEY);
    this.state = null;
    this.listeners = [];
    this.warnedAboutStorage = false;
  }

  defaults() {
    return {
      schemaVersion: WorkoutStore.SCHEMA,
      unit: 'kg',
      sessions: [],
      exercises: SEED_EXERCISES.map(e => ({ ...e })),
      templates: [],
      profile: { experience: 'intermediate', bodyweight: null, goal: 'both' },
      // Ключ живёт только в этом браузере и НЕ попадает в резервную копию.
      apiKey: '',
      aiModel: 'claude-haiku-4-5-20251001',
      chat: [],
      aiCache: {},
      ui: { tab: 'log', progressExercise: 'bench' }
    };
  }

  /** Настоящее число: null, '' и пробелы не считаются (+null и +'' дают 0). */
  isNum(v) { return v !== null && v !== '' && typeof v !== 'boolean' && Number.isFinite(+v); }

  migrate(raw) {
    if (!raw || typeof raw !== 'object') return this.defaults();
    const s = { ...raw };
    if (!s.schemaVersion) s.schemaVersion = 1;

    // v1 -> v2: каталог упражнений переехал на русский и расширился.
    // Сохранённый каталог перекрывал новый (спред отдаёт приоритет
    // сохранённому), поэтому старые английские названия жили вечно.
    // Переклеиваем поставочные упражнения по id, пользовательские — оставляем.
    // Сессии ссылаются на id, а id не менялись, так что история цела.
    if (s.schemaVersion === 1) {
      const seedIds = new Set(SEED_EXERCISES.map(e => e.id));
      const custom = (Array.isArray(s.exercises) ? s.exercises : []).filter(e => e && !seedIds.has(e.id));
      s.exercises = [...SEED_EXERCISES.map(e => ({ ...e })), ...custom];
      s.schemaVersion = 2;
    }

    // v2 -> v3: профиль, история чата и кэш ответов ИИ.
    if (s.schemaVersion === 2) {
      const d0 = this.defaults();
      s.profile = { ...d0.profile, ...(s.profile || {}) };
      s.chat = Array.isArray(s.chat) ? s.chat : [];
      s.aiCache = s.aiCache && typeof s.aiCache === 'object' ? s.aiCache : {};
      s.schemaVersion = 3;
    }

    // v3 -> v4: автономный режим на телефоне со своим ключом.
    if (s.schemaVersion === 3) {
      const d0 = this.defaults();
      if (typeof s.apiKey !== 'string') s.apiKey = '';
      if (!s.aiModel) s.aiModel = d0.aiModel;
      s.schemaVersion = 4;
    }

    // v4 -> v5: вес хранится КАНОНИЧЕСКИ В КИЛОГРАММАХ.
    // Раньше он лежал в тех единицах, что были выбраны, а переключение
    // единиц лишь меняло подпись — 100 кг превращались в «100 фунтов»,
    // и вся история силы уезжала в 2.2 раза. Теперь единицы влияют
    // только на отображение, а данные конвертируются один раз здесь.
    if (s.schemaVersion === 4) {
      if (s.unit === 'lb') {
        const K = 0.45359237;
        for (const sess of (s.sessions || []))
          for (const en of (sess.entries || []))
            for (const st of (en.sets || []))
              if (this.isNum(st.weight)) st.weight = +(+st.weight * K).toFixed(4);
        // +null === 0, поэтому пустой вес тела без этой проверки превращался в 0.
        if (s.profile && this.isNum(s.profile.bodyweight))
          s.profile.bodyweight = +(+s.profile.bodyweight * K).toFixed(2);
      }
      s.aiCache = {};          // прежние ответы считались по испорченным числам
      s.schemaVersion = 5;
    }

    // v5 -> v6: разминочные подходы и шаблоны тренировок.
    // Старые сессии не имели флага warmup — они и остаются рабочими.
    // Флаг оставляем только явным true, чтобы в хранилище не было мусора.
    if (s.schemaVersion === 5) {
      for (const sess of (s.sessions || []))
        for (const en of ((sess && sess.entries) || []))
          for (const st of ((en && en.sets) || [])) {
            if (!st || typeof st !== 'object') continue;
            if (st.warmup === true) st.warmup = true;
            else delete st.warmup;
          }
      if (!Array.isArray(s.templates)) s.templates = [];
      s.schemaVersion = 6;
    }

    const d = this.defaults();
    return { ...d, ...s, ui: { ...d.ui, ...(s.ui || {}) } };
  }

  init() {
    let raw = this.storage.read();
    try { this.state = this.migrate(raw ? JSON.parse(raw) : null); }
    catch (e) { this.state = this.defaults(); }
    return this.state;
  }

  save() {
    try {
      this.storage.write(JSON.stringify(this.state));
      this.warnedAboutStorage = false;
    } catch (e) {
      // Молчаливый провал записи означал бы потерю тренировки без следа.
      // Предупреждаем один раз подряд, чтобы не заваливать окнами.
      console.warn('не удалось сохранить', e);
      if (!this.warnedAboutStorage) {
        this.warnedAboutStorage = true;
        const quota = e && (e.name === 'QuotaExceededError' || /quota/i.test(e.name || e.message || ''));
        alert(quota
          ? 'Не удалось сохранить: в хранилище браузера закончилось место. Сделай резервную копию на вкладке «Данные» и удали часть старых сессий, иначе новые записи не сохранятся.'
          : 'Не удалось сохранить данные в хранилище браузера. Возможно, включён приватный режим или запрещено хранение сайта. Сделай резервную копию на вкладке «Данные».');
      }
    }
    this.listeners.forEach(fn => fn(this.state));
  }

  get() { return this.state; }

  subscribe(fn) { this.listeners.push(fn); }

  exercise(id) { return this.state.exercises.find(e => e.id === id) || null; }

  /** Сохраняет сессию, пропустив подходы через канонизацию и проверку. */
  addSession(session) {
    const entries = BackupValidator.sanitizeEntries(session && session.entries, this.state.exercises);
    if (!entries.length) return null;
    const clean = {
      id: 's' + Date.now() + Math.random().toString(36).slice(2, 6),
      date: BackupValidator.isIsoDate(session.date) ? session.date : new Date().toISOString().slice(0, 10),
      entries
    };
    this.state.sessions.push(clean);
    this.state.sessions.sort((a, b) => a.date.localeCompare(b.date));
    this.save();
    return clean;
  }

  removeSession(id) {
    this.state.sessions = this.state.sessions.filter(s => s.id !== id);
    this.save();
  }

  getSession(id) { return this.state.sessions.find(s => s.id === id) || null; }

  updateSession(id, patch) {
    const i = this.state.sessions.findIndex(s => s.id === id);
    if (i < 0) return false;
    const next = { ...this.state.sessions[i], ...patch, id };
    if (patch && patch.entries !== undefined)
      next.entries = BackupValidator.sanitizeEntries(patch.entries, this.state.exercises);
    if (patch && patch.date !== undefined && !BackupValidator.isIsoDate(patch.date))
      next.date = this.state.sessions[i].date;
    this.state.sessions[i] = next;
    this.state.sessions.sort((a, b) => a.date.localeCompare(b.date));
    this.save();
    return true;
  }

  /* ---------- шаблоны тренировок ---------- */

  addTemplate(name, entries) {
    const clean = BackupValidator.sanitizeEntries(entries, this.state.exercises);
    if (!clean.length) return null;
    const tpl = {
      id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: String(name == null ? '' : name).trim().slice(0, 60) || 'Шаблон',
      entries: clean,
      updatedAt: Date.now()
    };
    this.state.templates.push(tpl);
    this.save();
    return tpl;
  }

  removeTemplate(id) {
    this.state.templates = this.state.templates.filter(t => t.id !== id);
    this.save();
  }

  getTemplate(id) { return (this.state.templates || []).find(t => t.id === id) || null; }

  /** Последняя сессия по дате (для «повторить прошлую»). */
  lastSession() {
    const list = this.state.sessions;
    return list.length ? list[list.length - 1] : null;
  }

  addExercise(def) {
    const base = 'custom-' + (def.name || 'lift').toLowerCase()
      .replace(/[^a-zа-яё0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 24);
    let id = base || 'custom', n = 2;
    while (this.state.exercises.some(e => e.id === id)) id = base + '-' + n++;
    const ex = { ...def, id, custom: true };
    this.state.exercises.push(ex);
    this.save();
    return ex;
  }

  removeExercise(id) {
    const used = this.state.sessions.some(s => (s.entries || []).some(e => e.exerciseId === id));
    if (used) return { ok: false, reason: 'используется в записанных сессиях' };
    this.state.exercises = this.state.exercises.filter(e => e.id !== id);
    // В шаблонах упражнение не блокирует удаление — просто убираем его оттуда.
    for (const tpl of (this.state.templates || [])) {
      tpl.entries = (tpl.entries || []).filter(en => en.exerciseId !== id);
    }
    this.state.templates = (this.state.templates || []).filter(t => (t.entries || []).length);
    this.save();
    return { ok: true };
  }

  setUi(patch) { Object.assign(this.state.ui, patch); this.save(); }
  setUnit(u) { this.state.unit = u; this.save(); }
  setProfile(patch) { Object.assign(this.state.profile, patch); this.save(); }
  setApiKey(k) { this.state.apiKey = String(k || '').trim(); this.save(); }
  setAiModel(m) { this.state.aiModel = m; this.save(); }

  /** Копия для экспорта БЕЗ ключа: файл может уехать в облако или мессенджер. */
  exportable() { const { apiKey, ...rest } = this.state; return rest; }

  pushChat(msg) {
    this.state.chat.push(msg);
    if (this.state.chat.length > 40) this.state.chat = this.state.chat.slice(-40);
    this.save();
  }
  clearChat() { this.state.chat = []; this.save(); }

  cacheGet(key) { const e = this.state.aiCache[key]; return e ? e.answer : null; }
  cacheSet(key, answer) {
    this.state.aiCache[key] = { answer, ts: Date.now() };
    const keys = Object.keys(this.state.aiCache);
    if (keys.length > 24) {
      keys.sort((a, b) => this.state.aiCache[a].ts - this.state.aiCache[b].ts)
           .slice(0, keys.length - 24).forEach(k => delete this.state.aiCache[k]);
    }
    this.save();
  }

  // Ключ и модель в резервную копию не попадают, поэтому при загрузке файла
  // и при сбросе их нужно сохранить — иначе импорт молча «разлогинивал» ИИ.
  replaceAll(next) {
    if (!next || typeof next !== 'object' || !Array.isArray(next.sessions))
      throw new Error('bad backup');
    const keep = { apiKey: this.state.apiKey, aiModel: this.state.aiModel };
    const src = { ...next };
    delete src.apiKey;   // чужой ключ из файла не принимаем
    // Миграция поднимает старую схему, затем валидатор убирает опасные id,
    // чужие поля и подходы, которые не переживут перезагрузку.
    this.state = BackupValidator.sanitizeState(this.migrate(src));
    this.state.apiKey = keep.apiKey || '';
    this.state.aiModel = keep.aiModel || this.state.aiModel;
    this.save();
  }

  reset() {
    const keep = { apiKey: this.state.apiKey, aiModel: this.state.aiModel };
    this.state = this.defaults();
    this.state.apiKey = keep.apiKey || '';
    this.state.aiModel = keep.aiModel || this.state.aiModel;
    this.save();
  }
}

/** Единственный экземпляр на приложение: глобальные имя Store сохранено для UI и тестов. */
const Store = new WorkoutStore();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { WorkoutStore, BrowserStorage, Store };
}
