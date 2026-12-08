/* seo.js - search-engine optimisation layer.
   - /uz/  /ru/  /en/            the app itself, with proper title, description, canonical, hreflang, Open Graph, JSON-LD
   - /{lang}/<slug>              real content pages (visible HTML, no JavaScript needed): quiz, Marvel & DC, play with friends, news list
   - /{lang}/<news slug>/<id>    one page per news story
   - /robots.txt, /sitemap.xml   generated; images get long cache headers; text is gzip-compressed when the 'compression' package is installed
   The content pages link into the app with  /<lang>/#quiz  etc. (the app opens that section in that language). */
import fs from 'fs';
import path from 'path';

const LANGS = ['uz', 'ru', 'en'];
const HL = { uz: 'uz-UZ', ru: 'ru-RU', en: 'en' };
const SLUG = {
  home: { uz: '', ru: '', en: '' },
  news: { uz: 'kino-yangiliklari', ru: 'novosti-kino', en: 'movie-news' },
  quiz: { uz: 'kino-viktorina', ru: 'kinoviktorina', en: 'movie-quiz' },
  marvel: { uz: 'marvel-quiz', ru: 'marvel-viktorina', en: 'marvel-dc-quiz' },
  live: { uz: 'dostlar-bilan-oynash', ru: 'igra-s-druzyami', en: 'play-with-friends' },
};
const APP_VIEW = { quiz: 'quiz', marvel: 'quiz', live: 'lobby', news: 'news' };
const NAME = { news: { uz: 'Yangiliklar', ru: 'Новости', en: 'News' }, quiz: { uz: 'Kino viktorina', ru: 'Киновикторина', en: 'Movie quiz' }, marvel: { uz: 'Marvel va DC', ru: 'Marvel и DC', en: 'Marvel & DC' }, live: { uz: 'Do‘stlar bilan', ru: 'С друзьями', en: 'With friends' } };
const OPEN = { uz: 'KinoQuiz ni ochish', ru: 'Открыть KinoQuiz', en: 'Open KinoQuiz' };

const HOME = {
  uz: { title: 'KinoQuiz — kino viktorina, film testi va kino yangiliklari', desc: 'O‘zbek tilida kino viktorinalari: Marvel va DC testlari, film savollari, do‘stlar bilan jonli o‘yin va har kungi kino yangiliklari. Hoziroq o‘ynab ko‘ring!' },
  ru: { title: 'KinoQuiz — киновикторина, тесты по фильмам и новости кино', desc: 'Киновикторины на узбекском, русском и английском: тесты по Marvel и DC, вопросы о фильмах, онлайн-игра с друзьями и ежедневные новости кино. Попробуйте прямо сейчас!' },
  en: { title: 'KinoQuiz — movie quiz, film trivia and cinema news', desc: 'Movie quizzes and film trivia in Uzbek, Russian and English: Marvel and DC tests, live games with friends and daily cinema news. Try it now!' },
};

