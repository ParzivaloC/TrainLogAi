/* ============================================================
   Интерфейс приложения: черновик сессии, графики, ИИ-слой,
   вкладки и обработчики событий. Хранилище и домен вынесены
   в отдельные слои; здесь только представление и связывание.
   ============================================================ */
/* ---------- мелкие помощники ---------- */
const $  = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));
const fmt = (n, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : '—');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

const UNIT_LABEL = { kg: 'кг', lb: 'фн' };
const u = () => UNIT_LABEL[Store.get().unit] || Store.get().unit;

/* ============================================================
   Единицы. Всё, что лежит в хранилище, измеряется В КИЛОГРАММАХ.
   Пользователь может видеть фунты, но данные от этого не меняются:
   конвертация происходит строго на двух границах — ввод и вывод.
   ============================================================ */
/** Килограммы из хранилища -> число для показа в текущих единицах. */
const toDisplay = kg => (Store.get().unit === 'lb' ? kg / KG_PER_LB : kg);
/** Введённое пользователем число -> килограммы для хранилища. */
const fromDisplay = v => (Store.get().unit === 'lb' ? v * KG_PER_LB : v);
/** Готовая строка «вес + единицы» для интерфейса. */
const showW = (kg, d = 1) => fmt(toDisplay(kg), d) + ' ' + u();

/* Даты хранятся в ISO (по нему идёт сортировка), а показываются по-русски. */
const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTHS_FULL = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
/** 2026-07-30 -> 30.07.2026 */
const fmtDate = iso => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : (iso || '—');
};
/** 2026-07-30 -> «30 июл» — компактно для оси графика */
const fmtDateShort = iso => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? `${+m[3]} ${MONTHS_SHORT[+m[2] - 1]}` : (iso || '—');
};

const CONF_CLASS = { measured: 'c-measured', good: 'c-good', low: 'c-low', unreliable: 'c-unreliable' };
const SEV_CLASS  = { high: 'sev-high', warn: 'sev-warn', info: 'sev-info' };
const SEV_LABEL  = { high: 'Важно', warn: 'Замечание', info: 'К сведению' };

/** Опции оценки для упражнения: единицы, вес тела, измеримость. */
const estOpts = def => ({ unit: Store.get().unit, bodyweight: !!(def && def.bodyweight), estimable: def ? def.estimable : undefined });

function confBadge(est) {
  const tip = [est.confidenceNote, ...est.reasons].join(' ');
  return `<span class="badge ${CONF_CLASS[est.confidence]}" title="${esc(tip)}">${esc(est.confidenceLabel)}</span>`;
}

/* ============================================================
   Черновик текущей записываемой сессии.
   ============================================================ */
let draft = { date: today(), entries: [], editingId: null, from: null };

/* Фильтр истории: выбранный в календаре день и строка поиска по упражнению. */
let selectedDate = null;
let historySearch = '';
let calYear = new Date().getFullYear();
let calMonth = new Date().getMonth();

/** Записи из хранилища (кг) → черновик (отображаемые единицы). */
const toDraftEntries = entries => (entries || []).map(en => ({
  exerciseId: en.exerciseId,
  sets: (en.sets || []).map(st => ({
    weight: +toDisplay(st.weight).toFixed(2),
    reps: st.reps,
    rpe: st.rpe ?? '',
    warmup: st.warmup === true
  }))
})).filter(en => Store.exercise(en.exerciseId) && en.sets.length);

/** Черновик → канонические записи в килограммах для сохранения или шаблона. */
function normalizeDraftEntries() {
  return draft.entries
    .map(en => {
      const def = Store.exercise(en.exerciseId);
      const sets = en.sets
        .map(s => SetRules.normalize({
          weight: (s.weight === '' || s.weight == null) ? '' : +fromDisplay(+s.weight).toFixed(4),
          reps: s.reps,
          rpe: s.rpe,
          warmup: s.warmup === true
        }, def))
        .filter(Boolean);
      return { exerciseId: en.exerciseId, sets };
    })
    .filter(en => en.sets.length);
}

/** Заполняет черновик упражнениями из прошлой сессии или шаблона. */
function fillDraftFrom(entries, label) {
  const converted = toDraftEntries(entries);
  if (!converted.length) { alert('В записи нет доступных упражнений.'); return false; }
  if (draft.entries.length && !confirm('Заменить текущие упражнения в черновике?')) return false;
  draft.entries = converted;
  draft.from = label || null;
  renderDraft();
  renderDraftMode();
  return true;
}

function setCalendarFromIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return;
  calYear = +m[1];
  calMonth = +m[2] - 1;
}

function shiftCalendar(delta) {
  const d = new Date(calYear, calMonth + delta, 1);
  calYear = d.getFullYear();
  calMonth = d.getMonth();
  selectedDate = null;
  renderHistory();
}

function renderDraft() {
  const host = $('#draft-entries');
  if (!draft.entries.length) {
    host.innerHTML = `<p class="empty">Пока пусто. Выбери упражнение выше, чтобы начать сессию.</p>`;
    return;
  }
  host.innerHTML = draft.entries.map((entry, ei) => {
    const def = Store.exercise(entry.exerciseId) || { name: 'Удалённое упражнение', pattern: 'isolation', estimable: false };
    const rows = entry.sets.map((s, si) => {
      // В черновике вес хранится в отображаемых единицах и переводится
      // в килограммы только при сохранении сессии.
      const est = SetRules.isWarmup(s) ? null : Estimator.estimate(s.weight, s.reps, def.pattern, estOpts(def));
      const bwTitle = def.bodyweight ? 'Вес тела: укажи внешнее отягощение, 0 или оставь пусто' : '';
      return `<tr class="${s.warmup ? 'warmup-row' : ''}">
        <td class="dim">${si + 1}</td>
        <td><input type="number" inputmode="decimal" step="0.5" min="0" value="${s.weight ?? ''}" data-e="${ei}" data-s="${si}" data-f="weight" placeholder="0"${bwTitle ? ` title="${esc(bwTitle)}"` : ''}></td>
        <td><input type="number" inputmode="numeric" step="1" min="1" value="${s.reps ?? ''}" data-e="${ei}" data-s="${si}" data-f="reps" placeholder="0"></td>
        <td><input type="number" inputmode="decimal" step="0.5" min="5" max="10" value="${s.rpe ?? ''}" data-e="${ei}" data-s="${si}" data-f="rpe" placeholder="—" title="Воспринимаемое усилие, шкала 5–10"></td>
        <td class="dim">${est ? fmt(est.mean) + ' ' + u() : '—'}</td>
        <td><label class="warm-cell" title="Разминочный подход: сохранится в истории, но не войдёт в объём, 1ПМ, тоннаж и рекорды"><input type="checkbox" data-e="${ei}" data-s="${si}" data-f="warmup"${s.warmup ? ' checked' : ''}><span>разм.</span></label></td>
        <td><button class="icon" data-act="del-set" data-e="${ei}" data-s="${si}" title="Удалить подход">&times;</button></td>
      </tr>
      <tr class="hint-row"><td></td><td colspan="6"><div class="hint" id="hint-${ei}-${si}"></div></td></tr>`;
    }).join('');
    return `<div class="entry">
      <div class="entry-head">
        <strong>${esc(def.name)}</strong>${def.bodyweight ? ' <span class="dim small">— вес тела: внешнее отягощение, 0 или пусто</span>' : ''}
        <button class="icon" data-act="del-entry" data-e="${ei}" title="Убрать упражнение">&times;</button>
      </div>
      <table class="sets">
        <thead><tr><th>№</th><th>Вес (${u()})</th><th>Повторы</th><th title="Воспринимаемое усилие, шкала 5–10">Усилие</th><th>1ПМ</th><th title="Разминочный подход: не входит в объём, 1ПМ, тоннаж и рекорды">Разм.</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <button class="ghost" data-act="add-set" data-e="${ei}">+ Добавить подход</button>
    </div>`;
  }).join('');
}

/** Показывает, что черновик — это правка существующей сессии, а не новая. */
function renderDraftMode() {
  const badge = $('#draft-mode');
  if (!badge) return;
  const origin = draft.from ? ` <span class="badge">${esc(draft.from)}</span>` : '';
  if (draft.editingId) {
    badge.innerHTML = `<span class="badge sev-warn">Правка записи</span>${origin}
      <button class="ghost" id="cancel-edit">Отменить правку</button>`;
    $('#cancel-edit').addEventListener('click', () => {
      draft = { date: today(), entries: [], editingId: null, from: null };
      renderDraft(); renderDraftMode();
    });
    $('#save-session').textContent = 'Сохранить изменения';
  } else {
    badge.innerHTML = origin.trim();
    $('#save-session').textContent = 'Сохранить сессию';
  }
}

