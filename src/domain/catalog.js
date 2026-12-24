/* ============================================================
   Каталог упражнений и таксономия мышечных групп.
   Чистые данные без побочных эффектов: используются доменом,
   хранилищем и интерфейсом.
   ============================================================ */
/* ---------- Таксономия мышечных групп ---------- */
const MUSCLES = [
  { id: 'chest',   label: 'Грудь' },
  { id: 'back',    label: 'Спина' },
  { id: 'delts',   label: 'Дельты' },
  { id: 'biceps',  label: 'Бицепс' },
  { id: 'triceps', label: 'Трицепс' },
  { id: 'quads',   label: 'Квадрицепс' },
  { id: 'hams',    label: 'Бицепс бедра' },
  { id: 'glutes',  label: 'Ягодицы' },
  { id: 'calves',  label: 'Икры' },
  { id: 'core',    label: 'Кор' }
];

/* Дробные вклады: 1.0 — прямая работа (основной движитель),
   0.5 — косвенная (синергист). Повторяет метод дробного подсчёта
   подходов из мета-регрессии «доза — ответ» 2024 года. */
const G = { legs: 'Ноги', chest: 'Грудь', back: 'Спина', delts: 'Плечи', arms: 'Руки', core: 'Кор и икры' };

const SEED_EXERCISES = [
  /* ---------- Ноги: присед и разгибатели ---------- */
  { id: 'back-squat',      group: G.legs,  name: 'Присед со штангой',            pattern: 'squat',           contributions: { quads: 1.0, glutes: 0.5, hams: 0.5, core: 0.5 } },
  { id: 'front-squat',     group: G.legs,  name: 'Фронтальный присед',           pattern: 'squat',           contributions: { quads: 1.0, glutes: 0.5, core: 0.5 } },
  { id: 'goblet-squat',    group: G.legs,  name: 'Присед с гантелью у груди',    pattern: 'squat',           contributions: { quads: 1.0, glutes: 0.5, core: 0.5 } },
  { id: 'hack-squat',      group: G.legs,  name: 'Гакк-присед',                  pattern: 'squat',           contributions: { quads: 1.0, glutes: 0.5 } },
  { id: 'bulgarian-split', bodyweight: true, group: G.legs,  name: 'Болгарский сплит-присед',      pattern: 'squat',           contributions: { quads: 1.0, glutes: 1.0, hams: 0.5 } },
  { id: 'lunge', bodyweight: true,           group: G.legs,  name: 'Выпады',                       pattern: 'squat',           contributions: { quads: 1.0, glutes: 1.0, hams: 0.5 } },
  { id: 'leg-press',       group: G.legs,  name: 'Жим ногами',                   pattern: 'leg-press',       contributions: { quads: 1.0, glutes: 0.5 } },
  { id: 'leg-extension',   group: G.legs,  name: 'Разгибание ног в тренажёре',   pattern: 'isolation',       contributions: { quads: 1.0 } },

  /* ---------- Ноги: тазобедренный шарнир ---------- */
  { id: 'deadlift',        group: G.legs,  name: 'Становая тяга',                pattern: 'hinge',           contributions: { hams: 1.0, glutes: 1.0, back: 0.5, core: 0.5 } },
  { id: 'sumo-deadlift',   group: G.legs,  name: 'Становая тяга сумо',           pattern: 'hinge',           contributions: { glutes: 1.0, quads: 0.5, hams: 0.5, back: 0.5 } },
  { id: 'trap-bar',        group: G.legs,  name: 'Становая в трэп-грифе',        pattern: 'hinge',           contributions: { quads: 1.0, glutes: 1.0, back: 0.5 } },
  { id: 'rdl',             group: G.legs,  name: 'Румынская тяга',               pattern: 'hinge',           contributions: { hams: 1.0, glutes: 0.5, back: 0.5 } },
  { id: 'good-morning',    group: G.legs,  name: 'Наклоны со штангой',           pattern: 'hinge',           contributions: { hams: 1.0, glutes: 0.5, back: 0.5, core: 0.5 } },
  { id: 'hip-thrust',      group: G.legs,  name: 'Ягодичный мост со штангой',    pattern: 'hinge',           contributions: { glutes: 1.0, hams: 0.5 } },
  { id: 'back-extension', bodyweight: true,  group: G.legs,  name: 'Гиперэкстензия',               pattern: 'hinge',           contributions: { back: 1.0, glutes: 0.5, hams: 0.5 } },
  { id: 'leg-curl',        group: G.legs,  name: 'Сгибание ног в тренажёре',     pattern: 'isolation',       contributions: { hams: 1.0 } },
  { id: 'nordic-curl', bodyweight: true,     group: G.legs,  name: 'Нордические сгибания',         pattern: 'isolation',       contributions: { hams: 1.0 } },

  /* ---------- Грудь ---------- */
  { id: 'bench',           group: G.chest, name: 'Жим лёжа',                     pattern: 'horizontal-push', contributions: { chest: 1.0, triceps: 0.5, delts: 0.5 } },
  { id: 'incline-bench',   group: G.chest, name: 'Жим на наклонной',             pattern: 'horizontal-push', contributions: { chest: 1.0, delts: 0.5, triceps: 0.5 } },
  { id: 'decline-bench',   group: G.chest, name: 'Жим на обратном наклоне',      pattern: 'horizontal-push', contributions: { chest: 1.0, triceps: 0.5 } },
  { id: 'db-bench',        group: G.chest, name: 'Жим гантелей лёжа',            pattern: 'horizontal-push', contributions: { chest: 1.0, triceps: 0.5, delts: 0.5 } },
  { id: 'db-incline',      group: G.chest, name: 'Жим гантелей на наклонной',    pattern: 'horizontal-push', contributions: { chest: 1.0, delts: 0.5, triceps: 0.5 } },
  { id: 'dip', bodyweight: true,             group: G.chest, name: 'Отжимания на брусьях',         pattern: 'horizontal-push', contributions: { chest: 1.0, triceps: 1.0, delts: 0.5 } },
  { id: 'pushup', bodyweight: true,          group: G.chest, name: 'Отжимания от пола',            pattern: 'horizontal-push', contributions: { chest: 1.0, triceps: 0.5, delts: 0.5, core: 0.5 } },
  { id: 'cable-fly',       group: G.chest, name: 'Сведения в кроссовере',        pattern: 'isolation',       contributions: { chest: 1.0 } },
  { id: 'machine-fly',     group: G.chest, name: 'Сведения в тренажёре',         pattern: 'isolation',       contributions: { chest: 1.0 } },

  /* ---------- Спина ---------- */
  { id: 'barbell-row',     group: G.back,  name: 'Тяга штанги в наклоне',        pattern: 'horizontal-pull', contributions: { back: 1.0, biceps: 0.5, delts: 0.5 } },
  { id: 'pendlay-row',     group: G.back,  name: 'Тяга Пендлея',                 pattern: 'horizontal-pull', contributions: { back: 1.0, biceps: 0.5, delts: 0.5 } },
  { id: 'db-row',          group: G.back,  name: 'Тяга гантели в наклоне',       pattern: 'horizontal-pull', contributions: { back: 1.0, biceps: 0.5 } },
  { id: 'chest-supported', group: G.back,  name: 'Тяга лёжа на наклонной',       pattern: 'horizontal-pull', contributions: { back: 1.0, biceps: 0.5 } },
  { id: 'cable-row',       group: G.back,  name: 'Тяга нижнего блока',           pattern: 'horizontal-pull', contributions: { back: 1.0, biceps: 0.5, delts: 0.5 } },
  { id: 'pullup', bodyweight: true,          group: G.back,  name: 'Подтягивания',                 pattern: 'vertical-pull',   contributions: { back: 1.0, biceps: 0.5 } },
  { id: 'chinup', bodyweight: true,          group: G.back,  name: 'Подтягивания обратным хватом', pattern: 'vertical-pull',   contributions: { back: 1.0, biceps: 1.0 } },
  { id: 'lat-pulldown',    group: G.back,  name: 'Тяга верхнего блока',          pattern: 'vertical-pull',   contributions: { back: 1.0, biceps: 0.5 } },
  { id: 'pullover',        group: G.back,  name: 'Пуловер на блоке',             pattern: 'isolation',       contributions: { back: 1.0 } },
  { id: 'shrug',           group: G.back,  name: 'Шраги',                        pattern: 'isolation',       contributions: { back: 1.0 } },

  /* ---------- Плечи ---------- */
  { id: 'ohp',             group: G.delts, name: 'Жим стоя',                     pattern: 'vertical-push',   contributions: { delts: 1.0, triceps: 0.5, core: 0.5 } },
  { id: 'db-shoulder',     group: G.delts, name: 'Жим гантелей сидя',            pattern: 'vertical-push',   contributions: { delts: 1.0, triceps: 0.5 } },
  { id: 'push-press',      group: G.delts, name: 'Швунг жимовой',                pattern: 'vertical-push',   contributions: { delts: 1.0, triceps: 0.5, quads: 0.5, core: 0.5 } },
  { id: 'arnold-press',    group: G.delts, name: 'Жим Арнольда',                 pattern: 'vertical-push',   contributions: { delts: 1.0, triceps: 0.5 } },
  { id: 'lateral-raise',   group: G.delts, name: 'Разведения в стороны',         pattern: 'isolation',       contributions: { delts: 1.0 } },
  { id: 'rear-delt-fly',   group: G.delts, name: 'Разведения в наклоне',         pattern: 'isolation',       contributions: { delts: 1.0, back: 0.5 } },
  { id: 'face-pull',       group: G.delts, name: 'Тяга к лицу',                  pattern: 'isolation',       contributions: { delts: 1.0, back: 0.5 } },
  { id: 'upright-row',     group: G.delts, name: 'Тяга к подбородку',            pattern: 'isolation',       contributions: { delts: 1.0, biceps: 0.5 } },

  /* ---------- Руки ---------- */
  { id: 'curl',            group: G.arms,  name: 'Подъём штанги на бицепс',      pattern: 'isolation',       contributions: { biceps: 1.0 } },
  { id: 'db-curl',         group: G.arms,  name: 'Подъём гантелей на бицепс',    pattern: 'isolation',       contributions: { biceps: 1.0 } },
  { id: 'hammer-curl',     group: G.arms,  name: 'Молотковые сгибания',          pattern: 'isolation',       contributions: { biceps: 1.0 } },
  { id: 'preacher-curl',   group: G.arms,  name: 'Сгибания на скамье Скотта',    pattern: 'isolation',       contributions: { biceps: 1.0 } },
  { id: 'close-grip-bench',group: G.arms,  name: 'Жим узким хватом',             pattern: 'horizontal-push', contributions: { triceps: 1.0, chest: 0.5, delts: 0.5 } },
  { id: 'skullcrusher',    group: G.arms,  name: 'Французский жим лёжа',         pattern: 'isolation',       contributions: { triceps: 1.0 } },
  { id: 'overhead-ext',    group: G.arms,  name: 'Разгибание из-за головы',      pattern: 'isolation',       contributions: { triceps: 1.0 } },
  { id: 'pushdown',        group: G.arms,  name: 'Разгибания на блоке',          pattern: 'isolation',       contributions: { triceps: 1.0 } },

  /* ---------- Кор и икры ---------- */
  { id: 'calf-raise',      group: G.core,  name: 'Подъём на носки стоя',         pattern: 'isolation',       contributions: { calves: 1.0 } },
  { id: 'seated-calf',     group: G.core,  name: 'Подъём на носки сидя',         pattern: 'isolation',       contributions: { calves: 1.0 } },
  { id: 'hanging-leg', bodyweight: true,     group: G.core,  name: 'Подъём ног в висе',            pattern: 'isolation',       contributions: { core: 1.0 } },
  { id: 'cable-crunch',    group: G.core,  name: 'Скручивания на блоке',         pattern: 'isolation',       contributions: { core: 1.0 } },
  { id: 'ab-wheel', bodyweight: true,        group: G.core,  name: 'Ролик для пресса',             pattern: 'isolation',       contributions: { core: 1.0 } },
  { id: 'plank', estimable: false,           group: G.core,  name: 'Планка',                       pattern: 'isolation',       contributions: { core: 1.0 } }
];

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { MUSCLES, SEED_EXERCISES };
}
