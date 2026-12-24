/*__NODE_ONLY_START__*/
// В браузере core.js и evidence.js склеиваются в один <script>, и глобали
// видны напрямую. Под Node это разные модули, поэтому нужен мост.
// Блок вырезается сборщиком — иначе var-объявления столкнулись бы с const из core.js.
if (typeof require !== 'undefined' && typeof module !== 'undefined') {
  var __core = require('./core.js');
  var MUSCLES = __core.MUSCLES;
  var Estimator = __core.Estimator;
  var VolumeAnalyzer = __core.VolumeAnalyzer;
  var StallDetector = __core.StallDetector;
  var fromKg = __core.fromKg;
  var SetRules = require('./session.js').SetRules;
}
/*__NODE_ONLY_END__*/

/* ============================================================
   EvidenceBase — версионированная доказательная база.

   Каждое правило диагностики ссылается сюда через evidenceId,
   поэтому любое замечание прослеживается до источника.
   Поле `strength` намеренно различает уровни: мета-анализ,
   консенсус экспертов и опрос практики — это НЕ одно и то же,
   и тренер обязан говорить о них по-разному.
   ============================================================ */
const EVIDENCE = {
  version: '2026-08',
  findings: {
    'volume-dose': {
      claim: 'Объём связан с гипертрофией монотонно, с убывающей отдачей — а не перевёрнутой U.',
      detail: 'Мета-регрессия 67 исследований (n=2058): апостериорная вероятность положительного наклона 100 %. Наибольший эффект на подход — в диапазоне 5–10 подходов в неделю на мышцу.',
      strength: 'мета-регрессия',
      source: 'Pelland et al., Sports Medicine 2025 (препринт 2024)',
      url: 'https://pubmed.ncbi.nlm.nih.gov/41343037/',
      caveat: 'Из этого НЕ следует, что больше всегда лучше на практике: отдача с подхода падает, а затраты времени и утомление растут. Но и «слишком много» как причина отката данными не подтверждается.'
    },
    'frequency-neutral': {
      claim: 'При равном недельном объёме частота тренировок мышцы почти не влияет на гипертрофию.',
      detail: 'В той же мета-регрессии эффект частоты совместим с пренебрежимо малым, если объём уравнен.',
      strength: 'мета-регрессия',
      source: 'Pelland et al., Sports Medicine 2025 (препринт 2024)',
      url: 'https://pubmed.ncbi.nlm.nih.gov/41343037/',
      caveat: 'Поэтому «мало частоты» само по себе не ошибка. Замечания про распределение нагрузки касаются переносимости одной сессии, а не частоты как фактора роста.'
    },
    'rep-range': {
      claim: 'Диапазон 5–30 повторов даёт эквивалентную гипертрофию при равном объёме и работе близко к отказу.',
      detail: 'Пересмотр репетиционного континуума: жёсткие границы зон заменены перекрывающимися спектрами. Для силы тяжёлые веса всё же превосходят лёгкие (ES ≈ 0.58).',
      strength: 'систематический обзор',
      source: 'Schoenfeld et al., Re-examination of the Repetition Continuum',
      url: 'https://www.mdpi.com/2075-4663/9/2/32',
      caveat: 'Значит замечание «ты работаешь не в том диапазоне повторов» для гипертрофии почти всегда несостоятельно. Для силы — состоятельно.'
    },
    'proximity-failure': {
      claim: 'Близость к отказу умеренно усиливает гипертрофию, но тренироваться до отказа не обязательно.',
      detail: 'Мета-регрессия Robinson 2024 (55 исследований на гипертрофию, 67 на силу): чем меньше повторов в запасе, тем больше прирост размера, наклон значимый но умеренный. Отдельный эксперимент 2024 года: отказ и 1–2 повтора в запасе дали сопоставимую гипертрофию квадрицепса за 8 недель.',
      strength: 'мета-регрессия + РКИ',
      source: 'Robinson et al. 2024; Refalo et al. 2024',
      url: 'https://sportrxiv.org/index.php/server/preprint/view/295',
      caveat: 'Постоянная работа в отказ повышает утомление без пропорциональной отдачи, особенно на базовых движениях.'
    },
    'rir-underprediction': {
      claim: 'Люди систематически недооценивают, сколько повторов у них осталось в запасе.',
      detail: 'Опытные ошибаются примерно на 1–2 повтора, менее опытные — на 4–5. То есть субъективное «я дошёл до отказа» обычно означает, что запас ещё был.',
      strength: 'экспериментальное исследование',
      source: 'Steele et al., PeerJ 2017',
      url: 'https://peerj.com/articles/4105/',
      caveat: 'Поэтому к самооценке усилия надо относиться как к смещённой оценке, а не как к факту.'
    },
    'deload': {
      claim: 'Плановая разгрузка — распространённая практика, но её польза экспериментально не подтверждена.',
      detail: 'Delphi-консенсус: разгрузка длится 6.4 ± 1.7 дня и встраивается каждые 5.6 ± 2.3 недели. При этом эксперимент показал, что неделя разгрузки в середине 9-недельной программы УХУДШИЛА силовые показатели низа тела и ничего не дала гипертрофии.',
      strength: 'консенсус экспертов, противоречащий эксперименту',
      source: 'Delphi consensus 2023; PeerJ deload trial',
      url: 'https://peerj.com/articles/16777/',
      caveat: 'Разгрузку нельзя назначать по календарю как доказанную меру. Реактивная разгрузка по признакам утомления обоснована лучше плановой.'
    },
    'autoregulation': {
      claim: 'Авторегуляция по субъективному усилию работает для роста силы.',
      detail: 'Систематический обзор и сетевой мета-анализ: и субъективные методы (повторы в запасе, оценка усилия), и объективные (скорость штанги) повышают максимальную силу.',
      strength: 'сетевой мета-анализ',
      source: 'Autoregulated resistance training review',
      url: 'https://www.sciencedirect.com/science/article/pii/S1728869X25000590',
      caveat: 'Отсюда ценность колонки «Усилие»: без неё утомление и недостаток стимула неразличимы по данным.'
    },
    'progression-rate': {
      claim: 'Ожидаемый темп прироста силы резко падает со стажем.',
      detail: 'Новичок добавляет вес от тренировки к тренировке, средний уровень — от недели к неделе, опытный — от месяца к месяцу и реже. Хороший год опытного атлета сопоставим с месяцем новичка.',
      strength: 'обзор практики',
      source: 'Barbell Medicine, Novice/Intermediate/Advanced',
      url: 'https://www.barbellmedicine.com/blog/novice-intermediate-advanced-strength-training/',
      caveat: 'Числовые границы ориентировочные, единого валидированного норматива нет. Годятся, чтобы отличить застой от нормального замедления, но не как диагноз.'
    },
    'e1rm-validity': {
      claim: 'Оценка 1ПМ надёжна в диапазоне 2–10 повторов и деградирует дальше.',
      detail: 'Классические формулы дают r > 0.95 с замеренным максимумом, но точность падает выше 10 повторов, где начинает доминировать выносливость.',
      strength: 'валидационные исследования',
      source: 'Brzycki validation; Reynolds et al. 2006',
      url: 'https://www.researchgate.net/publication/235655992_Validation_of_the_Brzycki_equation_for_the_estimation_of_1-RM_in_the_bench_press',
      caveat: 'Высокая корреляция маскирует заметную абсолютную ошибку.'
    },
    'squat-e1rm': {
      claim: 'Для приседа со штангой ни одна формула не показала приемлемой точности.',
      detail: 'Проверка Эпли и Бжицки против замеренного максимума приседа: приемлемой точности не достигла ни одна.',
      strength: 'валидационное исследование',
      source: 'DiStasio, 2014',
      url: 'https://opensiuc.lib.siu.edu/cgi/viewcontent.cgi?article=1744&context=gs_rp',
      caveat: 'Позднейшие крупномасштабные работы оптимизируют согласованность, а не абсолютную точность, поэтому эту проблему они не снимают.'
    },
    'weight-dependent-1rm': {
      claim: 'Коэффициент перевода повторов в максимум зависит от абсолютного веса.',
      detail: 'На 303 494 околоотказных подходах в 388 упражнениях: k(w) = −2.55 + 4.58·ln(w). Внутренняя несогласованность оценок снижена на 17–22 % против четырёх классических формул, улучшение положительно для всех 183 упражнений с достаточными данными.',
      strength: 'препринт, крупные наблюдательные данные',
      source: 'Marzagão, Fitbod',
      url: 'https://arxiv.org/pdf/2603.17495',
      caveat: 'Критерий — внутренняя согласованность, а не точность против замеренного максимума: систематически смещённая формула по этому критерию тоже выглядела бы хорошо. Рецензирования нет, автор работает в профильной компании, упражнения с весом тела из вывода исключены.'
    }
  }
};

