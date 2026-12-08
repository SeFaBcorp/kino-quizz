/* news.js - automatic, translated movie news.
   Every NEWS_REFRESH_MIN minutes (default 60) the server
     1. downloads the RSS feeds below (Variety, Deadline, The Hollywood Reporter, IMDb News, Screen Daily),
     2. asks the same AI you already use for the bot to translate each new headline + short summary into
        Uzbek (Latin), Russian and English and to pick a category,
     3. saves it in Firestore `news` (the site already listens to that collection),
     3b. keeps ONLY big stories: the AI scores every story 1-5 for how huge/famous it is and only 4-5 are published
      (set NEWS_MIN_IMPORTANCE=3 to let more through). Without an AI key a keyword list of famous franchises/stars/events is used.
   4. links back to the original story (only headline + short summary are stored, never the full article).
   Stories an admin deletes never come back (their ids are remembered in newsMeta/seen). */
import crypto from 'crypto';

const CATS = ['premieres', 'actors', 'awards', 'casting', 'festivals', 'marvel', 'dc', 'football', 'f1'];
const SPORT = ['football', 'f1'];
const gnews = q => `https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:3d')}&hl=en-US&gl=US&ceid=US:en`;
// IMDb has no public RSS feed, so IMDb News and Screen Daily are read through Google News' RSS search.
// You can replace the whole list with the NEWS_FEEDS environment variable: [{"name":"..","url":"..","site":".."}]
const DEFAULT_FEEDS = [
  { name: 'Variety', site: 'https://variety.com', url: 'https://variety.com/feed/' },
  { name: 'Deadline', site: 'https://deadline.com', url: 'https://deadline.com/feed/' },
  { name: 'The Hollywood Reporter', site: 'https://www.hollywoodreporter.com', url: 'https://www.hollywoodreporter.com/feed/' },
  { name: 'IMDb News', site: 'https://www.imdb.com/news/', url: gnews('site:imdb.com/news') },
  { name: 'Screen Daily', site: 'https://www.screendaily.com', url: gnews('site:screendaily.com') },
  { name: 'Screen Rant', site: 'https://screenrant.com', url: 'https://screenrant.com/feed/' },
  { name: 'Collider', site: 'https://collider.com', url: 'https://collider.com/feed/' },
  // Marvel and DC get their own feeds (every story is filed under that category)
  { name: 'Marvel news', site: 'https://www.marvel.com', url: gnews('Marvel Studios OR MCU OR Avengers'), cat: 'marvel' },
  { name: 'DC news', site: 'https://www.dc.com', url: gnews('DC Studios OR DCU OR Batman OR Superman'), cat: 'dc' },
  // Sports: football and Formula 1
  { name: 'BBC Sport Football', site: 'https://www.bbc.com/sport/football', url: 'https://feeds.bbci.co.uk/sport/football/rss.xml', cat: 'football' },
  { name: 'BBC Sport F1', site: 'https://www.bbc.com/sport/formula1', url: 'https://feeds.bbci.co.uk/sport/formula1/rss.xml', cat: 'f1' },
];


// Used only when no AI key is set: a story must mention something truly famous to be published.
const BIG = new RegExp([
  'marvel', 'avengers', 'spider-?man', 'iron man', '\\bthor\\b', 'black panther', 'deadpool', 'guardians of the galaxy', 'x-men', 'mcu', 'doomsday', 'secret wars',
  'dc studios', 'dcu', 'batman', 'superman', 'joker', 'star wars', 'lord of the rings', 'harry potter', 'game of thrones', 'house of the dragon', 'stranger things',
  'avatar', 'mission: impossible', 'fast (&|and) furious', 'john wick', 'jurassic', 'james bond', 'dune', 'barbie', 'oppenheimer', 'toy story', 'frozen', 'shrek',
  'oscars?', 'academy awards?', 'golden globes?', 'emmys?', 'cannes', 'venice film', 'bafta', 'box office record', 'highest-grossing', 'billion',
  'nolan', 'spielberg', 'scorsese', 'tarantino', 'cameron', 'villeneuve', 'dicaprio', 'tom cruise', 'brad pitt', 'zendaya', 'timoth[eé]e chalamet', 'margot robbie', 'ryan gosling',
  'robert downey', 'chris (hemsworth|evans|pratt)', 'scarlett johansson', 'keanu reeves', 'dwayne johnson', 'johnny depp', 'will smith', 'angelina jolie', 'taylor swift',
  'netflix', 'disney', 'warner bros', 'paramount', 'sony pictures', 'universal pictures', 'hbo', 'amazon mgm',
  'dies', 'dead at', 'obituary', 'legend',
  'messi', 'ronaldo', 'mbapp[eé]', 'haaland', 'champions league', 'world cup', 'euro 20', 'ballon d.or', 'real madrid', 'barcelona', 'manchester (united|city)', 'liverpool', 'arsenal', 'chelsea',
  'verstappen', 'hamilton', 'leclerc', 'norris', 'ferrari', 'red bull', 'mercedes', 'f1 title', 'world championship',
].join('|'), 'i');

