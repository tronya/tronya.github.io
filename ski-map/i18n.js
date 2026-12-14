// Interface language: Ukrainian or English. English text is the key; UK holds the Ukrainian for it.
// T('Lifts') → 'Підйомники'; T('{n} m', { n: 5 }) fills in values; TN(n, 'lift') picks the right plural.
// The choice is kept per browser; the first visit follows the browser's language.

const KEY = 'ski-map:lang';
export const LANGS = ['uk', 'en'];
let saved = null;
try { saved = localStorage.getItem(KEY); } catch {}
export const LANG = LANGS.includes(saved) ? saved : /^(uk|ru|be)\b/i.test(navigator.language || '') ? 'uk' : 'en';
document.documentElement.lang = LANG;

const UK = {
  // header, menu, settings
  'Ski Map': 'Лижна мапа',
  'Live ·': 'Наживо ·',
  'Menu': 'Меню',
  'Close': 'Закрити',
  'Resort': 'Курорт',
  'Settings': 'Налаштування',
  'Language': 'Мова',
  'Theme': 'Тема',
  'Light': 'Світла',
  'Dark': 'Темна',
  'System': 'Як у системі',
  'Map lighting': 'Освітлення мапи',
  'By the sun': 'За сонцем',
  'Day': 'День',
  'Night': 'Ніч',
  'Snow': 'Сніг',
  'By the weather': 'За погодою',
  'On': 'Увімк.',
  'Off': 'Вимк.',
  'On the map': 'На мапі',
  '3D lifts': '3D-підйомники',
  'Pylons, cables and chairs': 'Опори, троси й крісла',
  'Buildings': 'Будинки',
  '3D buildings from OpenStreetMap': '3D-будинки з OpenStreetMap',
  'Trees and decorations': 'Ялинки й прикраси',
  'Spruces, garlands, sky, chimney smoke': 'Ялинки, гірлянди, небо, дим із димарів',
  'Orbit camera': 'Камера по колу',
  'Slowly turn around the resort': 'Повільно обертатися довкола курорту',
  'About this resort': 'Про курорт',
  'All projects': 'Усі проєкти',
  'Weather now at the resort (Open-Meteo)': 'Погода зараз на курорті (Open-Meteo)',
  // controls
  'Toggle 3D terrain': 'Рельєф 3D',
  'Where am I': 'Де я',
  'My route': 'Мій маршрут',
  'My day: record your track, runs and vertical': 'Мій день: запис треку, спусків і перепаду',
  'Reset view': 'Повернути вигляд',
  'About this resort: passes, webcams, links': 'Про курорт: ски-паси, вебкамери, посилання',
  // resorts
  Bukovel: 'Буковель',
  Drahobrat: 'Драгобрат',
  GORO: 'GORO',
  Plai: 'Плай',
  Pylypets: 'Пилипець',
  'Ski passes & prices': 'Ски-паси й ціни',
  'Live webcams': 'Вебкамери наживо',
  'Official website': 'Офіційний сайт',
  'Snow forecast': 'Прогноз снігу',
  'About the project': 'Про проєкт',
  'Lifts here belong to several hotels and operators, so there is no single official site or ski pass.': 'Підйомники тут належать різним готелям і власникам, тому єдиного сайту чи ски-паса немає.',
  'GORO Mountain Resort is under construction. The map shows what OpenStreetMap has today.': 'GORO Mountain Resort ще будується. Мапа показує те, що є в OpenStreetMap зараз.',
  'Being built on the old Zakhar Berkut slopes near Slavske. No ski passes on sale yet.': 'Будується на старих схилах «Захар Беркут» біля Славського. Ски-паси ще не продають.',
  Centre: 'Центр',
  'Hora Dovha': 'Гора Довга',
  'Parking №1': 'Паркінг №1',
  'Parking №2': 'Паркінг №2',
  'Lift 5, top station': 'Підйомник 5, верхня станція',
  'Lake of Youth': 'Озеро Молодості',
  // difficulty
  Novice: 'Навчальна',
  Easy: 'Легка',
  Intermediate: 'Середня',
  Advanced: 'Складна',
  Expert: 'Експертна',
  Freeride: 'Фрірайд',
  Other: 'Інша',
  'Novice runs': 'Навчальні траси',
  'Easy runs': 'Легкі траси',
  'Intermediate runs': 'Середні траси',
  'Advanced runs': 'Складні траси',
  'Other runs': 'Інші траси',
  'Lifts': 'Підйомники',
  'Hardest runs to use': 'Найскладніші траси в маршруті',
  // map, popups
  'Map unavailable: {msg}': 'Мапа недоступна: {msg}',
  'Mapbox GL JS did not load.': 'Mapbox GL JS не завантажився.',
  'No Mapbox token. Set MAPBOX_TOKEN in .env (locally) or in the repo Actions secrets.': 'Немає токена Mapbox. Задай MAPBOX_TOKEN у .env (локально) або в секретах Actions.',
  'WebGL is not available in this browser.': 'Цей браузер не підтримує WebGL.',
  'Mapbox refused the token. Check that it is valid and allowed for this URL.': 'Mapbox не прийняв токен. Перевір, що він дійсний і дозволений для цієї адреси.',
  'Run {n}': 'Траса {n}',
  'Lift {n}': 'Підйомник {n}',
  'lit at night': 'освітлена вночі',
  Grooming: 'Ратрак',
  'Segment length': 'Довжина ділянки',
  Length: 'Довжина',
  Capacity: 'Пропускна здатність',
  '{n} people/h': '{n} осіб/год',
  Seats: 'Місць',
  Elevation: 'Висота',
  'zoom in to load': 'наблизь, щоб завантажити',
  'Top / bottom': 'Верх / низ',
  Vertical: 'Перепад',
  '{n}% avg': 'у сер. {n}%',
  gondola: 'гондола',
  'chair lift': 'крісельний',
  'mixed lift': 'комбінований',
  'drag lift': 'бугельний',
  't-bar': 'бугель',
  platter: 'тарілка',
  'magic carpet': 'траволатор',
  'rope tow': 'канатний буксир',
  '☾ {n} run segments lit for night skiing': '☾ {n} ділянок трас освітлено для вечірнього катання',
  'No runs marked as lit in OpenStreetMap': 'В OpenStreetMap немає трас з освітленням',
  'Could not load pistes: {msg}': 'Не вдалося завантажити траси: {msg}',
  // weather
  '{n} m/s': '{n} м/с',
  '{n} cm base': 'база {n} см',
  '+{n} cm new': '+{n} см свіжого',
  Today: 'Сьогодні',
  'wind {n} m/s': 'вітер {n} м/с',
  'Forecast unavailable.': 'Прогноз недоступний.',
  'Snow: follows the weather (snowing now)': 'Сніг: за погодою (зараз іде)',
  'Snow: follows the weather (not snowing now)': 'Сніг: за погодою (зараз не йде)',
  'Snow: always on': 'Сніг: завжди',
  'Snow: off': 'Сніг: вимкнено',
  // toasts
  'Location is blocked for this site. Allow it in the browser settings.': 'Геолокацію для цього сайту заблоковано. Дозволь її в налаштуваннях браузера.',
  'Could not get your location.': 'Не вдалося визначити, де ти.',
  'The map ran out of memory and is reloading…': 'Мапі забракло пам’яті, перезавантажуємо…',
  'Slow device ({n} fps): decorations and 3D buildings off. Turn them back on in the menu.': 'Пристрій не встигає ({n} к/с): прикраси й 3D-будинки вимкнено. Увімкнути знову можна в меню.',
  'Happy New Year! 🎆': 'З Новим роком! 🎆',
  // resort card
  'Runs in OpenStreetMap': 'Траси в OpenStreetMap',
  'Night skiing': 'Вечірнє катання',
  '{n} lit segments': '{n} освітлених ділянок',
  'none marked': 'не позначено',
  Now: 'Зараз',
  'wind': 'вітер',
  'Snow base': 'Сніжна база',
  '{n} cm': '{n} см',
  'Runs and lifts: OpenStreetMap. Weather: Open-Meteo. There is no open source for lift status or queues, so the map does not show them.': 'Траси й підйомники: OpenStreetMap. Погода: Open-Meteo. Відкритих даних про роботу підйомників і черги немає, тож мапа їх не показує.',
  // route
  From: 'Звідки',
  To: 'Куди',
  '📍 Where I am now': '📍 Де я зараз',
  'A point I tap on the map': 'Точка, яку я торкну на мапі',
  'Choose where to go…': 'Обери, куди їхати…',
  Places: 'Місця',
  'Runs (start of the run)': 'Траси (старт траси)',
  '{name} (bottom of lift {n})': '{name} (низ підйомника {n})',
  '{name} (top of lift {n})': '{name} (верх підйомника {n})',
  'This browser cannot share your location. Tap where you start.': 'Цей браузер не ділиться місцезнаходженням. Торкнись, звідки починаєш.',
  'Location is blocked for this site. Tap where you start.': 'Геолокацію заблоковано. Торкнись, звідки починаєш.',
  'Could not get your location. Tap where you start.': 'Не вдалося визначити, де ти. Торкнись, звідки починаєш.',
  'Loading runs…': 'Завантажую траси…',
  'Finding where you are…': 'Шукаю, де ти…',
  'Tap where you start.': 'Торкнись, звідки починаєш.',
  'Choose where to go.': 'Обери, куди їхати.',
  'Now tap where you want to get to.': 'Тепер торкнись, куди хочеш дістатися.',
  'That run is not connected to the lifts in OpenStreetMap.': 'В OpenStreetMap ця траса не з\'єднана з підйомниками.',
  'No connected way there on {level} runs or easier. Try a harder level. OpenStreetMap may also be missing a link.': 'Туди немає шляху трасами рівня «{level}» і легшими. Спробуй складніший рівень. Можливо, в OpenStreetMap бракує зв\'язку.',
  'From you to the nearest run or lift': 'Від тебе до найближчої траси чи підйомника',
  'To the nearest run or lift': 'До найближчої траси чи підйомника',
  Walk: 'Пішки',
  Lift: 'Підйомник',
  '{level} run': '{level} траса',
  'To {name}': 'До: {name}',
  'You are at {name}': 'Ти на місці: {name}',
  'the start of run {n}': 'старт траси {n}',
  'the point you tapped': 'точка на мапі',
  'You are {d} from the nearest run or lift. That part is a straight line, not a road.': 'До найближчої траси чи підйомника {d}. Ця частина — пряма лінія, а не дорога.',
  'New route': 'Новий маршрут',
  // sheet
  'Forecast, lifts and runs': 'Прогноз, підйомники й траси',
  'Resort details': 'Про курорт',
  Forecast: 'Прогноз',
  Runs: 'Траси',
  Webcams: 'Вебкамери',
  'on map': 'на мапі',
  "All webcams on {name}'s site": 'Усі вебкамери на сайті курорту',
  'No webcams known for {name}.': 'Вебкамер для цього курорту не знаю.',
  "Numbers with # are the map's own: OpenStreetMap has no number for those runs.": 'Номери з # дала мапа: в OpenStreetMap у цих трас номера немає.',
  'No runs in OpenStreetMap.': 'В OpenStreetMap немає трас.',
  'Webcam: {name}': 'Вебкамера: {name}',
  'Webcam snapshot': 'Знімок вебкамери',
  "Watch live on {name}'s site ↗": 'Дивитися наживо на сайті курорту ↗',
  // my day
  'My day': 'Мій день',
  Recording: 'Запис',
  ' a simulated day': ' (імітація дня)',
  Paused: 'Пауза',
  'Press Start when you get to the slope.': 'Натисни «Старт», коли будеш на схилі.',
  downhill: 'вниз',
  vertical: 'перепад',
  'top speed': 'макс. швидкість',
  'on the slope': 'на схилі',
  Start: 'Старт',
  Pause: 'Пауза',
  Resume: 'Продовжити',
  'Back to today': 'До сьогодні',
  'Show track': 'Показати трек',
  Delete: 'Видалити',
  'Tap again to delete': 'Торкнись ще раз, щоб видалити',
  'Keep this page open: the screen stays on while recording, and a locked phone stops the GPS.': 'Не закривай сторінку: під час запису екран не гасне, а на заблокованому телефоні GPS зупиняється.',
  Days: 'Дні',
  'Elevation through the day': 'Висота протягом дня',
  'This browser has no GPS access.': 'Цей браузер не має доступу до GPS.',
  'Waiting for GPS…': 'Чекаю на GPS…',
  'The resort is still loading. Try again in a moment.': 'Курорт ще завантажується. Спробуй за мить.',
  '{h} h {m} min': '{h} год {m} хв',
  '{m} min': '{m} хв',
  '{n} km': '{n} км',
  '{n} m': '{n} м',
  'km/h': 'км/год',
};