/** Загружает сессию в черновик. Оригинал остаётся на месте до сохранения. */
function editSession(id) {
  const sess = Store.getSession(id);
  if (!sess) return;
  draft = {
    date: sess.date,
    editingId: id,
    from: null,
    entries: (sess.entries || []).map(en => ({
      exerciseId: en.exerciseId,
      // В черновике вес живёт в отображаемых единицах.
      sets: (en.sets || []).map(st => ({
        weight: +toDisplay(st.weight).toFixed(2),
        reps: st.reps,
        rpe: st.rpe ?? '',
        warmup: st.warmup === true
      }))
    }))
  };
  $('#draft-date').value = draft.date;
  renderDraft(); renderDraftMode();
  switchTab('log');
  window.scrollTo(0, 0);
}

function renderSessionList() {
  const host = $('#session-list');
  if (!host) return;
  const q = historySearch.trim().toLowerCase();
  let s = Store.get().sessions.slice().reverse();
  if (selectedDate) s = s.filter(x => x.date === selectedDate);
  if (q) s = s.filter(x => (x.entries || []).some(e => {
    const def = Store.exercise(e.exerciseId);
    return def && def.name.toLowerCase().includes(q);
  }));
  const label = $('#history-filter-label');
  if (label) {
    const bits = [];
    if (selectedDate) bits.push(`день ${fmtDate(selectedDate)}`);
    if (q) bits.push(`поиск «${historySearch.trim()}»`);
    label.textContent = bits.length ? ` — ${bits.join(', ')}` : '';
  }
  if (!s.length) {
    host.innerHTML = `<p class="empty">${(selectedDate || q)
      ? 'Ничего не найдено — измени фильтр или нажми «Все сессии».'
      : 'Сессий пока нет.'}</p>`;
    return;
  }
  host.innerHTML = s.map(sess => {
    const lifts = (sess.entries || []).map(e => {
      const def = Store.exercise(e.exerciseId);
      if (!def) return null;
      const working = SetRules.working(e.sets).length;
      const warm = (e.sets || []).length - working;
      if (!working) return `${esc(def.name)} — только разминка`;
      return `${esc(def.name)} ×${working}${warm ? ` (+${warm} разм.)` : ''}`;
    }).filter(Boolean).join(' · ');
    return `<div class="row">
      <div><strong>${esc(fmtDate(sess.date))}</strong><div class="dim small">${lifts || 'пусто'}</div></div>
      <div class="right"><span class="dim small">${showW(VolumeAnalyzer.sessionTonnage(sess), 0)} всего</span>
      <button class="ghost" data-act="edit-session" data-id="${esc(sess.id)}" title="Изменить сессию">Правка</button>
      <button class="icon" data-act="del-session" data-id="${esc(sess.id)}" title="Удалить сессию">&times;</button></div>
    </div>`;
  }).join('');
}

/** Личные рекорды по рабочим подходам: разминка в них не участвует. */
function renderRecords() {
  const host = $('#records-list');
  if (!host) return;
  const st = Store.get();
  const recs = PersonalRecords.all(st.sessions, st.exercises, 'kg');
  if (!recs.length) {
    host.innerHTML = `<p class="empty">Пока нет рабочих подходов — рекорды появятся после первой сохранённой сессии.</p>`;
    return;
  }
  host.innerHTML = `<table class="data records"><thead><tr>
    <th>Упражнение</th><th>Лучший 1ПМ</th><th>Тяжелейший подход</th><th>Больше повторов</th>
  </tr></thead><tbody>${recs.map(r => {
    const w = r.weight
      ? (r.weight.weight > 0 ? `${showW(r.weight.weight, 1)} × ${r.weight.reps}` : `без отягощения × ${r.weight.reps}`)
      : '—';
    const reps = r.reps
      ? `${r.reps.reps} повт.${r.reps.weight > 0 ? ' с ' + showW(r.reps.weight, 1) : ''}`
      : '—';
    return `<tr>
      <td><strong>${esc(r.name)}</strong></td>
      <td>${r.e1rm ? showW(r.e1rm.value, 1) : '<span class="dim">—</span>'}</td>
      <td>${w}</td>
      <td>${reps}</td>
    </tr>`;
  }).join('')}</tbody></table>`;
}

/* ============================================================
   Календарь и история: месяц с отметками тренировок, фильтр по
   дню и поиск по названию упражнения. Сами данные не меняются.
   ============================================================ */
function renderCalendar() {
  const host = $('#calendar');
  if (!host) return;
  const title = $('#cal-title');
  if (title) title.textContent = `${MONTHS_FULL[calMonth]} ${calYear}`;
  const counts = {};
  for (const s of Store.get().sessions) counts[s.date] = (counts[s.date] || 0) + 1;
  const firstDow = (new Date(calYear, calMonth, 1).getDay() + 6) % 7;
  const totalDays = new Date(calYear, calMonth + 1, 0).getDate();
  const t = today();
  let monthCount = 0;
  const cells = [];
  for (let i = 0; i < firstDow; i++) cells.push('<div class="cal-cell cal-blank"></div>');
  for (let d = 1; d <= totalDays; d++) {
    const iso = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const n = counts[iso] || 0;
    if (n) monthCount += n;
    const cls = ['cal-cell', 'cal-day'];
    if (n) cls.push('has-session');
    if (iso === t) cls.push('today');
    if (iso === selectedDate) cls.push('selected');
    cells.push(`<button type="button" class="${cls.join(' ')}" data-date="${iso}"${n ? ` title="Записей за день: ${n}"` : ''}>${d}</button>`);
  }
  host.innerHTML = `<div class="cal-weekdays">${['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(w => `<span>${w}</span>`).join('')}</div>` +
    `<div class="cal-grid">${cells.join('')}</div>`;
  const summary = $('#cal-summary');
  if (summary) summary.textContent = monthCount ? `Записей за месяц: ${monthCount}` : '';
}

/** Единая перерисовка истории: календарь и отфильтрованный список. */
function renderHistory() {
  renderCalendar();
  renderSessionList();
}

/* ============================================================
   Шаблоны тренировок: сохраняем текущий черновик и применяем
   его обратно в черновик одним нажатием.
   ============================================================ */
function renderTemplateList() {
  const host = $('#template-list');
  if (!host) return;
  const tpls = Store.get().templates || [];
  if (!tpls.length) {
    host.innerHTML = `<p class="empty">Шаблонов пока нет. Собери черновик и нажми «Сохранить черновик как шаблон».</p>`;
    return;
  }
  host.innerHTML = tpls.map(t => {
    const parts = (t.entries || []).map(en => {
      const def = Store.exercise(en.exerciseId);
      if (!def) return null;
      const total = (en.sets || []).length;
      const work = SetRules.working(en.sets).length;
      if (!work) return `${esc(def.name)} — только разминка`;
      return `${esc(def.name)} ×${work}${total > work ? ` (+${total - work} разм.)` : ''}`;
    }).filter(Boolean).join(' · ') || 'пусто';
    return `<div class="row">
      <div><strong>${esc(t.name)}</strong><div class="dim small">${parts}</div></div>
      <div class="right">
        <button class="ghost" data-act="use-template" data-id="${esc(t.id)}">Применить</button>
        <button class="icon" data-act="del-template" data-id="${esc(t.id)}" title="Удалить шаблон">&times;</button>
      </div>
    </div>`;
  }).join('');
}

/* ============================================================
   Таймер отдыха между подходами. Обратный отсчёт считается по
   Date.now(), а не по числу тиков, поэтому не уплывает при
   задержках таймера. Сам таймер — простой визуальный, для MVP.
   ============================================================ */