const PAGES = {
  quiz: {
    uz: { title: 'Kino viktorina o‘zbek tilida — film savollari va testlar | KinoQuiz', desc: 'Filmlar bo‘yicha viktorina: yetti bosqich, rasm va video ishoralar, kino musiqasi, aktyorlar, iqtiboslar. Yakka yoki do‘stlar bilan o‘ynang.', h1: 'Kino viktorina: filmlar bo‘yicha bilimingizni sinang',
      p: ['KinoQuiz — kino viktorinalari to‘plami. Har bir to‘plam yetti bosqichdan iborat: qiziqarli savollar, rasm va video ishoralar, kino musiqasi, aktyorlar, qahramon va narsani topish, iqtiboslar va video lavha.', 'Har savolga uch urinish beriladi, to‘g‘ri javob oxirigacha sir saqlanadi. O‘zingiz yakka o‘ynang yoki do‘stlaringiz bilan jonli xonada bellashing. Viktorina studiyasida o‘z to‘plamingizni ham yaratishingiz mumkin.'],
      faq: [['Viktorinalar qaysi tillarda?', 'Sayt interfeysi o‘zbek, rus va ingliz tillarida ishlaydi.'], ['Do‘stlar bilan o‘ynash mumkinmi?', 'Ha. Xona yarating, kodni do‘stingizga yuboring: hamma o‘z telefonida o‘ynaydi.'], ['O‘z viktorinamni yarata olamanmi?', 'Ha, “Viktorina studiyasi” bo‘limida savollar, rasm va video qo‘shib to‘plam yaratasiz.']], cta: 'Viktorinani boshlash' },
    ru: { title: 'Киновикторина на русском — вопросы и тесты о фильмах | KinoQuiz', desc: 'Викторина о кино: семь раундов, подсказки-картинки и видео, музыка из фильмов, актёры, цитаты. Играйте один или с друзьями.', h1: 'Киновикторина: проверьте, как хорошо вы знаете фильмы',
      p: ['KinoQuiz — сборник киновикторин. В каждой подборке семь раундов: разминка, картинки и видео, музыка из фильмов, актёры, персонаж и предмет, цитаты и видеофрагмент.', 'На каждый вопрос даётся три попытки, а правильный ответ остаётся секретом. Играйте в одиночку или соревнуйтесь с друзьями в живой комнате. В студии викторин можно создать собственную подборку.'],
      faq: [['На каких языках работает сайт?', 'Интерфейс доступен на узбекском, русском и английском.'], ['Можно ли играть с друзьями?', 'Да. Создайте комнату и отправьте код другу: каждый играет на своём телефоне.'], ['Можно ли создать свою викторину?', 'Да, в разделе «Студия викторин» добавляйте вопросы, картинки и видео.']], cta: 'Начать викторину' },
    en: { title: 'Movie quiz and film trivia in Uzbek, Russian and English | KinoQuiz', desc: 'Film trivia in seven rounds: picture and video clues, movie music, actors, quotes. Play solo or with friends.', h1: 'Movie quiz: test how well you know film',
      p: ['KinoQuiz is a collection of movie quizzes. Every collection has seven rounds: a warm-up, picture and video clues, movie music, actors, find the character and object, quotes and a video clip.', 'Each question gives you three tries and the correct answer stays a secret. Play alone or compete with friends in a live room. In the Quiz studio you can build your own collection.'],
      faq: [['Which languages does the site support?', 'The interface works in Uzbek, Russian and English.'], ['Can I play with friends?', 'Yes. Create a room and send the code to a friend: everyone plays on their own phone.'], ['Can I make my own quiz?', 'Yes, the Quiz studio lets you add questions, pictures and videos.']], cta: 'Start the quiz' },
  },
  marvel: {
    uz: { title: 'Marvel quiz va DC yangiliklari — kino testlari | KinoQuiz', desc: 'Marvel va DC dunyosi: kino yangiliklari o‘zbek va rus tillarida, qahramonlar haqida savollar va do‘stlar bilan viktorina.', h1: 'Marvel va DC: yangiliklar va viktorina',
      p: ['Marvel Studios va DC Studios yangiliklari KinoQuiz da alohida bo‘limda to‘planadi va avtomatik tarjima qilinadi. Har bir yangilikda asl manbaga havola bor.', 'Qahramonlar, aktyorlar va filmlar haqidagi savollar bilan bilimingizni sinang yoki Viktorina studiyasida o‘zingiz Marvel yoki DC mavzusida to‘plam yarating.'],
      faq: [['Marvel va DC yangiliklari qayerdan olinadi?', 'Yirik kino nashrlarining ochiq lentalaridan: sarlavha va qisqa mazmuni tarjima qilinadi, to‘liq maqola manbada qoladi.'], ['Yangiliklar qanday tillarda?', 'O‘zbek, rus va ingliz tillarida.']], cta: 'Yangiliklarni ochish' },
    ru: { title: 'Marvel и DC: новости кино и викторины | KinoQuiz', desc: 'Мир Marvel и DC: новости кино на русском и узбекском, вопросы о персонажах и викторины с друзьями.', h1: 'Marvel и DC: новости и викторины',
      p: ['Новости Marvel Studios и DC Studios собраны в отдельном разделе KinoQuiz и автоматически переводятся. В каждой новости есть ссылка на оригинал.', 'Проверьте знания вопросами о героях, актёрах и фильмах или создайте собственную подборку по Marvel или DC в студии викторин.'],
      faq: [['Откуда берутся новости?', 'Из открытых лент крупных киноизданий: переводятся заголовок и краткое содержание, полный материал остаётся у источника.'], ['На каких языках новости?', 'На узбекском, русском и английском.']], cta: 'Открыть новости' },
    en: { title: 'Marvel and DC news and quizzes | KinoQuiz', desc: 'The Marvel and DC world: cinema news in Uzbek, Russian and English, questions about characters and quizzes with friends.', h1: 'Marvel and DC: news and quizzes',
      p: ['News about Marvel Studios and DC Studios is collected in its own section of KinoQuiz and translated automatically. Every story links back to the original.', 'Test yourself with questions about heroes, actors and films, or build your own Marvel or DC collection in the Quiz studio.'],
      faq: [['Where does the news come from?', 'From the public feeds of major film publications: the headline and a short summary are translated, the full article stays with the source.'], ['Which languages is the news in?', 'Uzbek, Russian and English.']], cta: 'Open the news' },
  },
  live: {
    uz: { title: 'Do‘stlar bilan onlayn viktorina va Akinator | KinoQuiz', desc: 'Do‘stlaringiz bilan jonli viktorina: 2–8 o‘yinchi, savolni birinchi topgan yutadi. Ikki kishilik Akinator o‘yini ham bor.', h1: 'Do‘stlar bilan onlayn o‘ynang',
      p: ['Xona yarating, kodni yuboring va do‘stlaringiz o‘z telefonlarida qo‘shilsin. Savol hammaga bir vaqtda chiqadi, birinchi topgan o‘yinchi ball oladi. Har bosqichda ball oshib boradi.', 'Ikki kishilik Akinator rejimida biri qahramonni yashiradi, ikkinchisi “ha / yo‘q / balki” savollari bilan topadi. Do‘stlar ro‘yxati va shaxsiy xabarlar ham bor.'],
      faq: [['Nechta o‘yinchi qatnasha oladi?', 'Jonli viktorinada 2 dan 8 gacha, Akinatorda aynan ikki kishi.'], ['Do‘stni qanday topaman?', 'Login yoki 8 xonali ID raqami bo‘yicha qidirasiz; so‘rov qabul qilingandan keyin do‘st bo‘lasiz.']], cta: 'Xona yaratish' },
    ru: { title: 'Онлайн-викторина и Акинатор с друзьями | KinoQuiz', desc: 'Живая викторина с друзьями: 2–8 игроков, побеждает тот, кто первым нашёл ответ. Есть и Акинатор для двоих.', h1: 'Играйте с друзьями онлайн',
      p: ['Создайте комнату, отправьте код, и друзья присоединятся со своих телефонов. Вопрос появляется у всех одновременно, очко получает тот, кто нашёл ответ первым. С каждым раундом очков больше.', 'В режиме Акинатор для двоих один загадывает персонажа, второй угадывает вопросами «да / нет / может быть». Есть список друзей и личные сообщения.'],
      faq: [['Сколько игроков может участвовать?', 'В живой викторине от 2 до 8, в Акинаторе ровно двое.'], ['Как найти друга?', 'По логину или 8-значному ID; дружба начинается после принятия запроса.']], cta: 'Создать комнату' },
    en: { title: 'Play movie quizzes and Akinator online with friends | KinoQuiz', desc: 'Live quiz with friends: 2-8 players, the first to find the answer wins. A two-player Akinator mode is included.', h1: 'Play online with friends',
      p: ['Create a room, share the code and your friends join from their own phones. The question appears for everyone at once and the first to find the answer takes the point. Every round is worth more.', 'In the two-player Akinator mode one person hides a character and the other guesses with yes / no / maybe questions. There is a friends list and private messaging too.'],
      faq: [['How many players can join?', '2 to 8 in the live quiz, exactly two in Akinator.'], ['How do I find a friend?', 'Search by username or 8-digit ID; you become friends once the request is accepted.']], cta: 'Create a room' },
  },
};
const NEWS_COPY = {
  uz: { title: 'Kino yangiliklari: premyeralar, aktyorlar, Marvel va DC | KinoQuiz', desc: 'Variety, Deadline va The Hollywood Reporter kabi nashrlardan har kungi kino yangiliklari o‘zbek, rus va ingliz tillarida.', h1: 'Kino yangiliklari', intro: 'Premyeralar, aktyorlar, mukofotlar, Marvel va DC, futbol va Formula 1 yangiliklari. Sarlavha va qisqa mazmun avtomatik tarjima qilinadi, to‘liq maqola manbada o‘qiladi.', src: 'Manba', orig: 'Asl maqola', back: 'Barcha yangiliklar', empty: 'Yangiliklar tez orada paydo bo‘ladi.' },
  ru: { title: 'Новости кино: премьеры, актёры, Marvel и DC | KinoQuiz', desc: 'Ежедневные новости кино из Variety, Deadline и The Hollywood Reporter на русском, узбекском и английском.', h1: 'Новости кино', intro: 'Премьеры, актёры, награды, Marvel и DC, футбол и Формула 1. Заголовок и краткое содержание переводятся автоматически, полный материал читайте у источника.', src: 'Источник', orig: 'Оригинал', back: 'Все новости', empty: 'Новости скоро появятся.' },
  en: { title: 'Movie news: premieres, actors, Marvel and DC | KinoQuiz', desc: 'Daily cinema news from Variety, Deadline and The Hollywood Reporter in English, Russian and Uzbek.', h1: 'Movie news', intro: 'Premieres, actors, awards, Marvel and DC, football and Formula 1. Headlines and short summaries are translated automatically; read the full story at the source.', src: 'Source', orig: 'Read the original', back: 'All news', empty: 'News will appear soon.' },
};

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const json = o => JSON.stringify(o).replace(/</g, '\\u003c');