/* ---------- tiny RSS / Atom parser (no dependencies) ---------- */
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
const decodeEntities = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const c = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(c); } catch { return ''; } }
  return NAMED[e.toLowerCase()] ?? m;
});
const clean = s => decodeEntities(decodeEntities(String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).replace(/<[^>]+>/g, ' '))
  .replace(/The post .{0,300}? appeared first on .{0,100}$/i, '').replace(/\[…\]|\[\.\.\.\]|Read more.*$/i, '').replace(/\s+/g, ' ').trim();
const tag = (block, name) => { const m = new RegExp(`<${name}(?:\\s[^>]*?[^/])?>([\\s\\S]*?)</${name}>`, 'i').exec(block); return m ? m[1] : ''; };

function parseFeed(xml) {
  const out = [];
  for (const b of xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) || []) {
    let link = clean(tag(b, 'link'));
    if (!link) { const m = /<link[^>]+href=["']([^"']+)["']/i.exec(b); link = m ? decodeEntities(m[1]) : ''; }
    if (!/^https?:\/\//i.test(link)) continue;
    const title = clean(tag(b, 'title')).slice(0, 300);
    if (!title) continue;
    const d = new Date(clean(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date')));
    const date = isNaN(d) ? new Date().toISOString().slice(0, 10) : d.toISOString().slice(0, 10);
    let about = clean(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content:encoded') || tag(b, 'content')).slice(0, 600);
    if (about.toLowerCase().startsWith(title.toLowerCase().slice(0, 40))) about = '';   // Google News repeats the headline
    let img = '';
    const im = /<media:(?:content|thumbnail)[^>]+url=["']([^"']+)["']/i.exec(b) || /<enclosure[^>]+url=["']([^"']+)["'][^>]*type=["']image/i.exec(b)
      || /<enclosure[^>]+type=["']image[^>]+url=["']([^"']+)["']/i.exec(b) || /<img[^>]+src=["']([^"']+)["']/i.exec(decodeEntities(b));
    if (im) { const u = decodeEntities(im[1]); if (/^https:\/\//i.test(u) && u.length < 500) img = u; }
    out.push({ title, about, url: link, date, img });
  }
  return out;
}


/* ---------- article pictures ---------- */
// Many feeds (all Google News based ones) carry no picture, so the story page's own og:image is used.
const UA = 'Mozilla/5.0 (compatible; KinoQuizBot/1.0; +link-preview)';
function decodeGoogleNews(u) {                         // old-style Google News links hold the real URL inside the id
  try {
    const id = new URL(u).pathname.split('/').pop();
    const buf = Buffer.from(id.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('latin1');
    const m = /https?:\/\/[\x21-\x7e]+/.exec(buf);
    return m ? m[0].replace(/[^\x21-\x7e].*$/, '') : '';
  } catch { return ''; }
}
// New-style Google News links (CBMi.../AU_yqL...) are resolved through Google's own web endpoint (what the news.google.com page does).
async function resolveGoogleNews(u) {
  const quick = decodeGoogleNews(u);
  if (quick && !/news\.google\.com/.test(quick)) return quick;
  try {
    const id = new URL(u).pathname.split('/').pop();
    let sg = '', ts = '';
    for (const base of ['https://news.google.com/rss/articles/', 'https://news.google.com/articles/']) {
      const page = await fetch(base + id, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000), redirect: 'follow' }).then(r => r.text()).catch(() => '');
      sg = (/data-n-a-sg="([^"]+)"/.exec(page) || [])[1] || ''; ts = (/data-n-a-ts="([^"]+)"/.exec(page) || [])[1] || '';
      if (sg && ts) break;
    }
    if (!sg || !ts) return '';
    const inner = `["garturlreq",[["X","X",["X","X"],null,null,1,1,"US:en",null,1,null,null,null,null,null,0,1],"X","X",1,[1,1,1],1,1,null,0,0,null,0],"${id}",${ts},"${sg}"]`;
    const body = 'f.req=' + encodeURIComponent(JSON.stringify([[['Fbv4je', inner]]]));
    const txt = await fetch('https://news.google.com/_/DotsSplashUi/data/batchexecute', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8', 'user-agent': UA }, body, signal: AbortSignal.timeout(8000),
    }).then(r => r.text());
    const j = JSON.parse(txt.split('\n\n')[1]);
    const real = JSON.parse(j[0][2])[1];
    return /^https?:\/\//i.test(real) ? real : '';
  } catch { return ''; }
}
// -> { real: the publisher's own link (for Google News stories), img: picture URL or '' }
async function storyInfo(url) {
  let real = '';
  try {
    if (/news\.google\.com/.test(url)) { real = await resolveGoogleNews(url); if (!real) return { real: '', img: '' }; url = real; }
    const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.5' }, signal: AbortSignal.timeout(8000), redirect: 'follow' });
    if (!r.ok) return { real, img: '' };
    const html = (await r.text()).slice(0, 400000);
    const metas = html.match(/<meta\b[^>]*>/gi) || [];
    for (const key of ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src']) {
      for (const m of metas) {
        if (!new RegExp('(?:property|name)=["\']' + key + '["\']', 'i').test(m)) continue;
        const c = /content=["']([^"']+)["']/i.exec(m);
        if (!c) continue;
        let u = decodeEntities(c[1]).trim();
        try { u = new URL(u, r.url).href; } catch { continue; }
        if (/^https:\/\//i.test(u) && u.length < 500) return { real, img: u };
      }
    }
  } catch { /* no picture */ }
  return { real, img: '' };
}


/* ---------- free machine translation (used when there is no AI key, or the AI is down) ---------- */
// Google Translate's public web endpoint: no key. Good enough to show Uzbek / Russian instead of English.
async function mt(text, tl) {
  text = String(text || '').trim();
  if (!text) return '';
  const r = await fetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&dt=t&tl=' + tl + '&q=' + encodeURIComponent(text), {
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; KinoQuizBot/1.0)' }, signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw new Error('translate HTTP ' + r.status);
  const j = await r.json();
  const out = (Array.isArray(j[0]) ? j[0] : []).map(p => (p && p[0]) || '').join('').trim();
  if (!out) throw new Error('translate: empty answer');
  return out;
}
const stripSource = t => {                              // "Headline - Chosunbiz" -> "Headline" (only a short, publisher-like tail)
  t = String(t || '').trim();
  const m = /^(.{20,}?)\s+[-–—|]\s+([^-–—|:]{2,35})$/.exec(t);
  return m && m[2].trim().split(/\s+/).length <= 4 ? m[1].trim() : t;
};
async function mtTr(title, about) {
  title = stripSource(title); about = String(about || '').trim();
  const en = { title: title.slice(0, 200), about: about.slice(0, 400) };
  const [ut, ua, rt, ra] = await Promise.all([mt(title, 'uz'), mt(about, 'uz'), mt(title, 'ru'), mt(about, 'ru')]);
  const cut = (t, a) => ({ title: t.slice(0, 200), about: a.slice(0, 400) });
  return { uz: cut(ut, ua), ru: cut(rt, ra), en };
}
function guessCat(t) {
  t = String(t).toLowerCase();
  if (/marvel|avengers|\bmcu\b|spider-?man|x-men|\bthor\b|iron man|deadpool|black panther|doomsday/.test(t)) return 'marvel';
  if (/\bdc\b|batman|superman|\bdcu\b|joker|justice league|wonder woman/.test(t)) return 'dc';
  if (/\bf1\b|formula (1|one)|verstappen|hamilton|ferrari|leclerc|norris/.test(t)) return 'f1';
  if (/messi|ronaldo|champions league|world cup|premier league|real madrid|barcelona|mbapp|haaland|football/.test(t)) return 'football';
  if (/oscar|emmy|golden globe|bafta|award|nominat/.test(t)) return 'awards';
  if (/cannes|venice|sundance|festival|tiff/.test(t)) return 'festivals';
  if (/\bcast\b|casting|joins|to star|to play|will play|role/.test(t)) return 'casting';
  return 'premieres';
}

export function setupNews({ app, db, needUser, wrap, allow, provider, key, model, openaiModel, env, onNew }) {
  let FEEDS = DEFAULT_FEEDS;
  if (env.NEWS_FEEDS) {
    try {
      const f = JSON.parse(env.NEWS_FEEDS);
      if (Array.isArray(f) && f.length) FEEDS = f.filter(x => x && x.name && /^https?:\/\//.test(x.url))
        .map(x => ({ name: String(x.name), url: x.url, site: x.site || new URL(x.url).origin, cat: CATS.includes(x.cat) ? x.cat : undefined }));
    } catch { console.error('NEWS_FEEDS is not valid JSON - using the default feeds'); }
  }
  const REFRESH_MIN = Math.max(15, Number(env.NEWS_REFRESH_MIN || 60));
  const MAX_PER_SOURCE = Math.min(30, Math.max(1, Number(env.NEWS_MAX_PER_SOURCE || 14)));   // stories looked at per source; only the big ones are kept
  const MIN_IMP = Math.min(5, Math.max(1, Number(env.NEWS_MIN_IMPORTANCE || 4)));          // 5 = huge world-famous news, 4 = major, 3 or less = small
  const KEEP_DAYS = Math.max(3, Number(env.NEWS_KEEP_DAYS || 30));
  const ENABLED = env.NEWS_ENABLED !== '0';

  let running = false, status = { lastRun: 0, running: false, sources: [] }, aiErr = '';

  /* ---------- AI (same provider/key as the Telegram bot) ---------- */
  async function callAI(system, user) {
    if (provider === 'openai') {
      const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
        body: JSON.stringify({ model: openaiModel, max_completion_tokens: 5000, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
        signal: AbortSignal.timeout(90000),
      }).then(r => r.json());
      const t = r.choices?.[0]?.message?.content?.trim();
      if (!t) throw new Error('openai: ' + (r.error?.message || 'empty answer'));
      return t;
    }
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: model || 'claude-sonnet-5-5', max_tokens: 5000, system, messages: [{ role: 'user', content: user }] }),
      signal: AbortSignal.timeout(90000),
    }).then(r => r.json());
    const t = r.content?.find(c => c.type === 'text')?.text?.trim();
    if (!t) throw new Error('anthropic: ' + (r.error?.message || 'empty answer'));
    return t;
  }

  const SYSTEM = `You translate movie and TV news for KinoQuiz, a cinema website. The input is a JSON array of {i, title, summary}.
Return ONLY a JSON array (no markdown, no commentary) with one object per input item:
{"i":<same i>,"relevant":true|false,"imp":1|2|3|4|5,"cat":"premieres|actors|awards|casting|festivals|marvel|dc|football|f1","uz":{"title":"","about":""},"ru":{"title":"","about":""},"en":{"title":"","about":""}}
Rules:
- imp: an integer 1-5 = how BIG and famous the story is for a general worldwide audience. 5 = huge global news (a mega-franchise like Marvel/DC/Star Wars/Avatar/Harry Potter/Bond/Spider-Man, a world-famous star or director, the Oscars/Cannes/Golden Globes/Emmys winners and big nominations, record box office, a legend's death, a blockbuster release date or first trailer, a Champions League/World Cup final, Messi/Ronaldo/Mbappe level football news, an F1 title fight, a champion or a team change of Hamilton/Verstappen/Ferrari level). 4 = major news about widely known films, shows, stars or clubs. 3 or lower = anything small or niche: unknown or minor actors, indie or regional films, small festival lineups, reviews of little titles, trade or business minutiae, routine match reports, small transfer rumours, interviews with little-known people, podcasts, lists and listicles. Be strict: most stories are 1-3.
- relevant=false only if the story has nothing to do with film, TV, streaming, comics/superheroes, football or Formula 1.
- cat: premieres (releases, trailers, box office, greenlights, deals, TV), actors (people, interviews, obituaries, personal news), awards (Oscars, Emmys, Golden Globes, nominations, wins), casting (casting announcements, new roles, directors attached), festivals (Cannes, Venice, Sundance, Toronto, Berlin, etc.). Pick the closest one.
- marvel = stories mainly about Marvel Studios, the MCU or Marvel characters; dc = stories mainly about DC Studios, the DCU or DC characters (these two win over every other category). football and f1 are sports: use them only for football (soccer) and Formula 1 stories.
- For football and f1 stories 'relevant' is true when the story is about that sport.
- title: a natural, fluent headline in each language. about: one or two short sentences summarising ONLY what the given summary says; never add facts. If summary is empty, use "" for about.
- uz = Uzbek in LATIN script (use o‘ g‘ sh ch), ru = Russian, en = clean English (fix odd casing, drop site names and tags).
- Keep film, show and person names in their original Latin spelling in uz; in ru use the usual Russian form only if it is well known, otherwise keep the Latin spelling.
- Keep titles under 140 characters and about under 300 characters.`;

  async function translate(batch) {
    const txt = await callAI(SYSTEM, JSON.stringify(batch.map((x, i) => ({ i, title: x.title, summary: x.about }))));
    const a = txt.indexOf('['), b = txt.lastIndexOf(']');
    if (a < 0 || b < a) throw new Error('translation was not JSON');
    const arr = JSON.parse(txt.slice(a, b + 1)), res = new Map();
    const ok = o => o && typeof o.title === 'string' && o.title.trim() && typeof o.about === 'string';
    for (const r of Array.isArray(arr) ? arr : []) {
      if (!r || !Number.isInteger(r.i) || !batch[r.i]) continue;
      if (r.relevant === false) { res.set(r.i, { skip: true }); continue; }
      const imp = Math.round(Number(r.imp)) || 0;
      if (imp < MIN_IMP) { res.set(r.i, { skip: true }); continue; }              // not big enough for KinoQuiz
      if (!ok(r.uz) || !ok(r.ru) || !ok(r.en)) continue;
      const cut = (o, n, m) => ({ title: o.title.trim().slice(0, n), about: o.about.trim().slice(0, m) });
      res.set(r.i, { imp, cat: CATS.includes(r.cat) ? r.cat : 'premieres', tr: { uz: cut(r.uz, 200, 400), ru: cut(r.ru, 200, 400), en: cut(r.en, 200, 400) } });
    }
    return res;
  }

  /* no AI (or AI down): only famous stories are published, translated by the free machine translation; if even that fails the English original is kept and fixed later */
  async function fallbackBatch(batch, feed) {
    const res = new Map();
    await Promise.all(batch.map(async (x, j) => {
      if (!BIG.test(x.title + ' ' + x.about)) return;           // not clearly big -> left for a later run (when the AI is back)
      const cat = feed.cat || guessCat(x.title + ' ' + x.about);
      try { res.set(j, { cat, imp: 4, mt: true, tr: await mtTr(x.title, x.about) }); }
      catch { res.set(j, { cat, imp: 4, raw: true, tr: { en: { title: stripSource(x.title).slice(0, 200), about: x.about.slice(0, 400) } } }); }
    }));
    return res;
  }

  /* stories saved in English only (translation was unavailable) get their Uzbek / Russian / English versions here */
  async function retranslate() {
    const docs = (await db.collection('news').where('raw', '==', true).limit(40).get()).docs;
    const done = new Set();
    if (key) {
      try {
        for (let i = 0; i < docs.length; i += 4) {
          const part = docs.slice(i, i + 4), res = await translate(part.map(d => ({ title: d.data().title, about: d.data().about })));
          aiErr = '';
          const wb = db.batch();
          part.forEach((d, j) => {
            const r = res.get(j); if (!r) return;
            done.add(d.id);
            if (r.skip) return wb.delete(d.ref);
            const keepCat = ['marvel', 'dc', 'football', 'f1'].includes(d.data().cat);
            wb.update(d.ref, { tr: r.tr, title: r.tr.en.title, about: r.tr.en.about, raw: false, imp: r.imp, ...(keepCat ? {} : { cat: r.cat }) });
          });
          await wb.commit();
        }
      } catch (e) { aiErr = String(e.message || e).slice(0, 120); }
    }
    for (const d of docs.filter(d => !done.has(d.id))) {            // machine translation for what the AI could not do
      try {
        const o = d.data(), tr = await mtTr(o.title, o.about);
        await d.ref.update({ tr, title: tr.en.title, about: tr.en.about, raw: false, mt: true });
      } catch { /* try again next run */ }
    }
  }

  /* ---------- feeds ---------- */
  async function getFeed(f) {
    const r = await fetch(f.url, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; KinoQuizBot/1.0)', accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5' },
      signal: AbortSignal.timeout(20000), redirect: 'follow',
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const items = parseFeed((await r.text()).slice(0, 3e6));
    if (!items.length) throw new Error('no stories found in feed');
    return items;
  }
  const idOf = u => 'rss_' + crypto.createHash('sha1').update(u.replace(/[?#].*$/, '') + (u.includes('news.google.com') ? u : '')).digest('hex').slice(0, 24);

  async function run() {
    if (running) return false;
    running = true; status.running = true;
    const started = Date.now(), sources = [], published = [];
    try {
      const seenDoc = (await db.doc('newsMeta/seen').get()).data() || {};
      const seen = new Set(Array.isArray(seenDoc.ids) ? seenDoc.ids : []);
      const cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
      // One-time clean-up: stories saved before the importance filter existed are removed, and their ids are forgotten
      // so the big ones among them are checked again and come back. (Stories an admin deleted stay deleted.)
      if (seenDoc.imp !== 1) {
        const olds = (await db.collection('news').where('auto', '==', true).get()).docs.filter(d => d.data().imp == null);
        for (let i = 0; i < olds.length; i += 400) { const wb = db.batch(); olds.slice(i, i + 400).forEach(d => { wb.delete(d.ref); seen.delete(d.id); }); await wb.commit(); }
        console.log(`news: removed ${olds.length} older small stories (importance filter)`);
      }
      for (const f of FEEDS) {
        const st = { name: f.name, site: f.site, ok: false, added: 0, at: Date.now() };
        sources.push(st);
        try {
          if (!key) aiErr = 'AI key is not set (ANTHROPIC_API_KEY / OPENAI_API_KEY): stories are shown in English until it is added';
          const fresh = (await getFeed(f)).filter(x => x.date >= cutoff && !seen.has(idOf(x.url)) && (key || BIG.test(x.title + ' ' + x.about)))
            .sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_PER_SOURCE);
          let failed = '';
          for (let i = 0; i < fresh.length; i += 4) {
            const batch = fresh.slice(i, i + 4);
            let res = null;
            if (key) { try { res = await translate(batch); aiErr = ''; } catch (e) { failed = aiErr = String(e.message || e).slice(0, 120); } }
            if (!res) res = await fallbackBatch(batch, f);       // no AI key / AI down -> machine translation (Uzbek, Russian) instead of English only
            if (env.NEWS_IMAGES !== '0') await Promise.all(batch.map(async (x, j) => {      // stories without a picture: take the article's own
              const r = res ? res.get(j) : true;
              if (r && !r.skip) { const i = await storyInfo(x.url); if (i.real) x.real = i.real; if (!x.img) x.img = i.img; }
            }));
            const wb = db.batch();
            batch.forEach((x, j) => {
              const id = idOf(x.url);
              const r = res ? res.get(j) : { cat: f.cat || 'premieres', raw: true, tr: { en: { title: x.title.slice(0, 200), about: x.about.slice(0, 400) } } };
              if (!r) return;                                   // AI skipped it -> tried again next time
              seen.add(id);
              if (r.skip) return;
              wb.set(db.collection('news').doc(id), {
                cat: f.cat || r.cat, date: x.date, title: r.tr.en.title, about: r.tr.en.about, source: f.name, url: x.real || x.url,
                sample: false, auto: true, raw: !!r.raw, mt: !!r.mt, imp: r.imp || (r.raw || r.mt ? 4 : 0), tr: r.tr, at: Date.now(), ...(x.img && env.NEWS_IMAGES !== '0' ? { img: x.img } : {}),
              });
              st.added++;
              published.push({ id, cat: f.cat || r.cat, imp: r.imp || 4, tr: r.tr, url: x.real || x.url, source: f.name, date: x.date });
            });
            await wb.commit();
          }
          st.ok = !failed || st.added > 0;
          if (failed) st.error = failed;
        } catch (e) { st.error = String(e.message || e).slice(0, 90); }
        console.log(`news: ${f.name} -> ${st.ok ? 'ok' : 'FAILED'} (+${st.added})${st.error ? ' ' + st.error : ''}`);
      }
      if (env.NEWS_IMAGES !== '0') {                       // give already published stories a picture (a few per run)
        const noimg = (await db.collection('news').where('auto', '==', true).get()).docs.filter(d => !d.data().img && d.data().imgTry !== 2).slice(0, 14);
        await Promise.all(noimg.map(async d => {
          const i = await storyInfo(d.data().url || '');
          await d.ref.update({ imgTry: 2, ...(i.img ? { img: i.img } : {}), ...(i.real ? { url: i.real } : {}) }).catch(() => {});
        }));
      }
      await retranslate().catch(e => { aiErr = String(e.message || e).slice(0, 120); });
      // forget very old ids, drop old automatic stories
      await db.doc('newsMeta/seen').set({ ids: [...seen].slice(-1500), at: Date.now(), imp: 1 });
      // the very first run only fills the site; later runs tell the bot's subscribers about the biggest new stories
      if (seenDoc.at && onNew && published.length) Promise.resolve(onNew(published)).catch(e => console.error('news push:', e.message));
      const old = (await db.collection('news').where('auto', '==', true).get()).docs.filter(d => String(d.data().date || '') < cutoff);
      for (let i = 0; i < old.length; i += 400) { const wb = db.batch(); old.slice(i, i + 400).forEach(d => wb.delete(d.ref)); await wb.commit(); }
    } catch (e) {
      console.error('news run failed:', e.message);
      for (const f of FEEDS) if (!sources.find(s => s.name === f.name)) sources.push({ name: f.name, site: f.site, ok: false, added: 0, at: Date.now(), error: String(e.message).slice(0, 90) });
    } finally {
      status = { lastRun: Date.now(), running: false, ms: Date.now() - started, sources };
      db.doc('newsMeta/status').set(status).catch(() => {});
      running = false;
    }
    return true;
  }

  /* ---------- API ---------- */
  // Public: which sources are connected (used by the "News sources" box on the site).
  app.get('/api/news/status', wrap(async (_, res) => {
    if (!status.lastRun && !running) { const d = (await db.doc('newsMeta/status').get()).data(); if (d) status = d; }
    res.json({ enabled: ENABLED, ai: !!key, aiError: aiErr, every: REFRESH_MIN, ...status, running });
  }));
  // Admins and owners: "Refresh now" button.
  app.post('/api/news/refresh', needUser, wrap(async (req, res) => {
    const u = (await db.doc('users/' + req.user.uid).get()).data() || {};
    if (!['admin', 'owner'].includes(u.role)) return res.status(403).json({ error: 'admins only' });
    if (!allow('nr:' + req.user.uid, 6, 600e3)) return res.status(429).json({ code: 'rate', error: 'Too many requests' });
    if (running) return res.json({ running: true });
    run().catch(e => console.error('news refresh', e));
    res.json({ started: true });
  }));

  return {
    start() {
      if (!ENABLED) return console.log('news: disabled (NEWS_ENABLED=0)');
      console.log(`news: ${FEEDS.length} sources, refresh every ${REFRESH_MIN} min, AI ${key ? 'on' : 'OFF - translation needs an AI key'}`);
      setTimeout(() => run().catch(e => console.error('news', e)), 20000);
      setInterval(() => run().catch(e => console.error('news', e)), REFRESH_MIN * 60e3);
    },
  };
}