const RestTimer = (() => {
  let handle = null;
  let endsAt = 0;
  let total = 0;
  let reason = '';
  const IDLE_TEXT = 'Таймер отдыха: выбери время или сохрани сессию — запустится само.';

  function paint() {
    const box = $('#rest-timer'), display = $('#rest-timer-display');
    const info = $('#rest-timer-info'), stopBtn = $('#rest-stop');
    if (!box || !display) return;
    const leftMs = Math.max(0, endsAt - Date.now());
    const open = total > 0 && leftMs > 0;
    if (total > 0) display.textContent = RestSchedule.format(Math.ceil(leftMs / 1000));
    box.classList.toggle('running', open);
    box.classList.toggle('done', total > 0 && !open);
    if (stopBtn) stopBtn.disabled = !open;
    if (open && info)
      info.textContent = reason
        ? `${reason} — ${RestSchedule.format(Math.ceil(leftMs / 1000))}`
        : `Отдых ${RestSchedule.format(Math.ceil(leftMs / 1000))}`;
  }

  function finish() {
    if (handle) { clearInterval(handle); handle = null; }
    const info = $('#rest-timer-info');
    if (info) info.textContent = reason ? `${reason}: отдых окончен.` : 'Отдых окончен — можно к следующему подходу.';
    paint();
    try { if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {}
  }

  function tick() {
    if (total > 0 && Date.now() >= endsAt) { finish(); return; }
    paint();
  }

  function start(seconds, why) {
    const secs = Math.max(1, Math.round(Number(seconds) || 0));
    if (handle) { clearInterval(handle); handle = null; }
    total = secs;
    endsAt = Date.now() + secs * 1000;
    reason = why || '';
    paint();
    handle = setInterval(tick, 250);
  }

  function stop() {
    if (handle) { clearInterval(handle); handle = null; }
    total = 0; endsAt = 0; reason = '';
    const display = $('#rest-timer-display'), info = $('#rest-timer-info');
    if (display) display.textContent = '--:--';
    if (info) info.textContent = IDLE_TEXT;
    paint();
  }

  return { start, stop };
})();

/* ============================================================
   Charts — слой отображения поверх анализаторов, только чтение.
   ============================================================ */
const Charts = (() => {
  let e1rmChart = null, volChart = null;

  const ACCENT = '#2563eb', BAND = 'rgba(37,99,235,0.12)';

  function renderE1RM() {
    const st = Store.get();
    const exId = st.ui.progressExercise;
    const def = Store.exercise(exId);
    const canvas = $('#chart-e1rm');
    if (!def) return;
    const pts = StallDetector.series(st.sessions, exId, def, 'kg');

    $('#e1rm-empty').style.display = pts.length ? 'none' : 'block';
    canvas.style.display = pts.length ? 'block' : 'none';

    if (e1rmChart) { e1rmChart.destroy(); e1rmChart = null; }
    if (!pts.length) { $('#stall-verdict').innerHTML = ''; $('#progress-table').innerHTML = ''; return; }

    e1rmChart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels: pts.map(p => fmtDateShort(p.date)),
        datasets: [
          { label: 'Верхняя оценка', data: pts.map(p => toDisplay(p.high)), borderColor: 'transparent', backgroundColor: BAND, fill: '+1', pointRadius: 0 },
          { label: 'Нижняя оценка', data: pts.map(p => toDisplay(p.low)), borderColor: 'transparent', backgroundColor: BAND, fill: false, pointRadius: 0 },
          { label: '1ПМ (медиана)', data: pts.map(p => toDisplay(p.point)), borderColor: ACCENT, backgroundColor: ACCENT, tension: 0.2, pointRadius: 3, borderWidth: 2 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          y: { title: { display: true, text: `Расчётный 1ПМ (${u()})` }, grid: { color: '#f0f0f2' } },
          x: { grid: { display: false } }
        },
        plugins: {
          legend: { labels: { filter: i => i.text === '1ПМ (медиана)' } },
          tooltip: {
            callbacks: {
              afterBody: ctx => {
                const p = pts[ctx[0].dataIndex];
                return [`${showW(p.set.weight)} × ${p.set.reps}${p.set.rpe ? ', усилие ' + p.set.rpe : ''}`,
                        `Уверенность: ${Estimator.CONFIDENCE[p.confidence].label}`,
                        `Расхождение формул: ${showW(p.high - p.low)}`];
              }
            }
          }
        }
      }
    });

    const verdict = StallDetector.isStalled(pts);
    $('#stall-verdict').innerHTML = `<div class="note ${verdict.stalled ? 'warn' : ''}">
      <strong>${verdict.stalled ? 'Плато' : 'Прогресс'}</strong> — ${esc(verdict.reason)}</div>`;

    $('#progress-table').innerHTML = `<table class="data"><thead><tr>
        <th>Дата</th><th>Лучший подход</th><th>1ПМ</th><th>Диапазон</th><th>Уверенность</th></tr></thead><tbody>
      ${pts.slice().reverse().map(p => {
        const est = Estimator.estimate(p.set.weight, p.set.reps, def.pattern, { ...estOpts(def), unit: 'kg' });
        return `<tr><td>${esc(fmtDate(p.date))}</td>
          <td>${fmt(toDisplay(p.set.weight))} × ${p.set.reps}${p.set.rpe ? ` <span class="dim">@${p.set.rpe}</span>` : ''}</td>
          <td><strong>${fmt(toDisplay(p.point))}</strong></td>
          <td class="dim">${fmt(toDisplay(p.low))}–${fmt(toDisplay(p.high))}</td>
          <td>${confBadge(est)}</td></tr>`;
      }).join('')}</tbody></table>`;
  }

  const REGIME_COLOR = { none: '#d4d4d8', minimal: '#a1a1aa', steep: '#2563eb', diminishing: '#93b4f5', flat: '#c7d7fb' };

  function renderVolume() {
    const st = Store.get();
    const weekly = VolumeAnalyzer.weeklyVolume(st.sessions, st.exercises);
    const tr = VolumeAnalyzer.trend(weekly, 4);
    const canvas = $('#chart-volume');
    const has = Object.keys(tr.muscles).length > 0;

    $('#vol-empty').style.display = has ? 'none' : 'block';
    canvas.style.display = has ? 'block' : 'none';
    if (volChart) { volChart.destroy(); volChart = null; }
    if (!has) { $('#volume-table').innerHTML = ''; return; }

    const ordered = MUSCLES.filter(m => tr.muscles[m.id]);
    volChart = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: ordered.map(m => m.label),
        datasets: [{
          label: `Среднее дробных подходов в неделю (последние ${tr.weeks.length} нед.)`,
          data: ordered.map(m => tr.muscles[m.id].avg),
          backgroundColor: ordered.map(m => REGIME_COLOR[tr.muscles[m.id].regime.key])
        }]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        scales: { x: { title: { display: true, text: 'Дробных подходов в неделю' }, grid: { color: '#f0f0f2' } }, y: { grid: { display: false } } },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { afterBody: ctx => {
            const m = ordered[ctx[0].dataIndex];
            const d = tr.muscles[m.id];
            return [d.regime.label, d.regime.note];
          } } }
        }
      }
    });

    $('#volume-table').innerHTML = `<table class="data"><thead><tr>
        <th>Мышца</th><th>Среднее за 4 нед.</th><th>Прошлая неделя</th><th>Δ</th><th>Предельная отдача</th></tr></thead><tbody>
      ${ordered.map(m => {
        const d = tr.muscles[m.id];
        const delta = d.delta === null ? '—' : `${d.delta > 0 ? '+' : ''}${fmt(d.delta)}`;
        return `<tr><td>${esc(m.label)}</td><td><strong>${fmt(d.avg)}</strong></td><td>${fmt(d.last)}</td>
          <td class="dim">${delta}</td>
          <td><span class="badge r-${d.regime.key}" title="${esc(d.regime.note)}">${esc(d.regime.label)}</span></td></tr>`;
      }).join('')}</tbody></table>`;
  }

  return { renderE1RM, renderVolume };
})();

/* ============================================================
   Ai — единая точка обращения к модели.

   Три инварианта:
   1. Закономерности ищет Diagnostics, а не модель. Модель получает
      готовые находки с числами и объясняет их. Так исключается
      выдумывание паттернов в шумных данных.
   2. Каждый запрос кэшируется по хешу переданного среза. Одинаковые
      данные не оплачиваются дважды и отвечают мгновенно.
   3. Модель обязана держаться доказательной базы, которая идёт
      в том же срезе, включая её оговорки.
   ============================================================ */