export function setupSEO({ app, db, wrap, origin, dir }) {
  const ORIGIN = String(origin || '').replace(/\/$/, '');
  const tpl = () => fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const url = (lang, key, id) => `${ORIGIN}/${lang}/${SLUG[key][lang]}${id ? (SLUG[key][lang] ? '/' : '') + id : ''}`.replace(/([^:])\/\/+/g, '$1/');
  const alts = (key, id) => LANGS.map(l => `<link rel="alternate" hreflang="${HL[l]}" href="${url(l, key, id)}">`).join('') + `<link rel="alternate" hreflang="x-default" href="${url('uz', key, id)}">`;
  const share = (lang, title, desc, canon) => `<meta property="og:type" content="website"><meta property="og:site_name" content="KinoQuiz"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${canon}"><meta property="og:image" content="${ORIGIN}/icon-512.png"><meta property="og:locale" content="${HL[lang].replace('-', '_')}"><meta name="twitter:card" content="summary"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(desc)}">`;

  /* ----- cached news (5 min) ----- */
  let cache = { at: 0, list: [] };
  async function latestNews() {
    if (Date.now() - cache.at < 300e3) return cache.list;
    try {
      const snap = await db.collection('news').orderBy('date', 'desc').limit(150).get();
      cache = { at: Date.now(), list: snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(n => n.url && !n.sample && n.raw !== true) };
    } catch (e) { console.error('seo news:', e.message); }
    return cache.list;
  }
  const nTr = (n, lang) => { const x = n.tr && n.tr[lang]; return { title: (x && x.title) || n.title || '', about: (x && x.about) || n.about || '' }; };

  /* ----- the app (home) ----- */
  function appPage(lang) {
    const c = HOME[lang], canon = url(lang, 'home');
    const ld = [{ '@context': 'https://schema.org', '@type': 'WebSite', name: 'KinoQuiz', url: ORIGIN + '/uz/', inLanguage: LANGS }, { '@context': 'https://schema.org', '@type': 'WebApplication', name: 'KinoQuiz', url: canon, applicationCategory: 'GameApplication', operatingSystem: 'Any', inLanguage: HL[lang], description: c.desc }];
    const head = `<meta name="description" content="${esc(c.desc)}"><meta name="robots" content="index,follow,max-image-preview:large"><link rel="canonical" href="${canon}">${alts('home')}${share(lang, c.title, c.desc, canon)}<link rel="icon" type="image/png" href="/icon-192.png"><script type="application/ld+json">${json(ld)}</script><script>window.KQ_SEO={lang:'${lang}'}</script>`;
    const links = ['news', 'quiz', 'marvel', 'live'].map(k => `<li><a href="${url(lang, k)}">${esc(PAGES[k] ? PAGES[k][lang].h1 : NEWS_COPY[lang].h1)}</a></li>`).join('');
    const ns = `<noscript><main style="padding:24px;font-family:system-ui"><h1>${esc(c.title)}</h1><p>${esc(c.desc)}</p><ul>${links}</ul></main></noscript>`;
    return tpl().replace('<html lang="uz">', `<html lang="${lang}">`).replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(c.title)}</title>`).replace(/<meta name="description"[^>]*>/, '').replace('</head>', head + '</head>').replace('<body>', '<body>' + ns);
  }

  /* ----- content pages (plain visible HTML) ----- */
  const CSS = ':root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;font:17px/1.65 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#050a07;color:#e8f6ee}a{color:#4ade80}header,main,footer{max-width:820px;margin:0 auto;padding:16px 20px}header{display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center;border-bottom:1px solid #1f4331}header b{font-size:1.2rem}nav{display:flex;flex-wrap:wrap;gap:6px 16px;flex:1}h1{font-size:2rem;line-height:1.2;margin:.6em 0 .3em}h2{margin-top:1.6em}.btn{display:inline-block;background:#4ade80;color:#07140c;font-weight:700;padding:13px 24px;border-radius:12px;text-decoration:none;margin:14px 0}.card{border:1px solid #1f4331;background:#0b1510;border-radius:14px;padding:14px 16px;margin:12px 0}.card h2{font-size:1.1rem;margin:.1em 0}.muted{color:#9dbbaa;font-size:.9rem}.lang a{margin-left:10px}footer{color:#9dbbaa;font-size:.85rem;border-top:1px solid #1f4331;margin-top:30px}';
  function shell(lang, key, { title, desc, body, canon, altKey, altId, noindex, ld }) {
    const nav = ['news', 'quiz', 'marvel', 'live'].map(k => `<a href="${url(lang, k)}">${esc(NAME[k][lang])}</a>`).join('');
    const sw = LANGS.map(l => `<a href="${url(l, altKey, altId)}" hreflang="${HL[l]}">${l.toUpperCase()}</a>`).join('');
    return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><meta name="robots" content="${noindex ? 'noindex,follow' : 'index,follow,max-image-preview:large'}"><link rel="canonical" href="${canon}">${alts(altKey, altId)}${share(lang, title, desc, canon)}<link rel="icon" type="image/png" href="/icon-192.png"><meta name="theme-color" content="#050a07">${ld ? `<script type="application/ld+json">${json(ld)}</script>` : ''}<style>${CSS}</style></head><body><header><b><a href="${url(lang, 'home')}" style="text-decoration:none">🎬 KinoQuiz</a></b><nav>${nav}</nav><span class="lang">${sw}</span></header><main>${body}</main><footer>© KinoQuiz · <a href="${url(lang, 'home')}">${esc(OPEN[lang])}</a></footer></body></html>`;
  }
  function landing(lang, key) {
    const c = PAGES[key][lang], canon = url(lang, key), view = APP_VIEW[key];
    const body = `<h1>${esc(c.h1)}</h1>${c.p.map(p => `<p>${esc(p)}</p>`).join('')}<a class="btn" href="${url(lang, 'home')}#${view}">${esc(c.cta)} →</a><h2>FAQ</h2>${c.faq.map(([q, a]) => `<div class="card"><h2>${esc(q)}</h2><p>${esc(a)}</p></div>`).join('')}`;
    const ld = [{ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: c.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }, { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'KinoQuiz', item: url(lang, 'home') }, { '@type': 'ListItem', position: 2, name: c.h1, item: canon }] }];
    return shell(lang, key, { title: c.title, desc: c.desc, body, canon, altKey: key, ld });
  }
  async function newsList(lang) {
    const c = NEWS_COPY[lang], list = (await latestNews()).slice(0, 60), canon = url(lang, 'news');
    const items = list.map(n => { const t = nTr(n, lang); return `<article class="card"><div class="muted">${esc(n.date || '')} · ${esc(n.source || '')}</div><h2><a href="${url(lang, 'news', n.id)}">${esc(t.title)}</a></h2>${t.about ? `<p>${esc(t.about)}</p>` : ''}</article>`; }).join('');
    const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: c.h1, url: canon, inLanguage: HL[lang] };
    return shell(lang, 'news', { title: c.title, desc: c.desc, body: `<h1>${esc(c.h1)}</h1><p>${esc(c.intro)}</p><a class="btn" href="${url(lang, 'home')}#news">${esc(OPEN[lang])} →</a>${items || `<p>${esc(c.empty)}</p>`}`, canon, altKey: 'news', ld });
  }
  async function newsItem(lang, id) {
    const n = (await latestNews()).find(x => x.id === id);
    if (!n) return null;
    const c = NEWS_COPY[lang], t = nTr(n, lang), canon = url(lang, 'news', id), thin = (t.about || '').length < 100;
    const body = `<p class="muted"><a href="${url(lang, 'news')}">← ${esc(c.back)}</a></p><h1>${esc(t.title)}</h1><p class="muted">${esc(n.date || '')} · ${esc(c.src)}: ${esc(n.source || '')}</p>${t.about ? `<p>${esc(t.about)}</p>` : ''}<p><a class="btn" href="${esc(n.url)}" rel="noopener nofollow" target="_blank">${esc(c.orig)} ↗</a></p><p><a href="${url(lang, 'home')}#news">${esc(OPEN[lang])} →</a></p>`;
    const ld = { '@context': 'https://schema.org', '@type': 'NewsArticle', headline: t.title.slice(0, 110), datePublished: n.date, inLanguage: HL[lang], mainEntityOfPage: canon, publisher: { '@type': 'Organization', name: 'KinoQuiz' }, isBasedOn: n.url };
    // short auto-translated summaries are thin content: let readers in, keep them out of the index
    return shell(lang, 'news', { title: `${t.title.slice(0, 80)} | KinoQuiz`, desc: (t.about || t.title).slice(0, 155), body, canon, altKey: 'news', altId: id, noindex: thin, ld });
  }

  /* ----- routes (must be registered before express.static) ----- */
  const html = (res, s, code = 200) => res.status(code).set('content-type', 'text/html; charset=utf-8').set('cache-control', 'public, max-age=0, must-revalidate').send(s);
  app.get(['/', '/index.html'], (_, res) => html(res, appPage('uz')));
  app.get('/robots.txt', (_, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${ORIGIN}/sitemap.xml\n`));
  app.use('/api', (_, res, next) => { res.set('X-Robots-Tag', 'noindex'); next(); });
  app.get('/sitemap.xml', wrap(async (_, res) => {
    const list = await latestNews(), today = new Date().toISOString().slice(0, 10), rows = [];
    const add = (key, id, mod) => LANGS.forEach(l => rows.push(`<url><loc>${url(l, key, id)}</loc><lastmod>${mod || today}</lastmod>${LANGS.map(a => `<xhtml:link rel="alternate" hreflang="${HL[a]}" href="${url(a, key, id)}"/>`).join('')}<xhtml:link rel="alternate" hreflang="x-default" href="${url('uz', key, id)}"/></url>`));
    ['home', 'news', 'quiz', 'marvel', 'live'].forEach(k => add(k));
    list.filter(n => (nTr(n, 'en').about || '').length >= 100).slice(0, 120).forEach(n => add('news', n.id, n.date));
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${rows.join('')}</urlset>`);
  }));
  app.get('/:lang/:slug?/:id?', wrap(async (req, res, next) => {
    const { lang, slug, id } = req.params;
    if (!LANGS.includes(lang)) return next();
    if (!slug) return html(res, appPage(lang));
    const key = ['news', 'quiz', 'marvel', 'live'].find(k => SLUG[k][lang] === slug);
    if (!key) return next();
    if (key === 'news') { if (!id) return html(res, await newsList(lang)); const p = await newsItem(lang, id); return p ? html(res, p) : next(); }
    if (id) return next();
    html(res, landing(lang, key));
  }));
}