/* ============================================================
   Нормы ожидаемого прироста по стажу.
   Ориентир для отличия застоя от нормального замедления,
   а не норматив. Диапазоны намеренно широкие.
   ============================================================ */
const EXPERIENCE_LEVELS = {
  novice:       { id: 'novice',       label: 'До года',    monthlyGainPct: [1.5, 4.0], progressionUnit: 'от тренировки к тренировке' },
  intermediate: { id: 'intermediate', label: '1–3 года',   monthlyGainPct: [0.5, 1.5], progressionUnit: 'от недели к неделе' },
  advanced:     { id: 'advanced',     label: 'Более 3 лет', monthlyGainPct: [0.1, 0.5], progressionUnit: 'от месяца к месяцу' }
};

const GOALS = {
  strength:    { id: 'strength',    label: 'Сила' },
  hypertrophy: { id: 'hypertrophy', label: 'Гипертрофия' },
  both:        { id: 'both',        label: 'И то и другое' }
};

/* ============================================================
   Diagnostics — детерминированный поиск проблем.

   Принцип: закономерности ищет код, а не языковая модель.
   Модель получает готовый список находок с числами и объясняет их.
   Так исключается выдумывание закономерностей в шумных данных.
   ============================================================ */
const PUSH_MUSCLES = ['chest', 'delts', 'triceps'];
const PULL_MUSCLES = ['back', 'biceps'];