const Ai = (() => {

  /** Стабильный хеш строки (djb2). Ключ кэша — вид запроса + содержимое среза. */
  function hash(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }
  const keyFor = (kind, payload) => kind + ':' + hash(JSON.stringify(payload));

  const TONE = `Отвечай ПО-РУССКИ.
Тон: прямой и техничный. Говори фактами и числами, без смягчения и без подбадривания.
Не используй восклицания и мотивационные обороты. Не хвали за старание. Если данных не хватает для вывода — скажи это прямо вместо догадки.`;

  const RULES = `Жёсткие рамки:
— Опирайся ТОЛЬКО на переданные числа и находки диагностики. Не придумывай закономерностей, которых нет в данных.
— Объём даёт убывающую отдачу, а не перевёрнутую U. Никогда не утверждай, что число подходов «слишком большое» или ведёт к откату.
— Для гипертрофии диапазон 5–30 повторов эквивалентен при равном объёме и работе близко к отказу. Не советуй «сменить диапазон ради роста».
— Плановую разгрузку по календарю не назначай: консенсус практиков ей противоречит экспериментом. Реактивное снижение по признакам утомления — можно.
— При равном объёме частота почти не влияет на гипертрофию.
— Оценки 1ПМ с уверенностью «Низкая» или «Ненадёжно» считай слабым свидетельством и говори об этом.
— Каждое утверждение привязывай к конкретному числу из данных.`;

  /** Доказательная база в компактном виде — вместе с оговорками. */
  function evidencePack() {
    return Object.entries(EVIDENCE.findings).map(([id, f]) => ({
      id, тезис: f.claim, детали: f.detail, сила_доказательства: f.strength, оговорка: f.caveat
    }));
  }

  function profilePack() {
    const st = Store.get();
    const lvl = EXPERIENCE_LEVELS[st.profile.experience];
    return {
      стаж: lvl ? lvl.label : 'не указан',
      ожидаемый_прирост_в_месяц_проц: lvl ? lvl.monthlyGainPct : null,
      типичный_шаг_прогрессии: lvl ? lvl.progressionUnit : null,
      вес_тела: st.profile.bodyweight == null ? null : +toDisplay(st.profile.bodyweight).toFixed(1),
      цель: (GOALS[st.profile.goal] || {}).label || 'не указана',
      единицы: u()
    };
  }

  /** Полный контекст: профиль, находки, объём, история выбранного упражнения. */
  function fullContext() {
    const st = Store.get();
    const diag = Diagnostics.run({
      sessions: st.sessions, exercises: st.exercises,
      profile: st.profile, unit: st.unit, now: today()
    });
    const tr = VolumeAnalyzer.trend(VolumeAnalyzer.weeklyVolume(st.sessions, st.exercises), 4);
    const exId = st.ui.progressExercise;
    const def = Store.exercise(exId);
    const pts = def ? StallDetector.series(st.sessions, exId, def, 'kg') : [];

    return {
      профиль: profilePack(),
      находки_диагностики: diag.findings.map(f => ({
        важность: f.severity, что: f.title, подробности: f.detail,
        числа: f.numbers, основание: f.evidenceId
      })),
      объём_по_мышцам: Object.fromEntries(Object.entries(tr.muscles).map(([m, d]) =>
        [m, { среднее_за_4_нед: +d.avg.toFixed(2), прошлая_неделя: +d.last.toFixed(2), режим: d.regime.label }])),
      всего_сессий: st.sessions.length,
      последние_сессии: st.sessions.slice(-10).map(s => ({
        дата: s.date, тоннаж: Math.round(toDisplay(VolumeAnalyzer.sessionTonnage(s))),
        упражнения: (s.entries || []).map(e => (Store.exercise(e.exerciseId) || {}).name).filter(Boolean)
      })),
      выбранное_упражнение: def ? {
        название: def.name,
        проверка_плато: StallDetector.isStalled(pts),
        история: pts.slice(-12).map(p => ({
          дата: p.date, оценка_1ПМ: +toDisplay(p.point).toFixed(1),
          полоса: [+toDisplay(p.low).toFixed(1), +toDisplay(p.high).toFixed(1)],
          уверенность: Estimator.CONFIDENCE[p.confidence].label,
          подход: `${fmt(toDisplay(p.set.weight))}x${p.set.reps}`, усилие: p.set.rpe ?? null
        }))
      } : null,
      доказательная_база: evidencePack()
    };
  }

  /* --------------------------------------------------------
     Провайдер модели. Одна кодовая база живёт в двух средах:
     внутри Cowork доступен askClaude, на телефоне — только
     собственный ключ пользователя. Без того и другого приложение
     остаётся полностью рабочим: вся диагностика детерминированная.
     -------------------------------------------------------- */
  const MODELS = {
    'claude-haiku-4-5-20251001': 'Haiku 4.5 — быстро и дёшево',
    'claude-sonnet-5': 'Sonnet 5 — медленнее, но глубже'
  };

  /** @returns {'cowork'|'apikey'|'none'} */
  function mode() {
    if (typeof window !== 'undefined' && window.cowork && typeof window.cowork.askClaude === 'function') return 'cowork';
    if (Store.get().apiKey) return 'apikey';
    return 'none';
  }

  const available = () => mode() !== 'none';

  class AiUnavailable extends Error {
    constructor() { super('Модель недоступна: нет ни среды Cowork, ни ключа API.'); this.code = 'no-provider'; }
  }

  const API_URL = 'https://api.anthropic.com/v1/messages';

  /** Единое сообщение об ошибке: код состояния сам по себе ничего не объясняет. */
  function apiError(status, detail) {
    if (status === 401 || status === 403) return new Error('Ключ отклонён. Проверь его в настройках.');
    if (status === 429) return new Error('Слишком много запросов подряд, подожди немного.');
    if (status === 529 || status === 503) return new Error('Сервис перегружен, попробуй через минуту.');
    if (status >= 500) return new Error('Ошибка на стороне сервиса, попробуй позже.');
    return new Error(`Не удалось выполнить запрос${detail ? ': ' + detail : ''}`);
  }

  /**
   * Прямой вызов Anthropic из браузера.
   *
   * В обычном браузере это fetch с явным заголовком согласия на вызов из
   * клиента. В приложении Capacitor страница живёт на своей схеме, и
   * предполётный запрос CORS может не пройти — там используем нативный
   * HTTP-мост, который ходит в сеть мимо WebView. Если моста нет,
   * молча падаем обратно на fetch: в вебе он работает.
   */
  async function callApi(fullPrompt) {
    const st = Store.get();
    const headers = {
      'content-type': 'application/json',
      'x-api-key': st.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    };
    const payload = {
      model: st.aiModel || 'claude-haiku-4-5-20251001',
      max_tokens: 1200,
      messages: [{ role: 'user', content: fullPrompt }]
    };

    // В Capacitor 6 плагин доступен как Capacitor.Plugins.CapacitorHttp;
    // глобального window.CapacitorHttp без сборщика нет.
    const native = typeof window !== 'undefined' &&
      (window.CapacitorHttp || (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp));
    if (native && typeof native.post === 'function') {
      const res = await native.post({ url: API_URL, headers, data: payload });
      const status = res.status || 0;
      if (status < 200 || status >= 300) {
        let body = res.data;
        if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = null; } }
        const d = body && body.error && body.error.message;
        throw apiError(status, d);
      }
      const data = typeof res.data === 'string' ? JSON.parse(res.data) : (res.data || {});
      return (data.content || []).map(c => c.text || '').join('').trim();
    }

    const res = await fetch(API_URL, { method: 'POST', headers, body: JSON.stringify(payload) });
    if (!res.ok) {
      let detail = '';
      try { const j = await res.json(); detail = (j.error && j.error.message) || ''; } catch (e) {}
      throw apiError(res.status, detail);
    }
    const data = await res.json();
    return (data.content || []).map(c => c.text || '').join('').trim();
  }

  /** Вызов модели с кэшированием. force=true обходит кэш. */
  async function ask(kind, prompt, payload, force) {
    const key = keyFor(kind, payload);
    if (!force) {
      const hit = Store.cacheGet(key);
      if (hit) return { text: hit, cached: true };
    }
    const full = `${TONE}\n\n${RULES}\n\n${prompt}`;
    const m = mode();
    let text;
    if (m === 'cowork') {
      const res = await window.cowork.askClaude(full, [payload]);
      if (typeof res === 'string') text = res;
      else if (res && typeof res.text === 'string') text = res.text;
      else if (res && Array.isArray(res.content)) text = res.content.map(c => (c && c.text) || '').join('').trim();
      else if (res && typeof res.content === 'string') text = res.content;
      else text = JSON.stringify(res);
    } else if (m === 'apikey') {
      text = await callApi(`${full}\n\nДанные в формате JSON:\n${JSON.stringify(payload)}`);
    } else {
      throw new AiUnavailable();
    }
    Store.cacheSet(key, text);
    return { text, cached: false };
  }

  return { ask, fullContext, profilePack, evidencePack, keyFor, hash, TONE, RULES,
           mode, available, MODELS, AiUnavailable };
})();

/* ============================================================
   Отрисовка находок диагностики (без участия модели).
   ============================================================ */
function renderFindings(hostSel, findings, limit) {
  const host = $(hostSel);
  if (!host) return;
  if (!findings.length) {
    host.innerHTML = `<p class="empty">Диагностика не нашла проблем на текущих данных.</p>`;
    return;
  }
  host.innerHTML = findings.slice(0, limit || 99).map(f => {
    const ev = EVIDENCE.findings[f.evidenceId];
    return `<div class="finding ${SEV_CLASS[f.severity]}">
      <div class="finding-head">
        <span class="badge ${SEV_CLASS[f.severity]}">${SEV_LABEL[f.severity]}</span>
        <strong>${esc(f.title)}</strong>
      </div>
      <div class="finding-body">${esc(f.detail)}</div>
      ${ev ? `<div class="finding-src">Основание: ${esc(ev.claim)}
        <span class="dim">(${esc(ev.strength)})</span>
        ${ev.url ? `<a href="${esc(ev.url)}" target="_blank" rel="noopener">источник</a>` : ''}
        <div class="dim" style="margin-top:3px">Оговорка: ${esc(ev.caveat)}</div></div>` : ''}
    </div>`;
  }).join('');
}

/* ============================================================
   Coach — вкладка «Тренер»: чат + разборы по кнопке.
   ============================================================ */