// Ukrainian plurals: 1 підйомник, 2–4 підйомники, 5+ підйомників.
const NOUNS = {
  lift: ['lift', 'lifts', 'підйомник', 'підйомники', 'підйомників'],
  run: ['run', 'runs', 'траса', 'траси', 'трас'],
  webcam: ['webcam', 'webcams', 'вебкамера', 'вебкамери', 'вебкамер'],
  day: ['day', 'days', 'день', 'дні', 'днів'],
};

export function T(en, vars) {
  let s = LANG === 'uk' && UK[en] != null ? UK[en] : en;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  return s;
}
// The noun alone for a count: TN(3, 'lift') → 'lifts' / 'підйомники'.
export function TN(n, noun) {
  const w = NOUNS[noun];
  if (LANG !== 'uk') return n === 1 ? w[0] : w[1];
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? w[4] : b === 1 ? w[2] : b >= 2 && b <= 4 ? w[3] : w[4];
}
// Locale for dates and number formats.
export const LOCALE = LANG === 'uk' ? 'uk-UA' : 'en-GB';

export function setLang(l) {
  try { localStorage.setItem(KEY, l); } catch {}
  location.reload(); // simplest way to redraw every text, including what the map already shows
}

// Static texts in index.html: data-i18n (text), data-i18n-title (title), data-i18n-aria (aria-label), data-i18n-label.
export function translateDom(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = T(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = T(el.dataset.i18nTitle);
  for (const el of root.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', T(el.dataset.i18nAria));
}