const SEVERITY_RANK = { high: 3, warn: 2, info: 1 };

  const daysBetween = (a, b) =>
    Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);

  function sessionsSince(sessions, now, days) {
    // days = 28 означает ровно 4 недели: сегодня и 27 дней до него.
    return sessions.filter(s => { const d = daysBetween(s.date, now); return d < days && d >= 0; });
  }

  /** Усилие подхода или NaN. Пустое поле не должно превращаться в 0 (+'' === 0). */
  const rpeOf = s => (s.rpe === '' || s.rpe === null || s.rpe === undefined || +s.rpe <= 0) ? NaN : +s.rpe;
  const isoToRu = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${m[3]}.${m[2]}.${m[1]}` : iso; };

  function collectSets(sessions) {
    const out = [];
    for (const s of sessions)
      for (const e of (s.entries || []))
        for (const st of SetRules.working(e.sets)) out.push({ ...st, date: s.date, exerciseId: e.exerciseId });
    return out;
  }

  function sumMuscles(volumeByMuscle, ids) {
    return ids.reduce((a, m) => a + (volumeByMuscle[m] || 0), 0);
  }

  /* ---------------- Правила ---------------- */

  const RULES = [

    /* Соотношение жимового и тягового объёма. */
    function pushPull(ctx) {
      const push = sumMuscles(ctx.avgVolume, PUSH_MUSCLES);
      const pull = sumMuscles(ctx.avgVolume, PULL_MUSCLES);
      if (push + pull < 6) return null;                 // слишком мало данных
      const ratio = pull > 0 ? push / pull : Infinity;
      if (ratio <= 1.7 && ratio >= 0.6) return null;
      const pushHeavy = ratio > 1.7;
      return {
        id: 'push-pull-imbalance',
        severity: 'warn',
        title: pushHeavy ? 'Жимового объёма заметно больше тягового' : 'Тягового объёма заметно больше жимового',
        detail: `За последние недели: жимовые группы ${push.toFixed(1)} дробных подходов в неделю, тяговые ${pull.toFixed(1)}. Соотношение ${ratio === Infinity ? '∞' : ratio.toFixed(2)}.`,
        numbers: { push: +push.toFixed(2), pull: +pull.toFixed(2), ratio: ratio === Infinity ? null : +ratio.toFixed(2) },
        evidenceId: 'volume-dose'
      };
    },

    /* Соотношение передней и задней поверхности бедра. */
    function quadHam(ctx) {
      const q = ctx.avgVolume.quads || 0, h = ctx.avgVolume.hams || 0;
      if (q + h < 4) return null;
      const ratio = h > 0 ? q / h : Infinity;
      if (ratio <= 2.5 && ratio >= 0.5) return null;
      return {
        id: 'quad-ham-imbalance',
        severity: 'warn',
        title: ratio > 2.5 ? 'Квадрицепс нагружен намного сильнее задней поверхности' : 'Задняя поверхность нагружена намного сильнее квадрицепса',
        detail: `Квадрицепс ${q.toFixed(1)} против ${h.toFixed(1)} дробных подходов в неделю у бицепса бедра.`,
        numbers: { quads: +q.toFixed(2), hams: +h.toFixed(2), ratio: ratio === Infinity ? null : +ratio.toFixed(2) },
        evidenceId: 'volume-dose'
      };
    },

    /* Заброшенные и недогруженные группы.
       Свёрнуты в две находки, а не в десять: россыпь однотипных
       замечаний по каждой мышце заглушала бы действительно важное. */
    function neglected(ctx) {
      const out = [];
      const dropped = [], thin = [];
      for (const m of ctx.muscles) {
        if (!(ctx.allTimeVolume[m.id] > 0)) continue;      // никогда не тренировалась — не наше дело
        const recent = ctx.avgVolume[m.id] || 0;
        if (recent === 0) dropped.push({ id: m.id, label: m.label });
        else if (recent < 4) thin.push({ id: m.id, label: m.label, sets: +recent.toFixed(1) });
      }

      if (dropped.length) out.push({
        id: 'muscles-dropped',
        severity: 'warn',
        title: dropped.length === 1
          ? `${dropped[0].label}: ни одного подхода за ${ctx.windowWeeks} нед.`
          : `${dropped.length} групп(ы) выпали из программы`,
        detail: `Раньше нагружались, сейчас недельный объём нулевой: ${dropped.map(d => d.label).join(', ')}.`,
        numbers: { muscles: dropped.map(d => d.id) },
        evidenceId: 'volume-dose'
      });

      if (thin.length) {
        thin.sort((a, b) => a.sets - b.sets);
        out.push({
          id: 'muscles-below-min',
          severity: 'info',
          title: `Ниже минимальной дозы: ${thin.length} групп(ы)`,
          detail: `${thin.map(t => `${t.label} ${t.sets}`).join(', ')} дробных подходов в неделю. Кривая отклика круче всего сразу выше ~4 подходов.`,
          numbers: { muscles: thin.map(t => ({ muscle: t.id, sets: t.sets })) },
          evidenceId: 'volume-dose'
        });
      }
      return out;
    },

    /* Усилие не заполняется — половина диагностики недоступна. */
    function noEffortData(ctx) {
      if (!ctx.recentSets.length) return null;
      const withRpe = ctx.recentSets.filter(s => Number.isFinite(rpeOf(s))).length;
      const share = withRpe / ctx.recentSets.length;
      if (share >= 0.2) return null;
      return {
        id: 'no-effort-data',
        severity: 'info',
        title: 'Усилие почти не записывается',
        detail: `Оценка усилия есть у ${withRpe} из ${ctx.recentSets.length} подходов. Без неё нельзя отличить накопленное утомление от недостатка стимула — это две противоположные причины плато с противоположными решениями.`,
        numbers: { withEffort: withRpe, total: ctx.recentSets.length, share: +share.toFixed(2) },
        evidenceId: 'autoregulation'
      };
    },

    /* Постоянная работа в отказ. */
    function alwaysFailure(ctx) {
      const rpes = ctx.recentSets.map(rpeOf).filter(Number.isFinite);
      if (rpes.length < 8) return null;
      const med = Estimator.median(rpes);
      if (med < 9.5) return null;
      return {
        id: 'always-failure',
        severity: 'warn',
        title: 'Почти каждый подход идёт в отказ',
        detail: `Медиана усилия ${med.toFixed(1)} по ${rpes.length} подходам. Близость к отказу усиливает гипертрофию умеренно, но отказ не обязателен: 1–2 повтора в запасе дают сопоставимый результат при меньшем утомлении.`,
        numbers: { medianEffort: +med.toFixed(1), sets: rpes.length },
        evidenceId: 'proximity-failure'
      };
    },

    /* Стабильно далеко от отказа при малом объёме. */
    function farFromFailure(ctx) {
      const rpes = ctx.recentSets.map(rpeOf).filter(Number.isFinite);
      if (rpes.length < 8) return null;
      const med = Estimator.median(rpes);
      const totalVol = Object.values(ctx.avgVolume).reduce((a, b) => a + b, 0);
      if (med > 6.5 || totalVol > 40) return null;
      return {
        id: 'far-from-failure',
        severity: 'warn',
        title: 'Подходы далеко от отказа при небольшом объёме',
        detail: `Медиана усилия ${med.toFixed(1)}. Малый объём в сочетании с большим запасом повторов — это недостаточный стимул с двух сторон сразу. Учти, что запас обычно недооценивают: реальный запас, скорее всего, ещё больше.`,
        numbers: { medianEffort: +med.toFixed(1), weeklySets: +totalVol.toFixed(1) },
        evidenceId: 'rir-underprediction'
      };
    },

    /* Плато при низком объёме — дефицит стимула. */
    function stallLowVolume(ctx) {
      const out = [];
      for (const st of ctx.stalls) {
        const vol = st.involvedVolume;
        if (!st.stalled || vol >= 8) continue;
        out.push({
          id: 'stall-low-volume:' + st.exerciseId,
          severity: 'high',
          title: `${st.name}: плато при низком объёме`,
          detail: `Лучший 1ПМ не растёт, а задействованные мышцы получают ${vol.toFixed(1)} дробных подходов в неделю. Наиболее вероятная причина — недостаток стимула, а не утомление.`,
          numbers: { exerciseId: st.exerciseId, weeklySets: +vol.toFixed(1), gainPct: st.gainPct === undefined ? null : +st.gainPct.toFixed(2) },
          evidenceId: 'volume-dose'
        });
      }
      return out;
    },

    /* Плато при высоком объёме и высоком усилии — утомление. */
    function stallHighFatigue(ctx) {
      const out = [];
      for (const st of ctx.stalls) {
        if (!st.stalled || st.involvedVolume < 12) continue;
        if (!(st.medianEffort >= 9)) continue;
        out.push({
          id: 'stall-fatigue:' + st.exerciseId,
          severity: 'high',
          title: `${st.name}: плато на фоне большого объёма и высокого усилия`,
          detail: `${st.involvedVolume.toFixed(1)} дробных подходов в неделю при медиане усилия ${st.medianEffort.toFixed(1)}. Картина ближе к накопленному утомлению, чем к нехватке стимула. Реактивное снижение нагрузки обосновано лучше, чем плановая разгрузка по календарю.`,
          numbers: { exerciseId: st.exerciseId, weeklySets: +st.involvedVolume.toFixed(1), medianEffort: +st.medianEffort.toFixed(1) },
          evidenceId: 'deload'
        });
      }
      return out;
    },

    /* Резкий скачок рабочего веса между сессиями. */
    function loadJump(ctx) {
      const out = [];
      for (const st of ctx.stalls) {
        const pts = st.points;
        for (let i = 1; i < pts.length; i++) {
          const prev = pts[i - 1].set.weight, cur = pts[i].set.weight;
          if (!(prev > 0)) continue;
          const jump = (cur - prev) / prev * 100;
          if (jump <= 10) continue;
          out.push({
            id: 'load-jump:' + st.exerciseId + ':' + pts[i].date,
            severity: 'info',
            title: `${st.name}: скачок веса ${jump.toFixed(0)} % за одну сессию`,
            detail: `${ctx.showW(prev)} → ${ctx.showW(cur)} (${isoToRu(pts[i].date)}). Либо опечатка при вводе, либо шаг крупнее, чем обычно выдерживает прогрессия.`,
            numbers: { exerciseId: st.exerciseId, from: prev, to: cur, jumpPct: +jump.toFixed(1), date: pts[i].date },
            evidenceId: 'progression-rate'
          });
        }
      }
      return out.slice(-3);   // только свежие
    },

    /* Темп прогресса выше правдоподобного для стажа. */
    function implausibleProgress(ctx) {
      const lvl = EXPERIENCE_LEVELS[ctx.profile.experience];
      if (!lvl) return null;
      const out = [];
      for (const st of ctx.stalls) {
        if (st.monthlyGainPct === null || st.spanDays < 21) continue;
        const ceiling = lvl.monthlyGainPct[1] * 3;
        if (st.monthlyGainPct <= ceiling) continue;
        out.push({
          id: 'implausible-progress:' + st.exerciseId,
          severity: 'info',
          title: `${st.name}: прирост ${st.monthlyGainPct.toFixed(1)} % в месяц`,
          detail: `Для стажа «${lvl.label}» ожидаемый коридор ${lvl.monthlyGainPct[0]}–${lvl.monthlyGainPct[1]} % в месяц. Такой темп стоит перепроверить: чаще это ошибка ввода или смена техники, чем реальный прирост.`,
          numbers: { exerciseId: st.exerciseId, monthlyGainPct: +st.monthlyGainPct.toFixed(1), expected: lvl.monthlyGainPct },
          evidenceId: 'progression-rate'
        });
      }
      return out;
    },

    /* Длительный перерыв. */
    function trainingGap(ctx) {
      if (!ctx.sessions.length) return null;
      const last = ctx.sessions[ctx.sessions.length - 1].date;
      const gap = daysBetween(last, ctx.now);
      if (gap <= 10) return null;
      return {
        id: 'training-gap',
        severity: 'info',
        title: `Перерыв ${gap} дней`,
        detail: `Последняя записанная сессия ${isoToRu(last)}. Либо был перерыв, либо тренировки не записывались — во втором случае весь анализ ниже построен на неполных данных.`,
        numbers: { days: gap, lastSession: last },
        evidenceId: 'progression-rate'
      };
    },

    /* График 1ПМ построен на ненадёжных точках.
       Присед исключён: он понижается в уверенности всегда по своей природе,
       и отдельное замечание об этом лишь дублировало бы бейдж уверенности. */
    function weakEstimateBasis(ctx) {
      const weakOnes = [];
      for (const st of ctx.stalls) {
        if (st.points.length < 4) continue;
        const def = ctx.exercises.find(e => e.id === st.exerciseId) || {};
        if (def.pattern === 'squat') continue;
        const weak = st.points.filter(p => p.confidence === 'unreliable').length;
        if (weak / st.points.length < 0.5) continue;
        weakOnes.push({ id: st.exerciseId, name: st.name, weak, total: st.points.length });
      }
      if (!weakOnes.length) return null;
      return {
        id: 'weak-estimate-basis',
        severity: 'info',
        title: `Оценка максимума ненадёжна: ${weakOnes.length} упражнени(й)`,
        detail: `${weakOnes.map(w => `${w.name} (${w.weak} из ${w.total} точек)`).join(', ')}. Обычно это высокие повторы или сильное расхождение формул на лёгких весах. Судить о прогрессе здесь надёжнее по фактическим вес × повторы, а не по графику.`,
        numbers: { exercises: weakOnes.map(w => ({ exerciseId: w.id, weakPoints: w.weak, totalPoints: w.total })) },
        evidenceId: 'e1rm-validity'
      };
    },

    /* Однообразный диапазон повторов. Именно info: для гипертрофии 5–30 эквивалентны. */
    function narrowRepRange(ctx) {
      const reps = ctx.recentSets.map(s => +s.reps).filter(Number.isFinite);
      if (reps.length < 15) return null;
      const min = Math.min(...reps), max = Math.max(...reps);
      if (max - min > 3) return null;
      const goal = ctx.profile.goal;
      return {
        id: 'narrow-rep-range',
        severity: 'info',
        title: `Все подходы в узком диапазоне ${min}–${max} повторов`,
        detail: goal === 'strength'
          ? 'Для силы это не проблема: тяжёлые веса действительно превосходят лёгкие.'
          : 'Для гипертрофии это не ошибка: 5–30 повторов дают эквивалентный результат при равном объёме и работе близко к отказу. Отмечено только как факт об однообразии стимула, а не как замечание.',
        numbers: { minReps: min, maxReps: max, sets: reps.length },
        evidenceId: 'rep-range'
      };
    },

    /* Весь недельный объём мышцы в одной сессии. */
    function volumeConcentration(ctx) {
      const out = [];
      for (const [muscle, info] of Object.entries(ctx.concentration)) {
        if (info.days > 1 || info.sets < 12) continue;
        const m = ctx.muscles.find(x => x.id === muscle);
        out.push({
          id: 'volume-concentration:' + muscle,
          severity: 'info',
          title: `${m ? m.label : muscle}: весь недельный объём в один день`,
          detail: `${info.sets.toFixed(1)} дробных подходов за одну сессию. Само по себе это не тормозит рост — при равном недельном объёме частота почти не влияет. Вопрос только в переносимости такой сессии.`,
          numbers: { muscle, sets: +info.sets.toFixed(1), days: info.days },
          evidenceId: 'frequency-neutral'
        });
      }
      return out;
    }
  ];

  /**
   * @param {{sessions:array, exercises:array, profile:object, unit:string, now:string, windowWeeks?:number}} input
   */
  function runDiagnostics(input) {
    const windowWeeks = input.windowWeeks || 4;
    const now = input.now;
    const sessions = (input.sessions || []).slice().sort((a, b) => a.date.localeCompare(b.date));
    const exercises = input.exercises || [];
    const profile = input.profile || {};
    const unit = input.unit || 'kg';

    const recentSessions = sessionsSince(sessions, now, windowWeeks * 7);
    const recentSets = collectSets(recentSessions);

    const weekly = VolumeAnalyzer.weeklyVolume(recentSessions, exercises);
    const weeks = Object.keys(weekly);
    // Нормируем на длину окна, а не на число недельных бакетов: 28 дней
    // почти всегда попадают в 5 понедельничных бакетов, и деление на 5
    // занижало бы недельный объём примерно на 20 %.
    const avgVolume = {};
    for (const wk of weeks)
      for (const [m, v] of Object.entries(weekly[wk])) avgVolume[m] = (avgVolume[m] || 0) + v / windowWeeks;

    const allWeekly = VolumeAnalyzer.weeklyVolume(sessions, exercises);
    const allTimeVolume = {};
    for (const wk of Object.keys(allWeekly))
      for (const [m, v] of Object.entries(allWeekly[wk])) allTimeVolume[m] = (allTimeVolume[m] || 0) + v;

    // На сколько разных дней в последней неделе распределён объём каждой мышцы.
    const concentration = {};
    if (weeks.length) {
      const lastWeek = weeks.sort()[weeks.length - 1];
      const inWeek = recentSessions.filter(s => VolumeAnalyzer.weekStart(s.date) === lastWeek);
      for (const s of inWeek) {
        const perDay = VolumeAnalyzer.weeklyVolume([s], exercises)[VolumeAnalyzer.weekStart(s.date)] || {};
        for (const [m, v] of Object.entries(perDay)) {
          concentration[m] = concentration[m] || { sets: 0, days: 0 };
          concentration[m].sets += v;
          concentration[m].days += 1;
        }
      }
    }

    // Сводка по каждому упражнению, где есть чем мерить прогресс.
    const stalls = [];
    const seen = new Set(sessions.flatMap(s => (s.entries || []).map(e => e.exerciseId)));
    for (const exId of seen) {
      const def = exercises.find(e => e.id === exId);
      if (!def || def.estimable === false) continue;
      // Веса в хранилище всегда в килограммах; unit влияет только на подписи.
      const points = StallDetector.series(sessions, exId, def, 'kg');
      if (points.length < 2) continue;
      const verdict = StallDetector.isStalled(points);
      const involved = Object.keys(def.contributions || {});
      const involvedVolume = involved.length ? Math.max(...involved.map(m => avgVolume[m] || 0)) : 0;
      const effs = collectSets(sessions.filter(s => (s.entries || []).some(e => e.exerciseId === exId)))
        .filter(s => s.exerciseId === exId).map(rpeOf).filter(Number.isFinite);
      const spanDays = daysBetween(points[0].date, points[points.length - 1].date);
      const first = points[0].point, last = points[points.length - 1].point;
      const monthlyGainPct = spanDays >= 14 && first > 0
        ? ((last - first) / first * 100) / (spanDays / 30.44)
        : null;
      stalls.push({
        exerciseId: exId, name: def.name, points, spanDays, monthlyGainPct,
        stalled: verdict.stalled, gainPct: verdict.gainPct, reason: verdict.reason,
        involvedVolume,
        medianEffort: effs.length ? Estimator.median(effs) : null
      });
    }

    const ctx = {
      sessions, exercises, profile, unit, now, windowWeeks,
      muscles: MUSCLES, recentSets, avgVolume, allTimeVolume, concentration, stalls,
      showW: kg => `${+fromKg(kg, unit).toFixed(1)} ${unit === 'lb' ? 'фн' : 'кг'}`
    };

    const findings = [];
    const errors = [];
    for (const rule of RULES) {
      try {
        const r = rule(ctx);
        if (r) findings.push(...[].concat(r));
      } catch (e) {
        // Сломанное правило не должно молча исчезать из выдачи: сообщаем наверх.
        errors.push({ rule: rule.name || 'anonymous', message: (e && e.message) || String(e) });
      }
    }
    findings.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
    return { findings, context: ctx, errors };
  }

/** Детерминированный движок диагностики: правила — чистые функции над срезом. */
class Diagnostics {}
Diagnostics.RULES = RULES;
Diagnostics.daysBetween = daysBetween;
Diagnostics.PUSH_MUSCLES = PUSH_MUSCLES;
Diagnostics.PULL_MUSCLES = PULL_MUSCLES;
Diagnostics.run = runDiagnostics;

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { EVIDENCE, EXPERIENCE_LEVELS, GOALS, Diagnostics, PUSH_MUSCLES, PULL_MUSCLES };
}