const Coach = (() => {
  let busy = false;

  const PROMPTS = {
    review: `Разбери последние четыре недели тренировок.
Порядок ответа:
1. Самое важное из находок диагностики — что именно тормозит прогресс и почему, с числами.
2. Что идёт нормально (тоже с числами) — коротко.
3. Не больше двух конкретных правок, каждая обоснована числом.
Не пересказывай находки дословно — объясняй их смысл и связь между ними.`,

    stall: `Разбери плато в выбранном упражнении.
1. Настоящее ли это плато или шум измерения — посмотри на уверенность оценок.
2. Что именно говорят данные о причине: недостаток стимула или накопленное утомление. Назови, какие числа за какую версию.
3. Что по этим данным определить нельзя (сон, питание, техника) — одной фразой.`,

    next: `Предложи вес и повторы на следующую сессию в выбранном упражнении.
Дай конкретное число и запасной вариант полегче.
Сверься с ожидаемым темпом прироста для указанного стажа.
Если уверенность оценки 1ПМ низкая — опирайся на фактические вес × повторы и скажи об этом.
Три-четыре предложения.`
  };

  function setBusy(v) {
    busy = v;
    $$('#tab-coach button').forEach(b => { if (!b.dataset.keep) b.disabled = v; });
  }

  async function run(kind) {
    const st = Store.get();
    const out = $('#coach-out');
    if (!st.sessions.length) { out.innerHTML = `<div class="note warn">Сессий пока нет — анализировать нечего.</div>`; return; }
    if (!Ai.available()) { out.innerHTML = aiOffNote(); return; }
    setBusy(true);
    out.innerHTML = `<div class="note">Анализирую…</div>`;
    try {
      const ctx = Ai.fullContext();
      const { text, cached } = await Ai.ask(kind, PROMPTS[kind], ctx);
      out.innerHTML = `<div class="coach-answer">${mdLite(text)}</div>
        <p class="dim small">${cached ? 'Ответ из кэша — данные не менялись. ' : ''}Построено на твоих записях и доказательной базе версии ${esc(EVIDENCE.version)}.</p>`;
    } catch (e) {
      out.innerHTML = `<div class="note warn">Не удалось обратиться к модели: ${esc((e && e.message) || e)}</div>`;
    } finally { setBusy(false); }
  }

  function renderChat() {
    const host = $('#chat-log');
    const msgs = Store.get().chat;
    if (!msgs.length) {
      host.innerHTML = `<p class="empty">Спроси что угодно по своим данным: почему стоит жим, хватает ли объёма на спину, что менять на следующей неделе.</p>`;
      return;
    }
    host.innerHTML = msgs.map(m =>
      `<div class="msg ${m.role === 'user' ? 'msg-user' : 'msg-ai'}">${mdLite(m.text)}</div>`).join('');
    host.scrollTop = host.scrollHeight;
  }

  async function send() {
    const input = $('#chat-input');
    const q = input.value.trim();
    if (!q || busy) return;
    if (!Ai.available()) { $('#chat-log').insertAdjacentHTML('beforeend', aiOffNote()); return; }
    input.value = '';
    Store.pushChat({ role: 'user', text: q });
    renderChat();
    setBusy(true);
    $('#chat-log').insertAdjacentHTML('beforeend', `<div class="msg msg-ai dim" id="chat-pending">Думаю…</div>`);
    $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
    try {
      const ctx = Ai.fullContext();
      // Последний элемент истории — сам вопрос, он уже идёт в поле «вопрос».
      const history = Store.get().chat.slice(-11, -1).map(m => ({ роль: m.role === 'user' ? 'пользователь' : 'тренер', текст: m.text }));
      const payload = { ...ctx, диалог: history, вопрос: q };
      // Диалог не кэшируем: один и тот же вопрос в разном контексте — разный ответ.
      const { text } = await Ai.ask('chat', `Ответь на вопрос пользователя в конце поля «вопрос».
Учитывай предыдущий диалог. Отвечай коротко — два-четыре предложения, если вопрос не требует большего.
Если вопрос выходит за пределы данных, скажи, чего именно не хватает.`, payload, true);
      Store.pushChat({ role: 'ai', text });
    } catch (e) {
      Store.pushChat({ role: 'ai', text: 'Не удалось обратиться к модели: ' + ((e && e.message) || e) });
    } finally {
      const p = $('#chat-pending'); if (p) p.remove();
      setBusy(false);
      renderChat();
    }
  }

  function renderDiagnostics() {
    const st = Store.get();
    if (!st.sessions.length) { renderFindings('#coach-findings', []); return; }
    const diag = Diagnostics.run({
      sessions: st.sessions, exercises: st.exercises,
      profile: st.profile, unit: st.unit, now: today()
    });
    renderFindings('#coach-findings', diag.findings);
    const counts = diag.findings.reduce((a, f) => (a[f.severity] = (a[f.severity] || 0) + 1, a), {});
    $('#diag-summary').textContent = diag.findings.length
      ? `Найдено: важных ${counts.high || 0}, замечаний ${counts.warn || 0}, к сведению ${counts.info || 0}.`
      : '';
  }

  return { run, send, renderChat, renderDiagnostics };
})();

/* ============================================================
   Автоматический анализ на вкладке «Прогресс».
   Запускается сам при изменении данных, но с дебаунсом и кэшем,
   чтобы не гонять инференс на каждое нажатие.
   ============================================================ */
const AutoAnalysis = (() => {
  let timer = null, lastKey = null, running = false;

  function payload() {
    const st = Store.get();
    const exId = st.ui.progressExercise;
    const def = Store.exercise(exId);
    if (!def) return null;
    const pts = StallDetector.series(st.sessions, exId, def, 'kg');
    if (pts.length < 3) return null;
    const diag = Diagnostics.run({
      sessions: st.sessions, exercises: st.exercises,
      profile: st.profile, unit: st.unit, now: today()
    });
    const related = diag.findings.filter(f =>
      !f.numbers || !f.numbers.exerciseId || f.numbers.exerciseId === exId);
    return {
      профиль: Ai.profilePack(),
      упражнение: def.name,
      проверка_плато: StallDetector.isStalled(pts),
      история: pts.slice(-12).map(p => ({
        дата: p.date, оценка_1ПМ: +toDisplay(p.point).toFixed(1),
        уверенность: Estimator.CONFIDENCE[p.confidence].label,
        расхождение_формул_проц: +p.spreadPct.toFixed(0),
        подход: `${fmt(toDisplay(p.set.weight))}x${p.set.reps}`, усилие: p.set.rpe ?? null
      })),
      относящиеся_находки: related.slice(0, 6).map(f => ({ важность: f.severity, что: f.title, числа: f.numbers })),
      доказательная_база: Ai.evidencePack()
    };
  }

  const PROMPT = `Опиши, что происходит с этим упражнением: растёт, стоит или откатывается, и почему.
Три-четыре предложения, каждое с числом. Если оценки ненадёжны — скажи это первым делом.
Никаких вступлений и заголовков.`;

  function markStale() {
    const el = $('#auto-analysis');
    if (el && el.dataset.filled === '1') el.classList.add('stale');
  }

  function schedule(force) {
    clearTimeout(timer);
    markStale();
    timer = setTimeout(() => runNow(force), 800);
  }

  async function runNow(force) {
    const host = $('#auto-analysis');
    if (!host) return;
    if (running) { schedule(force); return; }
    if (!Ai.available()) {
      host.innerHTML = aiOffNote();
      host.dataset.filled = '0';
      return;
    }
    const p = payload();
    if (!p) {
      host.innerHTML = `<p class="empty">Для автоматического разбора нужно минимум три записи по этому упражнению.</p>`;
      host.dataset.filled = '0';
      return;
    }
    const key = Ai.keyFor('auto', p);
    const cached = Store.cacheGet(key);
    if (cached && !force) {
      host.innerHTML = `<div class="coach-answer">${mdLite(cached)}</div>`;
      host.classList.remove('stale'); host.dataset.filled = '1'; lastKey = key;
      return;
    }
    if (key === lastKey && !force) return;
    running = true;
    host.innerHTML = `<div class="note">Разбираю динамику…</div>`;
    try {
      const { text } = await Ai.ask('auto', PROMPT, p, force);
      host.innerHTML = `<div class="coach-answer">${mdLite(text)}</div>`;
      host.classList.remove('stale');
      host.dataset.filled = '1';
      lastKey = key;
    } catch (e) {
      host.innerHTML = `<div class="note warn">Автоматический разбор недоступен: ${esc((e && e.message) || e)}</div>`;
      host.dataset.filled = '0';
    } finally { running = false; }
  }

  return { schedule, runNow };
})();

/* ============================================================
   Подсказка при вводе подхода.
   Мгновенная часть — детерминированная. Модель подключается
   отдельно и только когда подход действительно необычен.
   ============================================================ */
const SetHint = (() => {
  let timer = null;

  /** Детерминированное сравнение с историей — без модели, мгновенно. */
  /**
   * @param weightDisplay вес в тех единицах, которые пользователь видит в черновике
   * Сравнение с историей ведётся в килограммах — единицах хранилища.
   */
  function deterministic(exerciseId, weightDisplay, reps) {
    const st = Store.get();
    const def = Store.exercise(exerciseId);
    if (!def) return null;
    const weightKg = fromDisplay(weightDisplay);
    const est = Estimator.estimate(weightKg, reps, def.pattern, { ...estOpts(def), unit: 'kg' });
    if (!est) return null;
    const pts = StallDetector.series(st.sessions, exerciseId, def, 'kg');
    if (!pts.length) return { text: `Первая запись по этому упражнению. Оценка максимума ${showW(est.point)}.`, est, unusual: false };

    const best = Math.max(...pts.map(p => p.point));
    const last = pts[pts.length - 1];
    const vsBest = (est.point - best) / best * 100;
    const vsLast = (est.point - last.point) / last.point * 100;

    const bits = [];
    if (est.point >= best) bits.push(`Лучший результат: +${fmt(vsBest)} % к прежнему максимуму оценки.`);
    else bits.push(`${fmt(Math.abs(vsBest))} % ниже лучшей оценки (${showW(best)}).`);
    bits.push(`К прошлой сессии ${vsLast >= 0 ? '+' : ''}${fmt(vsLast)} %.`);
    if (est.confidence === 'low' || est.confidence === 'unreliable')
      bits.push(`Уверенность оценки: ${est.confidenceLabel.toLowerCase()}.`);

    const jump = last.set.weight > 0 ? (weightKg - last.set.weight) / last.set.weight * 100 : 0;
    if (jump > 10) bits.push(`Вес вырос на ${fmt(jump)} % за одну сессию — проверь, не опечатка ли.`);

    return { text: bits.join(' '), est, unusual: Math.abs(vsLast) > 7 || jump > 10, vsBest, vsLast, best };
  }

  function show(ei, si) {
    const entry = draft.entries[ei];
    if (!entry) return;
    const set = entry.sets[si];
    const host = document.querySelector(`#hint-${ei}-${si}`);
    if (!host) return;
    if (SetRules.isWarmup(set) || !(+set.reps > 0) || !(+set.weight > 0)) { host.innerHTML = ''; return; }

    const d = deterministic(entry.exerciseId, +set.weight, +set.reps);
    if (!d) { host.innerHTML = ''; return; }
    host.innerHTML = `<span class="hint-det">${esc(d.text)}</span>`;

    // Модель подключается только для необычных подходов, с задержкой и при наличии провайдера.
    if (!d.unusual || !Ai.available()) return;
    clearTimeout(timer);
    timer = setTimeout(() => enrich(host, entry.exerciseId, +set.weight, +set.reps, set.rpe, d), 1500);
  }

  async function enrich(host, exerciseId, weight, reps, rpe, d) {
    const def = Store.exercise(exerciseId);
    const p = {
      профиль: Ai.profilePack(),
      упражнение: def.name,
      текущий_подход: { вес: weight, повторы: reps, усилие: rpe ?? null },
      оценка_1ПМ: +toDisplay(d.est.point).toFixed(1),
      уверенность: d.est.confidenceLabel,
      против_лучшей_оценки_проц: +d.vsBest.toFixed(1),
      против_прошлой_сессии_проц: +d.vsLast.toFixed(1)
    };
    try {
      const { text } = await Ai.ask('hint', `Одно предложение: стоит ли что-то поправить в этом подходе с учётом стажа и истории.
Если всё в порядке — так и скажи одной фразой. Без вступлений.`, p);
      if (host.isConnected) host.insertAdjacentHTML('beforeend', `<span class="hint-ai">${mdLite(text)}</span>`);
    } catch (e) { /* подсказка необязательна — тихо пропускаем */ }
  }

  return { show, deterministic };
})();

/** Единое объяснение, почему ИИ выключен и что с этим делать. */
function aiOffNote() {
  return `<div class="note warn">Разборы и чат отключены: нет доступа к модели.
    Открой вкладку «Профиль» и вставь свой ключ Anthropic — либо пользуйся приложением без ИИ.
    Вся диагностика, оценка максимума, объём и графики работают полностью без него.</div>`;
}

/** Показывает текущий источник модели и прячет неработающие элементы. */
function renderAiState() {
  const m = Ai.mode();
  const badge = $('#ai-state');
  if (badge) {
    const txt = { cowork: 'Модель: среда Cowork', apikey: 'Модель: свой ключ', none: 'Модель: недоступна' }[m];
    badge.textContent = txt;
    badge.className = 'badge ' + (m === 'none' ? 'sev-warn' : 'c-good');
  }
  const off = m === 'none';
  ['#coach-review', '#coach-stall', '#coach-next', '#chat-send', '#auto-refresh'].forEach(sel => {
    const el = $(sel); if (el) el.disabled = off;
  });
  const ci = $('#chat-input');
  if (ci) ci.placeholder = off
    ? 'Чат недоступен без ключа модели — см. вкладку «Профиль»'
    : 'Например: почему стоит жим? хватает ли объёма на спину?';
  const hint = $('#ai-off-hint');
  if (hint) hint.style.display = off ? 'block' : 'none';
}

/** Минимальная разметка: переносы строк и **жирный**. Полный markdown не нужен. */
function mdLite(text) {
  return esc(String(text))
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n{2,}/g, '</p><p>')
    .replace(/\n/g, '<br>')
    .replace(/^/, '<p>').replace(/$/, '</p>');
}


/* ============================================================
   Связывание
   ============================================================ */
function switchTab(tab) {
  Store.setUi({ tab });
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  $$('.panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + tab));
  // График строим только когда его контейнер уже виден.
  if (tab === 'progress') { Charts.renderE1RM(); renderRecords(); AutoAnalysis.schedule(); }
  if (tab === 'volume') Charts.renderVolume();
  if (tab === 'coach') { Coach.renderDiagnostics(); Coach.renderChat(); renderAiState(); }
  if (tab === 'profile') { renderEvidenceList(); renderAiState(); }
}

/** Единая точка реакции на изменение данных или профиля. */
function onDataChanged() {
  if (Store.get().ui.tab === 'progress') { Charts.renderE1RM(); renderRecords(); AutoAnalysis.schedule(); }
  if (Store.get().ui.tab === 'coach') Coach.renderDiagnostics();
  if (Store.get().ui.tab === 'volume') Charts.renderVolume();
}

/* ============================================================
   Конструктор своих упражнений. Каталог из 58 покрывает многое,
   но не всё: без этого пользователь с нестандартным движением
   упирается в стену и не может вести дневник вообще.
   ============================================================ */
const PATTERNS = {
  'squat': 'Присед (оценка максимума понижается)',
  'hinge': 'Тазобедренный шарнир',
  'leg-press': 'Жим ногами',
  'horizontal-push': 'Жим горизонтальный',
  'vertical-push': 'Жим вертикальный',
  'horizontal-pull': 'Тяга горизонтальная',
  'vertical-pull': 'Тяга вертикальная',
  'isolation': 'Изоляция'
};
const GROUP_NAMES = ['Ноги', 'Грудь', 'Спина', 'Плечи', 'Руки', 'Кор и икры', 'Прочее'];

/** Состояние формы: мышца -> 0 (нет) | 0.5 (косвенно) | 1 (прямо). */
let newExercise = { muscles: {} };

function renderExerciseForm() {
  const host = $('#muscle-picker');
  if (!host) return;
  host.innerHTML = MUSCLES.map(m => {
    const v = newExercise.muscles[m.id] || 0;
    const cls = v === 1 ? 'mp-direct' : v === 0.5 ? 'mp-indirect' : '';
    const label = v === 1 ? 'прямо' : v === 0.5 ? 'косвенно' : 'нет';
    return `<button type="button" class="mp ${cls}" data-muscle="${m.id}">
      ${esc(m.label)}<span class="mp-val">${label}</span></button>`;
  }).join('');
}

function renderCustomList() {
  const host = $('#custom-list');
  if (!host) return;
  const custom = Store.get().exercises.filter(e => e.custom);
  if (!custom.length) { host.innerHTML = `<p class="empty">Своих упражнений пока нет.</p>`; return; }
  host.innerHTML = custom.map(e => `<div class="row">
    <div><strong>${esc(e.name)}</strong>
      <div class="dim small">${esc(e.group || 'Прочее')} · ${esc(PATTERNS[e.pattern] || e.pattern)} · ${
        Object.entries(e.contributions).map(([m, v]) => {
          const lbl = (MUSCLES.find(x => x.id === m) || {}).label || m;
          return `${lbl} ${v === 1 ? '1.0' : '0.5'}`;
        }).join(', ')}</div></div>
    <button class="icon" data-act="del-custom" data-id="${e.id}" title="Удалить упражнение">&times;</button>
  </div>`).join('');
}

function renderEvidenceList() {
  const host = $('#evidence-list');
  if (!host) return;
  host.innerHTML = Object.entries(EVIDENCE.findings).map(([id, f]) => `
    <div class="finding sev-info">
      <div class="finding-head"><span class="badge sev-info">${esc(f.strength)}</span><strong>${esc(f.claim)}</strong></div>
      <div class="finding-body">${esc(f.detail)}</div>
      <div class="finding-src">Оговорка: ${esc(f.caveat)}
        ${f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noopener">источник</a>` : ''}</div>
    </div>`).join('');
}

function renderProfileHint() {
  const lvl = EXPERIENCE_LEVELS[Store.get().profile.experience];
  const el = $('#profile-hint');
  if (!el || !lvl) return;
  el.innerHTML = `Ожидаемый прирост для этого стажа — <strong>${lvl.monthlyGainPct[0]}–${lvl.monthlyGainPct[1]} %</strong> в месяц,
    шаг прогрессии обычно ${esc(lvl.progressionUnit)}. Это ориентир для отличия застоя от нормального замедления, а не норматив.`;
}

/** Список упражнений, сгруппированный по частям тела: 58 плоских пунктов нечитаемы. */
function exerciseOptionsHtml(exercises) {
  const groups = [];
  for (const e of exercises) {
    const name = e.group || 'Прочее';
    let bucket = groups.find(g => g.name === name);
    if (!bucket) groups.push(bucket = { name, items: [] });
    bucket.items.push(e);
  }
  return groups.map(g =>
    `<optgroup label="${esc(g.name)}">${
      g.items.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')
    }</optgroup>`).join('');
}

function populateSelects() {
  const st = Store.get();
  const opts = exerciseOptionsHtml(st.exercises);
  $('#exercise-picker').innerHTML = opts;
  $('#progress-exercise').innerHTML = opts;
  $('#progress-exercise').value = st.ui.progressExercise;
  // Если сохранённое упражнение исчезло из каталога — откатываемся на первое.
  if (!$('#progress-exercise').value && st.exercises.length) {
    $('#progress-exercise').value = st.exercises[0].id;
    Store.setUi({ progressExercise: st.exercises[0].id });
  }
}

/** Синхронизирует поля настроек с состоянием (после импорта или сброса). */
function syncControls() {
  const st = Store.get();
  $('#unit-toggle').value = st.unit;
  $('#profile-experience').value = st.profile.experience;
  $('#profile-goal').value = st.profile.goal;
  $('#profile-bodyweight').value = st.profile.bodyweight == null
    ? '' : +toDisplay(st.profile.bodyweight).toFixed(1);
  const mf = $('#ai-model'); if (mf) mf.value = st.aiModel;
  const kf = $('#api-key'); if (kf) kf.value = st.apiKey ? '••••••••' : '';
  selectedDate = null;
  historySearch = '';
  const hs = $('#history-search'); if (hs) hs.value = '';
  if ($('#draft-date')) $('#draft-date').value = draft.date;
  renderProfileHint(); renderCustomList(); renderAiState(); renderTemplateList();
}

function init() {
  Store.init();
  populateSelects();
  $('#draft-date').value = draft.date;
  $('#unit-toggle').value = Store.get().unit;
  const lastSess = Store.lastSession();
  if (lastSess) setCalendarFromIso(lastSess.date);
  renderDraft();
  renderDraftMode();
  renderHistory();
  renderTemplateList();
  renderRecords();
  switchTab(Store.get().ui.tab || 'log');

  $$('.tab').forEach(t => t.addEventListener('click', () => switchTab(t.dataset.tab)));

  $('#unit-toggle').addEventListener('change', e => {
    // Данные хранятся в килограммах, поэтому смена единиц — чисто визуальная.
    // Черновик пересчитываем вручную: в нём числа лежат в старых единицах.
    const prev = Store.get().unit, next = e.target.value;
    if (prev !== next) {
      const k = prev === 'kg' ? 1 / KG_PER_LB : KG_PER_LB;
      for (const en of draft.entries)
        for (const st of en.sets)
          if (+st.weight > 0) st.weight = +(+st.weight * k).toFixed(2);
    }
    Store.setUnit(next);
    $('#profile-bodyweight').value = Store.get().profile.bodyweight == null
      ? '' : +toDisplay(Store.get().profile.bodyweight).toFixed(1);
    renderDraft(); renderHistory();
    if (Store.get().ui.tab === 'progress') { Charts.renderE1RM(); renderRecords(); }
    if (Store.get().ui.tab === 'volume') Charts.renderVolume();
  });

  $('#draft-date').addEventListener('change', e => { draft.date = e.target.value; });

  $('#repeat-last').addEventListener('click', () => {
    const last = Store.lastSession();
    if (!last) { alert('Пока нет сохранённых сессий — повторять нечего.'); return; }
    fillDraftFrom(last.entries, `Повтор сессии от ${fmtDate(last.date)}`);
    $('#draft-date').value = draft.date;
  });

  $('#save-template').addEventListener('click', () => {
    const entries = normalizeDraftEntries();
    if (!entries.length) { alert('Черновик пуст или в подходах не хватает данных — сохранять в шаблон нечего.'); return; }
    const firstDef = Store.exercise(entries[0].exerciseId);
    const suggested = firstDef ? `Шаблон: ${firstDef.name}` : 'Шаблон тренировки';
    const raw = prompt('Название шаблона', suggested);
    if (raw === null) return;
    const tpl = Store.addTemplate(raw, entries);
    if (!tpl) { alert('Не удалось сохранить шаблон.'); return; }
    renderTemplateList();
  });

  $('#template-list').addEventListener('click', e => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    if (b.dataset.act === 'use-template') {
      const tpl = Store.getTemplate(b.dataset.id);
      if (tpl) fillDraftFrom(tpl.entries, `Шаблон «${tpl.name}»`);
      return;
    }
    if (b.dataset.act === 'del-template' && confirm('Удалить этот шаблон?')) {
      Store.removeTemplate(b.dataset.id);
      renderTemplateList();
    }
  });

  $('#cal-prev').addEventListener('click', () => shiftCalendar(-1));
  $('#cal-next').addEventListener('click', () => shiftCalendar(1));
  $('#cal-clear').addEventListener('click', () => {
    selectedDate = null;
    historySearch = '';
    const hs = $('#history-search'); if (hs) hs.value = '';
    renderHistory();
  });
  $('#calendar').addEventListener('click', e => {
    const b = e.target.closest('button[data-date]'); if (!b) return;
    selectedDate = selectedDate === b.dataset.date ? null : b.dataset.date;
    renderHistory();
  });
  $('#history-search').addEventListener('input', e => {
    historySearch = e.target.value;
    renderSessionList();
  });

  $('#rest-timer').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'rest-stop') { RestTimer.stop(); return; }
    if (b.dataset.rest) RestTimer.start(+b.dataset.rest);
  });

  $('#add-exercise').addEventListener('click', () => {
    const id = $('#exercise-picker').value;
    draft.entries.push({ exerciseId: id, sets: [{ weight: '', reps: '', rpe: '' }] });
    renderDraft();
  });

  $('#draft-entries').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const ei = +b.dataset.e;
    if (b.dataset.act === 'add-set') {
      const prev = draft.entries[ei].sets[draft.entries[ei].sets.length - 1];
      draft.entries[ei].sets.push(prev ? { ...prev } : { weight: '', reps: '', rpe: '' });
    }
    if (b.dataset.act === 'del-set') {
      draft.entries[ei].sets.splice(+b.dataset.s, 1);
      if (!draft.entries[ei].sets.length) draft.entries.splice(ei, 1);
    }
    if (b.dataset.act === 'del-entry') draft.entries.splice(ei, 1);
    renderDraft();
  });

  $('#draft-entries').addEventListener('input', e => {
    const i = e.target;
    if (!i.dataset.f) return;
    const set = draft.entries[+i.dataset.e].sets[+i.dataset.s];
    const def = Store.exercise(draft.entries[+i.dataset.e].exerciseId);
    if (i.dataset.f === 'warmup') {
      set.warmup = i.checked;
      const tr = i.closest('tr');
      if (tr) {
        tr.classList.toggle('warmup-row', i.checked);
        // 1ПМ у разминки не показываем: она не участвует в оценке максимума.
        const cell = tr.children[4];
        const est = (!i.checked && def) ? Estimator.estimate(set.weight, set.reps, def.pattern, estOpts(def)) : null;
        if (cell) cell.textContent = est ? fmt(est.mean) + ' ' + u() : '—';
      }
      const hint = document.getElementById(`hint-${+i.dataset.e}-${+i.dataset.s}`);
      if (hint) hint.innerHTML = '';
      return;
    }
    set[i.dataset.f] = i.value === '' ? '' : +i.value;
    // Обновляем только живую ячейку 1ПМ — полный ререндер увёл бы фокус.
    const est = (!SetRules.isWarmup(set) && def)
      ? Estimator.estimate(set.weight, set.reps, def.pattern, estOpts(def)) : null;
    const cell = i.closest('tr').children[4];
    if (cell) cell.textContent = est ? fmt(est.mean) + ' ' + u() : '—';
  });

  // 'change' у числового поля срабатывает по расфокусу — момент, когда подход
  // действительно введён, а не в процессе набора.
  $('#draft-entries').addEventListener('change', e => {
    const i = e.target;
    if (!i.dataset || !i.dataset.f) return;
    if (i.dataset.f === 'warmup') {
      const hint = document.getElementById(`hint-${+i.dataset.e}-${+i.dataset.s}`);
      if (hint) hint.innerHTML = '';
      return;
    }
    SetHint.show(+i.dataset.e, +i.dataset.s);
  });

  $('#save-session').addEventListener('click', () => {
    // Граница ввода: normalizeDraftEntries переводит вес в килограммы и
    // пропускает подходы через SetRules (разминка, вес тела, диапазоны).
    const entries = normalizeDraftEntries();
    if (!entries.length) { alert('Нечего сохранять — у каждого подхода нужны повторы и вес (для упражнений с весом тела допустим 0).'); return; }
    const savedDate = draft.date;
    if (draft.editingId) Store.updateSession(draft.editingId, { date: savedDate, entries });
    else Store.addSession({ date: savedDate, entries });
    // Автозапуск таймера отдыха: время зависит от последнего упражнения.
    const lastEntry = entries[entries.length - 1];
    const lastDef = Store.exercise(lastEntry.exerciseId);
    RestTimer.start(RestSchedule.defaultSeconds(lastDef), lastDef ? `Отдых после «${lastDef.name}»` : '');
    setCalendarFromIso(savedDate);
    draft = { date: savedDate, entries: [], editingId: null, from: null };
    renderDraft(); renderDraftMode(); renderHistory(); renderRecords(); onDataChanged();
  });

  $('#session-list').addEventListener('click', e => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    if (b.dataset.act === 'edit-session') { editSession(b.dataset.id); return; }
    if (b.dataset.act === 'del-session' && confirm('Удалить эту сессию?')) {
      if (draft.editingId === b.dataset.id) draft = { date: today(), entries: [], editingId: null, from: null };
      Store.removeSession(b.dataset.id);
      renderDraft(); renderDraftMode(); renderHistory(); renderRecords(); onDataChanged();
    }
  });

  $('#progress-exercise').addEventListener('change', e => {
    Store.setUi({ progressExercise: e.target.value });
    Charts.renderE1RM();
    AutoAnalysis.schedule();
  });

  $('#coach-review').addEventListener('click', () => Coach.run('review'));
  $('#coach-stall').addEventListener('click', () => Coach.run('stall'));
  $('#coach-next').addEventListener('click', () => Coach.run('next'));

  $('#chat-send').addEventListener('click', () => Coach.send());
  $('#chat-input').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); Coach.send(); }
  });
  $('#chat-clear').addEventListener('click', () => { Store.clearChat(); Coach.renderChat(); });
  $('#auto-refresh').addEventListener('click', () => AutoAnalysis.runNow(true));

  // Профиль
  $('#profile-experience').value = Store.get().profile.experience;
  $('#profile-goal').value = Store.get().profile.goal;
  $('#profile-bodyweight').value = Store.get().profile.bodyweight == null
    ? '' : +toDisplay(Store.get().profile.bodyweight).toFixed(1);
  $('#profile-experience').addEventListener('change', e => { Store.setProfile({ experience: e.target.value }); onDataChanged(); renderProfileHint(); });
  $('#profile-goal').addEventListener('change', e => { Store.setProfile({ goal: e.target.value }); onDataChanged(); });
  $('#profile-bodyweight').addEventListener('change', e => {
    Store.setProfile({ bodyweight: e.target.value === '' ? null : +fromDisplay(+e.target.value).toFixed(2) });
    onDataChanged();
  });
  renderProfileHint();

  // Настройки модели
  const keyField = $('#api-key');
  const modelField = $('#ai-model');
  if (modelField) {
    modelField.innerHTML = Object.entries(Ai.MODELS)
      .map(([id, label]) => `<option value="${id}">${esc(label)}</option>`).join('');
    modelField.value = Store.get().aiModel;
    modelField.addEventListener('change', e => { Store.setAiModel(e.target.value); });
  }
  if (keyField) {
    keyField.value = Store.get().apiKey ? '••••••••' : '';
    keyField.addEventListener('change', e => {
      const v = e.target.value.trim();
      if (v && !/^•+$/.test(v)) { Store.setApiKey(v); e.target.value = '••••••••'; }
      renderAiState();
    });
    $('#api-key-clear').addEventListener('click', () => {
      Store.setApiKey(''); keyField.value = ''; renderAiState();
    });
  }
  renderAiState();

  // Конструктор своих упражнений
  const groupSel = $('#new-ex-group'), patSel = $('#new-ex-pattern');
  if (groupSel) {
    groupSel.innerHTML = GROUP_NAMES.map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join('');
    patSel.innerHTML = Object.entries(PATTERNS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
    patSel.value = 'isolation';
    renderExerciseForm();
    renderCustomList();

    // Трёхпозиционный переключатель: нет -> прямо -> косвенно -> нет.
    $('#muscle-picker').addEventListener('click', e => {
      const b = e.target.closest('button[data-muscle]'); if (!b) return;
      const id = b.dataset.muscle, cur = newExercise.muscles[id] || 0;
      newExercise.muscles[id] = cur === 0 ? 1 : cur === 1 ? 0.5 : 0;
      if (!newExercise.muscles[id]) delete newExercise.muscles[id];
      renderExerciseForm();
    });

    $('#new-ex-save').addEventListener('click', () => {
      const name = $('#new-ex-name').value.trim();
      const contributions = { ...newExercise.muscles };
      if (name.length < 2) { alert('Укажи название упражнения.'); return; }
      if (!Object.values(contributions).includes(1)) {
        alert('Отметь хотя бы одну мышцу как «прямо» — иначе объём не с чем связать.'); return;
      }
      if (Store.get().exercises.some(e => e.name.toLowerCase() === name.toLowerCase())) {
        alert('Упражнение с таким названием уже есть.'); return;
      }
      const ex = Store.addExercise({
        name, group: groupSel.value, pattern: patSel.value,
        contributions,
        bodyweight: $('#new-ex-bodyweight').checked
      });
      newExercise = { muscles: {} };
      $('#new-ex-name').value = '';
      $('#new-ex-bodyweight').checked = false;
      renderExerciseForm(); renderCustomList(); populateSelects();
      $('#exercise-picker').value = ex.id;
      onDataChanged();
    });

    $('#custom-list').addEventListener('click', e => {
      const b = e.target.closest('button[data-act="del-custom"]'); if (!b) return;
      const r = Store.removeExercise(b.dataset.id);
      if (!r.ok) { alert('Нельзя удалить: ' + r.reason + '. Сначала удали или измени эти сессии.'); return; }
      renderCustomList(); populateSelects(); onDataChanged();
    });
  }

  $('#export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(Store.exportable(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `дневник-тренировок-${today()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  $('#import').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const parsed = JSON.parse(r.result);
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sessions)) throw new Error('not a backup');
        if (Store.get().sessions.length && !confirm('Текущие данные будут заменены данными из файла. Продолжить?')) return;
        Store.replaceAll(parsed);
        draft = { date: today(), entries: [], editingId: null, from: null };
        const lastImported = Store.lastSession();
        if (lastImported) setCalendarFromIso(lastImported.date);
        else { const now = new Date(); calYear = now.getFullYear(); calMonth = now.getMonth(); }
        populateSelects(); syncControls(); renderDraft(); renderDraftMode(); renderHistory(); renderRecords();
        switchTab(Store.get().ui.tab || 'log');
      } catch (err) { alert('Это не похоже на файл дневника.'); }
    };
    r.readAsText(f);
    e.target.value = '';
  });

  $('#load-demo').addEventListener('click', () => {
    if (Store.get().sessions.length && !confirm('Демо-данные добавятся к существующим. Продолжить?')) return;
    seedDemo(); populateSelects(); renderDraft();
    const lastDemo = Store.lastSession();
    if (lastDemo) setCalendarFromIso(lastDemo.date);
    renderHistory(); renderRecords(); switchTab('progress'); onDataChanged();
  });

  $('#wipe').addEventListener('click', () => {
    if (!confirm('Стереть все сессии, свои упражнения и профиль? Ключ модели сохранится. Сделай экспорт, если данные важны.')) return;
    Store.reset(); draft = { date: today(), entries: [], editingId: null, from: null };
    const now = new Date(); calYear = now.getFullYear(); calMonth = now.getMonth();
    populateSelects(); syncControls(); renderDraft(); renderDraftMode(); renderHistory(); renderRecords(); switchTab('log');
  });
}

/* Демо-данные: 8 недель, жим выходит на плато, присед растёт. */
function seedDemo() {
  const start = new Date(); start.setDate(start.getDate() - 56);
  const p = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const bench = [80, 82.5, 85, 87.5, 88, 88, 88.5, 88];
  const squat = [100, 105, 107.5, 110, 112.5, 115, 117.5, 120];
  for (let w = 0; w < 8; w++) {
    const d1 = new Date(start); d1.setDate(d1.getDate() + w * 7);
    const d2 = new Date(d1); d2.setDate(d2.getDate() + 3);
    Store.addSession({ date: iso(d1), entries: [
      { exerciseId: 'bench', sets: [{ weight: bench[w], reps: 5, rpe: 7 + (w > 4 ? 1.5 : 0.5) }, { weight: bench[w], reps: 5 }, { weight: bench[w] - 5, reps: 8 }] },
      { exerciseId: 'barbell-row', sets: [{ weight: 70, reps: 8 }, { weight: 70, reps: 8 }, { weight: 70, reps: 8 }] },
      { exerciseId: 'pushdown', sets: [{ weight: 30, reps: 12 }, { weight: 30, reps: 12 }] }
    ] });
    Store.addSession({ date: iso(d2), entries: [
      { exerciseId: 'back-squat', sets: [{ weight: squat[w], reps: 5, rpe: 8 }, { weight: squat[w], reps: 5 }, { weight: squat[w] - 10, reps: 8 }] },
      { exerciseId: 'rdl', sets: [{ weight: 90, reps: 8 }, { weight: 90, reps: 8 }] },
      { exerciseId: 'ohp', sets: [{ weight: 45 + w, reps: 6 }, { weight: 45 + w, reps: 6 }, { weight: 40, reps: 10 }] }
    ] });
  }
}

document.addEventListener('DOMContentLoaded', init);
