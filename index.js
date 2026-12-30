import express from 'express';
import admin from 'firebase-admin';
import crypto from 'crypto';
import nodemailer from 'nodemailer';
import path from 'path';
import fs from 'fs';
import dns from 'node:dns/promises';
import net from 'node:net';
import { fileURLToPath } from 'url';
import { setupNews } from './news.js';
import { setupSEO } from './seo.js';

const __dir = path.dirname(fileURLToPath(import.meta.url));

const E = process.env;
const missing = ['TELEGRAM_BOT_TOKEN','WEBHOOK_SECRET','OWNER_EMAILS','FIREBASE_SERVICE_ACCOUNT'].filter(k => !E[k]);
if (missing.length) { console.error('Missing environment variables:', missing.join(', '), '\nAdd them in Render -> your service -> Environment, then redeploy.'); process.exit(1); }
if (E.WEBHOOK_SECRET.length < 16) { console.error('WEBHOOK_SECRET must be at least 16 characters'); process.exit(1); }
if ((E.AI_PROVIDER || '').toLowerCase() === 'openai' && E.OPENAI_API_KEY && !E.OPENAI_MODEL) { console.error('OPENAI_MODEL is required when AI_PROVIDER=openai'); process.exit(1); }
process.on('unhandledRejection', e => console.error('unhandledRejection', e));
let serviceAccount;
try { serviceAccount = JSON.parse(E.FIREBASE_SERVICE_ACCOUNT.trim()); }
catch (e) { console.error('FIREBASE_SERVICE_ACCOUNT is not valid JSON. Paste the whole service-account JSON on ONE line, without extra quotes.'); process.exit(1); }
if (serviceAccount.private_key) serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
const PUBLIC = (E.PUBLIC_URL || E.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');   // Render sets RENDER_EXTERNAL_URL by itself
admin.initializeApp({ credential: admin.credential.cert(serviceAccount), storageBucket: serviceAccount.project_id + '.firebasestorage.app' });
const db = admin.firestore(), auth = admin.auth(), FV = admin.firestore.FieldValue;
const OWNERS = (E.OWNER_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const TG = `https://api.telegram.org/bot${E.TELEGRAM_BOT_TOKEN}`;
// The web API key is public by design (it is also inside public/firebase-config.js).
let WEB_KEY = E.FIREBASE_API_KEY || '';
if (!WEB_KEY) { try { WEB_KEY = (fs.readFileSync(path.join(__dir, 'public', 'firebase-config.js'), 'utf8').match(/apiKey\s*:\s*"([^"]+)"/) || [])[1] || ''; } catch {} }

/* ---------- e-mail ----------
   Render's FREE plan blocks SMTP ports (25/465/587), so the default is an HTTPS e-mail API (Brevo or Resend, port 443).
   Plain SMTP still works on a paid Render plan or any other host. */
const BREVO = E.BREVO_API_KEY || '', RESEND = E.RESEND_API_KEY || '';
const GAS_URL = E.MAIL_WEBHOOK_URL || '', GAS_SECRET = E.MAIL_WEBHOOK_SECRET || '';   // Google Apps Script relay: sends from your own Gmail, no domain needed
const SMTP_PORT = Number(E.SMTP_PORT || 465);
const mailer = E.SMTP_HOST ? nodemailer.createTransport({
  host: E.SMTP_HOST, port: SMTP_PORT, secure: SMTP_PORT === 465, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
  auth: { user: E.SMTP_USER, pass: (E.SMTP_PASS || '').replace(/\s+/g, '') }   // Gmail app passwords are shown with spaces
}) : null;
const FROM_EMAIL = E.MAIL_FROM || E.SMTP_USER || '';
const FROM_NAME = E.MAIL_FROM_NAME || 'KinoQuiz';
const mailOn = !!(GAS_URL && GAS_SECRET || (BREVO || RESEND) && FROM_EMAIL || mailer);
const mailKind = GAS_URL && GAS_SECRET ? 'gmail-relay' : BREVO && FROM_EMAIL ? 'brevo' : RESEND && FROM_EMAIL ? 'resend' : mailer ? 'smtp' : 'OFF';
const MAIL_TIMEOUT = Number(E.MAIL_TIMEOUT_MS) || 20000;   // a stuck e-mail service must not freeze the bot
let lastMailErr = '';   // why the last e-mail failed (shown to the team in Telegram, never to customers)
async function mail(to, subject, text) {
  if (!mailOn) { lastMailErr = 'e-mail is not configured'; return false; }
  try {
    if (mailKind === 'gmail-relay') {
      const r = await fetch(GAS_URL, { method: 'POST', redirect: 'follow', signal: AbortSignal.timeout(MAIL_TIMEOUT), headers: { 'content-type': 'text/plain' },   // Apps Script answers with a 302; fetch follows it
        body: JSON.stringify({ secret: GAS_SECRET, name: FROM_NAME, to, subject, text }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error('gmail-relay ' + r.status + ' ' + (j.error || 'reply was not JSON: in Apps Script use Deploy -> Manage deployments -> New version, Who has access: Anyone'));
    } else if (mailKind === 'brevo') {
      const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', signal: AbortSignal.timeout(MAIL_TIMEOUT), headers: { 'api-key': BREVO, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { name: FROM_NAME, email: FROM_EMAIL }, to: [{ email: to }], subject, textContent: text }) });
      if (!r.ok) throw new Error('brevo ' + r.status + ' ' + (await r.text()).slice(0, 300));
    } else if (mailKind === 'resend') {
      const r = await fetch('https://api.resend.com/emails', { method: 'POST', signal: AbortSignal.timeout(MAIL_TIMEOUT), headers: { authorization: 'Bearer ' + RESEND, 'content-type': 'application/json' },
        body: JSON.stringify({ from: `${FROM_NAME} <${FROM_EMAIL}>`, to: [to], subject, text }) });
      if (!r.ok) throw new Error('resend ' + r.status + ' ' + (await r.text()).slice(0, 300));
    } else await mailer.sendMail({ from: `${FROM_NAME} <${FROM_EMAIL}>`, to, subject, text });
    lastMailErr = ''; return true;
  } catch (e) { lastMailErr = e.name === 'TimeoutError' ? `no answer from the e-mail service within ${MAIL_TIMEOUT / 1000} s` : String(e.message || e).slice(0, 200); console.error('mail failed:', lastMailErr); return false; }
}

/* ---------- small helpers ---------- */
const tg = (method, body) => fetch(`${TG}/${method}`, { method: 'POST', signal: AbortSignal.timeout(12000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
// Sends a Telegram message. Failures are LOGGED (they used to vanish silently); a text Telegram cannot parse as HTML is re-sent as plain text.
const say = async (chat_id, text, extra = {}) => {
  try {
    const body = { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra };
    let r = await tg('sendMessage', body);
    if (r && !r.ok && /parse entities/i.test(r.description || '')) r = await tg('sendMessage', { ...body, parse_mode: undefined, text: String(text).replace(/<[^>]+>/g, '') });
    if (r && !r.ok) console.error('telegram sendMessage failed:', r.error_code, r.description, '| chat', chat_id);
    return r;
  } catch (e) { console.error('telegram sendMessage error:', e.message); return null; }
};
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const lower = s => String(s || '').trim().toLowerCase();
const isEmail = s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 120;
const SAFE = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const randomPw = (n = 10) => Array.from({ length: n }, () => SAFE[crypto.randomInt(SAFE.length)]).join('');
const tempPw = () => randomPw(10);
const sha = s => crypto.createHash('sha256').update('kq:' + s).digest('hex');
const sameHash = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const RESERVED = ['admin', 'administrator', 'owner', 'kinoquiz', 'support', 'root', 'moderator', 'system', 'null', 'undefined'];
const USERNAME_RE = /^[A-Za-z0-9._-]{3,24}$/;
const TEMP_TTL = 24 * 3600 * 1000;   // a temporary password stops working after 24 hours

const buckets = new Map();   // simple in-memory rate limiter (one Render instance)
function allow(key, max, windowMs) {
  const now = Date.now(), a = (buckets.get(key) || []).filter(t => now - t < windowMs);
  if (a.length >= max) { buckets.set(key, a); return false; }
  a.push(now); buckets.set(key, a); if (buckets.size > 20000) buckets.clear(); return true;
}
const refund = key => { const a = buckets.get(key); if (a && a.length) a.pop(); };   // a failed attempt (our fault) must not use up the person's tries
// req.ip is the address the proxy saw (trust proxy = 1). The first X-Forwarded-For value is supplied by the visitor and could be faked to dodge the limits.
const ipOf = req => String(req.ip || req.socket?.remoteAddress || '').trim();

async function chatOf(uid) { const s = await db.doc('tgLinks/' + uid).get(); return s.exists ? s.data().chatId : null; }
async function adminChats() {
  const snap = await db.collection('users').where('role', 'in', ['admin', 'owner']).get();
  return (await Promise.all(snap.docs.map(d => chatOf(d.id)))).filter(Boolean);
}
// Where support messages from customers go: the Telegram group in SUPPORT_GROUP_ID, otherwise each admin's own chat.
const SUPPORT_GROUP = String(E.SUPPORT_GROUP_ID || '').trim();
const HUMAN_MIN = Math.max(1, Number(E.HUMAN_MODE_MIN) || 30);   // minutes the AI stays quiet after a team member answers
async function supportChats() { return SUPPORT_GROUP ? [SUPPORT_GROUP] : adminChats(); }

/* ---------- notifications: updates and alerts reach people through the bot (@KinoQuizofficial_bot), never by e-mail ---------- */
const SITE = (E.SITE_ORIGIN || PUBLIC || '').replace(/\/+$/, '');
const NT = {
  friendReq: { en: n => '👥 <b>' + n + '</b> sent you a friend request on KinoQuiz. Open <b>Friends</b> on the site to accept.', ru: n => '👥 <b>' + n + '</b> отправил(а) вам запрос в друзья на KinoQuiz. Откройте «Друзья» на сайте, чтобы принять.', uz: n => '👥 <b>' + n + '</b> sizga KinoQuiz’da do‘stlik so‘rovini yubordi. Qabul qilish uchun saytda <b>Do‘stlar</b> bo‘limini oching.' },
  friendOk: { en: n => '✅ <b>' + n + '</b> and you are now friends on KinoQuiz.', ru: n => '✅ Теперь вы с <b>' + n + '</b> друзья на KinoQuiz.', uz: n => '✅ Endi siz <b>' + n + '</b> bilan KinoQuiz’da do‘stsiz.' },
  invite: { en: (n, code) => '🎮 <b>' + n + '</b> invited you to play on KinoQuiz!\nRoom code: <code>' + code + '</code>\nOpen the site → Play with friends → enter the code.', ru: (n, code) => '🎮 <b>' + n + '</b> приглашает вас играть в KinoQuiz!\nКод комнаты: <code>' + code + '</code>\nОткройте сайт → Играть с друзьями → введите код.', uz: (n, code) => '🎮 <b>' + n + '</b> sizni KinoQuiz’da o‘ynashga taklif qildi!\nXona kodi: <code>' + code + '</code>\nSaytni oching → Do‘stlar bilan o‘ynash → kodni kiriting.' },
  stopHint: { en: '🔕 /stop turns these messages off', ru: '🔕 /stop — отключить эти сообщения', uz: '🔕 /stop — bu xabarlarni o‘chirish' },
};
async function chatWants(chat) { try { const s = await db.doc('tgPrefs/' + chat).get(); return !(s.exists && s.data().notify === false); } catch { return true; } }
// Personal notification for one account. Silent when the person has not connected Telegram or switched notifications off.
async function notifyUid(uid, make) {
  try {
    const chat = await chatOf(uid); if (!chat || !(await chatWants(chat))) return false;
    const lang = (await savedLang(chat)) || 'en';
    const r = await say(chat, make(lang)); return !!(r && r.ok);
  } catch (e) { console.error('notify failed:', e.message); return false; }
}
async function subscribers() {
  const snap = await db.collection('tgPrefs').get();
  return snap.docs.filter(d => /^\d+$/.test(d.id) && d.data().notify !== false).map(d => ({ chat: d.id, lang: ['uz', 'ru', 'en'].includes(d.data().lang) ? d.data().lang : 'en' }));
}
// Sends make(lang) to every subscriber, paced for Telegram's limits; a chat that blocked the bot is switched off.
async function broadcast(make) {
  const subs = await subscribers(); let sent = 0;
  for (const s of subs) {
    const r = await say(s.chat, make(s.lang));
    if (r && r.ok) sent++; else if (r && r.error_code === 403) db.doc('tgPrefs/' + s.chat).set({ notify: false }, { merge: true }).catch(() => {});
    await new Promise(ok => setTimeout(ok, 60));
  }
  return { sent, total: subs.length };
}
async function broadcastNews(list) {
  if (E.NEWS_PUSH === '0') return;
  const max = Math.max(1, Number(E.NEWS_PUSH_MAX) || 2);
  for (const s of [...list].sort((a, b) => (b.imp || 0) - (a.imp || 0)).slice(0, max)) {
    const r = await broadcast(lang => { const t = (s.tr && (s.tr[lang] || s.tr.en)) || {}; return '📰 <b>' + esc(t.title || '') + '</b>\n' + esc(t.about || '') + '\n\n<a href="' + esc(s.url) + '">' + esc(s.source) + '</a>' + (SITE ? ' · ' + SITE + '/#news' : '') + '\n' + NT.stopHint[lang]; });
    console.log('news push:', s.id, r.sent + '/' + r.total);
  }
}
// "/announce" (owners/admins): preview first, then one tap sends it to every subscriber. Optional per-language text: "uz: ... ru: ... en: ...".
const pendingAnn = new Map();
function parseAnnounce(body) {
  const re = /(?:^|\n)\s*(uz|ru|en)\s*:\s*/gi, idx = []; let m;
  while ((m = re.exec(body))) idx.push({ lang: m[1].toLowerCase(), start: m.index, end: re.lastIndex });
  if (!idx.length) return { all: body.trim() };
  const parts = {}; idx.forEach((x, i) => { parts[x.lang] = body.slice(x.end, i + 1 < idx.length ? idx[i + 1].start : undefined).trim(); });
  return parts;
}
const annText = (parts, lang) => parts[lang] || parts.en || parts.ru || parts.uz || parts.all || '';
async function startAnnounce(chat, body) {
  const parts = parseAnnounce(String(body || '').slice(0, 3000));
  if (!annText(parts, 'en')) return say(chat, 'Usage: /announce your update text\nOr per language:\n/announce uz: ... \nru: ... \nen: ...');
  const id = crypto.randomBytes(4).toString('hex'); pendingAnn.set(id, { parts, exp: Date.now() + 15 * 60e3, chat });
  if (pendingAnn.size > 50) pendingAnn.clear();
  const n = (await subscribers()).length;
  return say(chat, '📢 <b>Preview</b> (' + n + ' subscribers):\n\n' + esc(annText(parts, 'en')), { reply_markup: { inline_keyboard: [[{ text: '✅ Send to ' + n, callback_data: 'ann:go:' + id }, { text: '✖ Cancel', callback_data: 'ann:no:' + id }]] } });
}
async function handleAnnounceCb(cb, act, id, reply) {
  const chat = cb.message?.chat?.id, inGroup = SUPPORT_GROUP && String(chat) === SUPPORT_GROUP;
  if (!inGroup && !(await adminChats()).includes(chat)) return reply('Not allowed', true);
  const p = pendingAnn.get(id); pendingAnn.delete(id);
  await tg('editMessageReplyMarkup', { chat_id: chat, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
  if (!p || p.exp < Date.now()) return reply('Expired, send /announce again', true);
  if (act !== 'go') return reply('Cancelled');
  await reply('Sending…');
  const r = await broadcast(lang => '📢 ' + esc(annText(p.parts, lang)) + '\n\n' + NT.stopHint[lang]);
  return say(chat, '✅ Announcement sent to ' + r.sent + ' of ' + r.total + ' chats.');
}

// Built-in answers used only when the AI service cannot be reached, so a customer never waits for a person.
const FAQ = {
  pass: { re: /parol|парол|password|forgot|reset|tikla|восстан|войти|kira olm|login/i,
    en: 'To recover your password send /forgot here and enter your username or e-mail. A temporary password is sent only if this Telegram chat is linked to that account. Otherwise use a one-time recovery code on the site (Forgot Password).',
    ru: 'Чтобы восстановить пароль, отправьте сюда /forgot и введите логин или e-mail. Временный пароль приходит, только если этот Telegram привязан к аккаунту. Иначе используйте одноразовый код восстановления на сайте («Забыли пароль»).',
    uz: 'Parolni tiklash uchun shu yerga /forgot yuboring va login yoki e-mailni kiriting. Vaqtinchalik parol faqat bu Telegram hisobga ulangan bo‘lsa yuboriladi. Aks holda saytdagi “Parolni unutdim” bo‘limida bir martalik tiklash kodidan foydalaning.' },
  pay: { re: /to.?lov|оплат|pay|buy|sotib|купи|заказ|buyurtma|order|karta|card|чек|chek|receipt|store|do.?kon|магазин|shop/i,
    en: 'How to buy: open the Store page on the site, add products to the cart, check out, then open the “Pay in Telegram” link. Transfer the total by card and send a photo of the receipt here. After the receipt is checked, I will message you here with the result.',
    ru: 'Как купить: откройте «Магазин» на сайте, добавьте товары в корзину, оформите заказ и откройте ссылку «Оплатить в Telegram». Переведите сумму на карту и пришлите сюда фото чека. После проверки чека я напишу вам результат здесь.',
    uz: 'Qanday sotib olinadi: saytdagi “Do‘kon” sahifasida mahsulotni savatga qo‘shing, buyurtma bering va “Telegramda to‘lash” havolasini oching. Summani kartaga o‘tkazib, chek rasmini shu yerga yuboring. Chek tekshirilgach, natijani shu yerda yozaman.' },
  quiz: { re: /./,
    en: 'KinoQuiz has movie quizzes with 6 rounds (warm-up, pictures, music, actors, rebus, quotes), live play with friends, and movie news. A 7th round is coming soon. Ask me anything about it, or send /help for commands. (My smart answers are catching their breath for a moment, please try again shortly.)',
    ru: 'В KinoQuiz есть киновикторины из 6 раундов (разминка, картинки, музыка, актёры, персонаж и предмет, цитаты), игра с друзьями онлайн и новости кино. Скоро появится 7-й раунд. Спрашивайте, или отправьте /help. (Мои умные ответы на минуту недоступны, попробуйте чуть позже.)',
    uz: 'KinoQuiz’da 6 bosqichli kino viktorinalar (qizish, rasmlar, musiqa, aktyorlar, qahramon va narsa, iqtiboslar), do‘stlar bilan jonli o‘yin va kino yangiliklari bor. Tez orada 7-bosqich qo‘shiladi. Savol bering yoki /help yuboring. (Aqlli javoblarim hozir bir ozga mavjud emas, birozdan keyin urinib ko‘ring.)' },
};
const faqAnswer = (lang, text) => { const hit = ['pass', 'pay'].find(k => FAQ[k].re.test(text)) || 'quiz'; return FAQ[hit][lang] || FAQ[hit].en; };

// What the AI may tell this person about their own orders (read from the database, never guessed).
async function ordersContext(chat) {
  const found = new Map();
  for (const d of (await db.collection('orders').where('chatId', '==', chat).get()).docs) found.set(d.id, d);
  for (const l of (await db.collection('tgLinks').where('chatId', '==', chat).get()).docs)
    for (const d of (await db.collection('orders').where('uid', '==', l.id).get()).docs) found.set(d.id, d);
  const PAY = { unpaid: 'waiting for payment', review: 'receipt received, being checked', paid: 'paid and confirmed', rejected: 'payment could not be confirmed, a clearer receipt is needed' };
  return [...found.values()].sort((a, b) => b.data().createdAt - a.data().createdAt).slice(0, 3)
    .map(d => { const o = d.data(); return 'Order ' + o.code + ': ' + o.lines + '; total $' + Number(o.total).toFixed(2) + '; payment: ' + (PAY[o.pay] || o.pay) + '; status: ' + o.status; }).join('\n');
}
async function claimUsername(name, uid) {
  const ref = db.doc('usernames/' + name.toLowerCase());
  try { await ref.create({ uid }); return true; }
  catch { const s = await ref.get(); return s.exists && s.data().uid === uid; }
}
async function pickUsername(base, uid) {
  base = String(base || 'user').replace(/[^\w.-]/g, '').slice(0, 20);
  if (base.length < 3) base = (base + 'user').slice(0, 20);
  for (let i = 0; i < 30; i++) {
    const n = i ? base + (1000 + crypto.randomInt(9000)) : base;
    if (RESERVED.includes(n.toLowerCase())) continue;
    if (await claimUsername(n, uid)) return n;
  }
  throw new Error('could not pick a username');
}
// Login name OR e-mail -> Firebase user (or null).
async function findUser(identifier) {
  const id = lower(identifier).replace(/^@/, ''); if (!id) return null;
  try {
    if (id.includes('@')) return await auth.getUserByEmail(id);
    const s = await db.doc('usernames/' + id).get();
    return s.exists ? await auth.getUser(s.data().uid) : null;
  } catch { return null; }
}
// Gives the person a one-time temporary password; they MUST change it at the next login.
async function issueTemp(uid) {
  const pw = tempPw();
  await auth.updateUser(uid, { password: pw });
  await Promise.all([   // independent of each other -> run together (was 2 extra round trips in a row)
    auth.revokeRefreshTokens(uid).catch(e => console.error('refresh-token revoke after temp reset:', e.message)),
    db.doc('users/' + uid).set({ mustChange: true, tempAt: Date.now() }, { merge: true })
  ]);
  return pw;
}

/* ---------- owner accounts ---------- */
// Owner = an e-mail listed in OWNER_EMAILS. Owners are created/claimed by the SERVER, never by public sign-up,
// so nobody can register with an owner's address and steal the role.
async function ensureOwner(email) {
  const initial = E.OWNER_INITIAL_PASSWORD && E.OWNER_INITIAL_PASSWORD.length >= 8 ? E.OWNER_INITIAL_PASSWORD : null;
  let u, created = false, usedInitial = false, claimed = false;
  try { u = await auth.getUserByEmail(email); }
  catch {
    usedInitial = !!initial;
    u = await auth.createUser({ email, password: initial || randomPw(24), emailVerified: true }); created = true;
  }
  const ref = db.doc('users/' + u.uid), d = (await ref.get()).data() || {};
  if (!created && d.role !== 'owner' && !d.seeded) {
    // The account existed before the server claimed it (e.g. self-registered on the site, which only gave "member").
    // Reset its password so only the real mailbox owner can get in (using OWNER_INITIAL_PASSWORD or a previously configured recovery method), and sign out old sessions.
    usedInitial = !!initial;
    await auth.updateUser(u.uid, { password: initial || randomPw(24), emailVerified: true });
    await auth.revokeRefreshTokens(u.uid); claimed = true;
    console.log('owner account claimed:', email, usedInitial ? '-> sign in with OWNER_INITIAL_PASSWORD' : '-> set OWNER_INITIAL_PASSWORD in Render to regain initial access');
  }
  if ((u.customClaims || {}).role !== 'owner') await auth.setCustomUserClaims(u.uid, { ...(u.customClaims || {}), role: 'owner' });
  const username = d.username && await claimUsername(d.username, u.uid) ? d.username : await pickUsername(email.split('@')[0], u.uid);
  const patch = { email, username, role: 'owner', seeded: true };
  if (created || claimed) patch.mustChange = usedInitial;
  await ref.set(patch, { merge: true });
  return { uid: u.uid, created, usedInitial, claimed };
}

/* ---------- HTTP API ---------- */
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
// v27 security headers (a safe set: they do not restrict the scripts the site already uses)
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Content-Security-Policy': "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'"
  });
  next();
});
// v27 general limit on the API: 240 requests a minute per visitor address
app.use('/api', (req, res, next) => allow('api:' + ipOf(req), 240, 60e3) ? next() : res.status(429).json({ code: 'rate', error: 'Too many requests, slow down.' }));
app.use(express.json({ limit: '50kb' }));
const ORIGINS = [...(E.SITE_ORIGIN || '').split(','), PUBLIC, 'https://' + serviceAccount.project_id + '.web.app', 'https://' + serviceAccount.project_id + '.firebaseapp.com']
  .map(x => x.trim().replace(/\/+$/, '')).filter(Boolean);
app.use((req, res, next) => {
  const o = req.headers.origin;
  res.set({ 'Access-Control-Allow-Origin': o && ORIGINS.includes(o) ? o : ORIGINS[0] || '*', 'Vary': 'Origin', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' });
  if (req.method === 'OPTIONS') return res.sendStatus(204); next();
});
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(e => { console.error(e); res.status(500).json({ error: 'server error', code: 'server/error' }); });
// v28 SEO: compression, meta tags, content pages, sitemap and robots - registered BEFORE the static files so "/" and "/uz/" get proper tags
try { const { default: compression } = await import('compression'); app.use(compression()); } catch { console.log('seo: install the "compression" package to gzip pages (npm install)'); }
setupSEO({ app, db, wrap, origin: (E.SITE_ORIGIN || '').split(',')[0].trim() || PUBLIC, dir: path.join(__dir, 'public') });
app.use(express.static(path.join(__dir, 'public'), { index: false, setHeaders: (res, f) => {
  if (/\.(html|js|css|webmanifest)$/.test(f)) res.setHeader('Cache-Control', 'no-cache, must-revalidate');         // phones always re-check the page and scripts
  else if (/\.(png|jpe?g|gif|webp|svg|ico|mp3|woff2?)$/.test(f)) res.setHeader('Cache-Control', 'public, max-age=604800');   // pictures and sound: one week
} }));
const needUser = async (req, res, next) => {
  try { req.user = await auth.verifyIdToken((req.headers.authorization || '').replace('Bearer ', '')); next(); }
  catch { res.status(401).json({ error: 'unauthorized', code: 'auth/unauthorized' }); }
};
// The role is read from the database (not from the token), so a promotion works immediately.
const needOwner = async (req, res, next) => {
  const d = (await db.doc('users/' + req.user.uid).get()).data() || {};
  d.role === 'owner' ? next() : res.status(403).json({ error: 'owners only' });
};

app.get('/healthz', (_, res) => res.send('KinoQuiz server OK'));
app.get('/api/status', (_, res) => res.json({ mail: mailOn, mailProvider: mailKind, bot: true, ai: !!AI_KEY }));

// Public sign-up. The server guarantees BOTH the e-mail and the username are unique.
app.post('/api/register', wrap(async (req, res) => {
  if (!allow('reg:' + ipOf(req), 10, 3600e3)) return res.status(429).json({ code: 'rate', error: 'Too many attempts, try later.' });
  const email = lower(req.body.email), username = String(req.body.username || '').trim(), pw = String(req.body.password || '');
  if (!isEmail(email)) return res.status(400).json({ code: 'bad-email', error: 'Invalid email' });
  if (!USERNAME_RE.test(username)) return res.status(400).json({ code: 'bad-username', error: 'Invalid username' });
  if (pw.length < 6 || pw.length > 128) return res.status(400).json({ code: 'bad-password', error: 'Invalid password' });
  if (OWNERS.includes(email)) { await ensureOwner(email).catch(() => {}); return res.status(409).json({ code: 'email-taken', error: 'Email taken' }); }
  if (RESERVED.includes(username.toLowerCase())) return res.status(409).json({ code: 'username-taken', error: 'Username taken' });
  const uref = db.doc('usernames/' + username.toLowerCase());
  if ((await uref.get()).exists) return res.status(409).json({ code: 'username-taken', error: 'Username taken' });
  let u;
  try { u = await auth.createUser({ email, password: pw }); }
  catch (e) { if (e.code === 'auth/email-already-exists') return res.status(409).json({ code: 'email-taken', error: 'Email taken' }); throw e; }
  try { await uref.create({ uid: u.uid }); }
  catch { await auth.deleteUser(u.uid).catch(() => {}); return res.status(409).json({ code: 'username-taken', error: 'Username taken' }); }
  await db.doc('users/' + u.uid).set({ email, username, role: 'user', mustChange: false, createdAt: FV.serverTimestamp() });
  res.json({ ok: true });
}));

// Sign-in by USERNAME: checks the password and hands back the e-mail so the site can sign in with Firebase.
app.post('/api/resolve-login', wrap(async (req, res) => {
  const id = lower(req.body.identifier), pw = String(req.body.password || '');
  if (!allow('rl:' + ipOf(req), 30, 600e3) || !allow('rl:' + id, 10, 600e3)) return res.status(429).json({ code: 'rate', error: 'Too many attempts' });
  const u = await findUser(id), bad = () => res.status(401).json({ code: 'auth/invalid-credential', error: 'Wrong login or password' });
  if (!u || !u.email || !pw || !WEB_KEY) return bad();
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${WEB_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: u.email, password: pw, returnSecureToken: false })
  });
  return r.ok ? res.json({ email: u.email }) : bad();
}));

// Telegram-first account recovery. No email is sent and no password is changed by an unauthenticated request.
// Users generate one-time recovery codes while signed in (after recent password re-authentication).
app.post('/api/recovery/codes', needUser, wrap(async (req, res) => {
  const age = Math.floor(Date.now() / 1000) - Number(req.user.auth_time || 0);
  if (!req.user.auth_time || age < 0 || age > 300) return res.status(401).json({ code: 'recent-login-required', error: 'Please sign in again to create recovery codes.' });
  if (!allow('recovery-generate:' + req.user.uid, 3, 3600e3)) return res.status(429).json({ code: 'rate', error: 'Too many code generations. Try again later.' });
  const codes = Array.from({ length: 10 }, () => crypto.randomBytes(10).toString('hex').toUpperCase());
  await db.doc('recoveryCodes/' + req.user.uid).set({ hashes: codes.map(sha), createdAt: Date.now(), updatedAt: Date.now() });
  res.json({ ok: true, codes, count: codes.length }); // plaintext is returned once only; Firestore stores hashes
}));

// Redeem a one-time recovery code. The same response is used for unknown accounts and invalid codes.
app.post('/api/recovery/redeem', wrap(async (req, res) => {
  const id = lower(req.body.identifier).replace(/^@/, ''), code = String(req.body.code || '').replace(/[\s-]/g, '').toUpperCase();
  const password = String(req.body.password || '');
  if (!id || !/^[A-F0-9]{20}$/.test(code) || password.length < 10 || password.length > 128)
    return res.status(400).json({ code: 'recovery-invalid', error: 'Check your login, recovery code and new password (at least 10 characters).' });
  const key = sha(id);
  if (!allow('recovery-ip:' + ipOf(req), 8, 3600e3) || !allow('recovery-id:' + key, 5, 3600e3))
    return res.status(429).json({ code: 'rate', error: 'Too many attempts. Try again later.' });
  const u = await findUser(id);
  if (!u) return res.status(400).json({ code: 'recovery-invalid', error: 'Login or recovery code is incorrect.' });
  const ref = db.doc('recoveryCodes/' + u.uid), wanted = sha(code);
  const consumed = await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const data = snap.data(), hashes = Array.isArray(data.hashes) ? data.hashes.slice() : [];
    const i = hashes.findIndex(h => sameHash(String(h), wanted));
    if (i < 0) return false;
    hashes.splice(i, 1);
    tx.set(ref, { hashes, updatedAt: Date.now() }, { merge: true });
    return true;
  });
  if (!consumed) return res.status(400).json({ code: 'recovery-invalid', error: 'Login or recovery code is incorrect.' });
  try {
    await auth.updateUser(u.uid, { password });
  } catch (e) {
    console.error('recovery password update failed:', e.message);
    return res.status(500).json({ code: 'recovery-update-failed', error: 'The code was accepted but the password could not be updated. Contact support.' });
  }
  await auth.revokeRefreshTokens(u.uid).catch(e => console.error('refresh-token revoke after recovery:', e.message));
  await db.doc('users/' + u.uid).set({ mustChange: false, passwordResetAt: Date.now() }, { merge: true }).catch(e => console.error('recovery profile update failed:', e.message));
  note('site-recovery-code', id, 'verified', 'one-time recovery code redeemed');
  res.json({ ok: true });
}));

// Existing users without Telegram or recovery codes can request a human review.
// The request never resets a password automatically. An admin must independently verify ownership.
app.post('/api/recovery/request', wrap(async (req, res) => {
  const id = lower(req.body.identifier).replace(/^@/, '');
  if (!id || id.length > 120) return res.status(400).json({ code: 'bad-request', error: 'Enter your account login or email.' });
  if (!allow('recovery-help-ip:' + ipOf(req), 3, 3600e3) || !allow('recovery-help-id:' + sha(id), 2, 24 * 3600e3))
    return res.status(429).json({ code: 'rate', error: 'Too many requests. Try again later.' });
  const u = await findUser(id);
  const ticket = crypto.randomBytes(4).toString('hex').toUpperCase();
  const profile = u ? ((await db.doc('users/' + u.uid).get()).data() || {}) : {};
  await db.doc('recoveryTickets/' + ticket).create({
    uid: u ? u.uid : null, username: u ? String(profile.username || '') : '',
    email: u ? String(u.email || '') : '', status: 'pending', createdAt: Date.now(), exp: Date.now() + 48 * 3600e3
  });
  alertTeam(`🛡️ <b>KinoQuiz account recovery review</b>
Ticket: <code>${ticket}</code>
Identifier: <code>${esc(maskEmail(id))}</code>
Account: <code>${esc(u ? (profile.username || 'matched account') : 'no matching account')}</code> · ${u ? esc(maskEmail(u.email)) : '—'}
Do not disclose account existence. Independently verify identity before using /recoveryapprove ${ticket}; otherwise use /recoveryreject ${ticket}.`).catch(e => console.error('recovery ticket alert:', e.message));
  if (!u) console.log('recovery help request: unknown account, ticket', ticket);
  res.json({ ok: true, ticket, message: 'Request received. If the account exists, the team will review it.' });
}));

// Called by the site right after every sign-in: the SERVER decides the role (owner/admin/member).
app.post('/api/session', needUser, wrap(async (req, res) => {
  const u = await auth.getUser(req.user.uid), email = lower(u.email), ref = db.doc('users/' + u.uid);
  let d = (await ref.get()).data();
  if (OWNERS.includes(email) && (!d || d.role !== 'owner')) {
    const r = await ensureOwner(email);
    // A self-registered account with an owner's e-mail was just reset: the real owner must use OWNER_INITIAL_PASSWORD or a previously configured recovery method.
    if (r.claimed) return res.status(403).json({ code: 'owner-claimed', error: 'Owner account was reset. Use OWNER_INITIAL_PASSWORD or contact the owner administrator.' });
    d = (await ref.get()).data();
  }
  if (!d) {   // account without a profile document (older sign-ups)
    d = { email, username: await pickUsername(email.split('@')[0], u.uid), role: 'user', mustChange: false, createdAt: FV.serverTimestamp() };
    await ref.set(d);
  }
  if (d.mustChange === true && d.tempAt && Date.now() - d.tempAt > TEMP_TTL) {
    await auth.updateUser(u.uid, { password: randomPw(24) }); await auth.revokeRefreshTokens(u.uid);
    await ref.set({ mustChange: false }, { merge: true });
    return res.status(403).json({ code: 'temp-expired', error: 'Temporary password expired' });
  }
  if ((u.customClaims || {}).role !== d.role) await auth.setCustomUserClaims(u.uid, { ...(u.customClaims || {}), role: d.role });
  res.json({ role: d.role, username: d.username, email, playerId: await ensurePid(u.uid) });
}));

// A signed-in member changes their own login name (the e-mail stays as it is).
app.post('/api/username', needUser, wrap(async (req, res) => {
  const uid = req.user.uid, name = String(req.body.username || '').trim();
  if (!allow('un:' + uid, 10, 3600e3)) return res.status(429).json({ code: 'rate', error: 'Too many attempts, try later.' });
  if (!USERNAME_RE.test(name)) return res.status(400).json({ code: 'bad-username', error: 'Invalid username' });
  if (RESERVED.includes(name.toLowerCase())) return res.status(409).json({ code: 'username-taken', error: 'Username taken' });
  const uref = db.doc('users/' + uid), old = String(((await uref.get()).data() || {}).username || '');
  if (old.toLowerCase() === name.toLowerCase()) { await uref.set({ username: name }, { merge: true }); return res.json({ ok: true, username: name }); }   // only the letter case changed
  try { await db.doc('usernames/' + name.toLowerCase()).create({ uid }); }
  catch { return res.status(409).json({ code: 'username-taken', error: 'Username taken' }); }
  await uref.set({ username: name }, { merge: true });
  if (old) { const oref = db.doc('usernames/' + old.toLowerCase()), os = await oref.get(); if (os.exists && os.data().uid === uid) await oref.delete(); }
  res.json({ ok: true, username: name });
}));

// "Read any link": for a web page (IMDb, Pinterest, a blog...) find its preview picture. Only the picture address is returned.
const privateIp = ip => {
  if (net.isIPv4(ip)) { const [a, b] = ip.split('.').map(Number); return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168); }
  const x = ip.toLowerCase(); return x === '::' || x === '::1' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe80') || (x.startsWith('::ffff:') && privateIp(x.slice(7)));
};

/* ---------- player ID: every account gets its own unique 8-digit number (shown in the lobby, searchable by friends) ---------- */
async function ensurePid(uid) {
  const ref = db.doc('users/' + uid), d = (await ref.get()).data() || {};
  if (d.playerId) return d.playerId;
  for (let i = 0; i < 25; i++) {
    const id = String(10000000 + crypto.randomInt(90000000));   // 8 digits, never starts with 0
    try { await db.doc('playerIds/' + id).create({ uid }); } catch { continue; }
    const fresh = (await ref.get()).data() || {};
    if (fresh.playerId) { await db.doc('playerIds/' + id).delete().catch(() => {}); return fresh.playerId; }   // another request won the race
    await ref.set({ playerId: id }, { merge: true }); return id;
  }
  return null;
}

/* ---------- friends: only signed-in members can search, and only registered usernames are found ---------- */
const FRIEND_MAX = 100, ONLINE_MS = 150e3;
async function nameCards(uids, me) {
  if (!uids.length) return [];
  const [users, pres] = await Promise.all([
    db.getAll(...uids.map(u => db.doc('users/' + u))),
    db.getAll(...uids.map(u => db.doc('presence/' + u))),
  ]);
  const now = Date.now();
  return users.map((d, i) => d.exists && d.data().username
    ? { u: d.data().username, on: now - Number((pres[i].data() || {}).t || 0) < ONLINE_MS, ...(me ? { c: [me, uids[i]].sort().join('_') } : {}) } : null).filter(Boolean);
}
async function uidOfName(name) {
  const n = lower(name); if (!USERNAME_RE.test(n)) return null;
  const s = await db.doc('usernames/' + n).get(); return s.exists ? s.data().uid : null;
}
app.post('/api/friends/ping', needUser, wrap(async (req, res) => {
  if (allow('fp:' + req.user.uid, 12, 60e3)) await db.doc('presence/' + req.user.uid).set({ t: Date.now() });
  res.json({ ok: true });
}));
app.get('/api/friends', needUser, wrap(async (req, res) => {
  const s = await db.doc('friends/' + req.user.uid).get();
  const ids = ((s.data() || {}).list || []).slice(0, FRIEND_MAX);
  res.json({ friends: await nameCards(ids, req.user.uid) });
}));
app.get('/api/friends/search', needUser, wrap(async (req, res) => {
  if (!allow('fs:' + req.user.uid, 40, 60e3)) return res.status(429).json({ code: 'rate', error: 'Too many searches' });
  const q = lower(req.query.q);
  if (!/^[a-z0-9._-]{2,24}$/.test(q)) return res.json({ results: [] });
  if (/^\d{7,9}$/.test(q)) {   // exact player ID
    const s = await db.doc('playerIds/' + q).get(), uid = s.exists ? s.data().uid : null;
    return res.json({ results: uid && uid !== req.user.uid ? await nameCards([uid]) : [] });
  }
  const snap = await db.collection('usernames').orderBy(admin.firestore.FieldPath.documentId()).startAt(q).endAt(q + '\uf8ff').limit(10).get();
  const ids = snap.docs.map(d => d.data().uid).filter(u => u && u !== req.user.uid);
  res.json({ results: await nameCards(ids) });
}));
async function addBoth(a, b) {
  for (const [x, y] of [[a, b], [b, a]]) {
    const ref = db.doc('friends/' + x), cur = ((await ref.get()).data() || {}).list || [];
    if (!cur.includes(y)) { if (cur.length >= FRIEND_MAX) return false; await ref.set({ list: [...cur, y] }); }
  }
  return true;
}
// Adding a friend only SENDS A REQUEST; the other player must approve it (or have asked you first, then you are connected at once).
app.post('/api/friends/add', needUser, wrap(async (req, res) => {
  if (!allow('fa:' + req.user.uid, 30, 3600e3)) return res.status(429).json({ code: 'rate', error: 'Too many requests' });
  const me = req.user.uid, fid = await uidOfName(req.body.username);
  if (!fid || fid === me) return res.status(404).json({ code: 'no-user', error: 'Player not found' });
  const mine = ((await db.doc('friends/' + me).get()).data() || {}).list || [];
  if (mine.includes(fid)) return res.json({ ok: true, state: 'friends' });
  const inc = ((await db.doc('friendReq/' + me).get()).data() || {}).from || [];
  if (inc.includes(fid)) {
    if (!(await addBoth(me, fid))) return res.status(400).json({ code: 'too-many', error: 'Friend list is full' });
    await db.doc('friendReq/' + me).set({ from: inc.filter(x => x !== fid) });
    res.json({ ok: true, state: 'friends' });
    db.doc('users/' + me).get().then(s => notifyUid(fid, l => NT.friendOk[l](esc((s.data() || {}).username || 'Player')))).catch(() => {});
    return;
  }
  await db.doc('friendReq/' + fid).set({ from: FV.arrayUnion(me) }, { merge: true });
  res.json({ ok: true, state: 'sent' });
  db.doc('users/' + me).get().then(s => notifyUid(fid, l => NT.friendReq[l](esc((s.data() || {}).username || 'Player')))).catch(() => {});
}));
app.get('/api/friends/requests', needUser, wrap(async (req, res) => {
  const from = ((await db.doc('friendReq/' + req.user.uid).get()).data() || {}).from || [];
  res.json({ requests: await nameCards(from.slice(0, 50)) });
}));
app.post('/api/friends/respond', needUser, wrap(async (req, res) => {
  if (!allow('fr:' + req.user.uid, 60, 3600e3)) return res.status(429).json({ code: 'rate', error: 'Too many requests' });
  const me = req.user.uid, fid = await uidOfName(req.body.username); if (!fid) return res.json({ ok: true });
  const ref = db.doc('friendReq/' + me), from = ((await ref.get()).data() || {}).from || [];
  if (!from.includes(fid)) return res.json({ ok: true });
  if (req.body.accept === true && !(await addBoth(me, fid))) return res.status(400).json({ code: 'too-many', error: 'Friend list is full' });
  await ref.set({ from: from.filter(x => x !== fid) });
  res.json({ ok: true });
  if (req.body.accept === true) db.doc('users/' + me).get().then(s => notifyUid(fid, l => NT.friendOk[l](esc((s.data() || {}).username || 'Player')))).catch(() => {});
}));
app.post('/api/friends/remove', needUser, wrap(async (req, res) => {
  const fid = await uidOfName(req.body.username); if (!fid) return res.json({ ok: true });
  const ref = db.doc('friends/' + req.user.uid), cur = ((await ref.get()).data() || {}).list || [];
  await ref.set({ list: cur.filter(x => x !== fid) });
  const oref = db.doc('friends/' + fid), ocur = ((await oref.get()).data() || {}).list || [];
  await oref.set({ list: ocur.filter(x => x !== req.user.uid) });
  res.json({ ok: true });
}));

/* ---------- Akinator rooms: invite a friend (the server writes the friend's inbox; clients cannot) ---------- */
app.post('/api/rooms/invite', needUser, wrap(async (req, res) => {
  if (!allow('ri:' + req.user.uid, 20, 60e3)) return res.status(429).json({ code: 'rate', error: 'Too many invitations' });
  const code = String(req.body.code || '').toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(code)) return res.status(400).json({ code: 'bad-code', error: 'Bad room code' });
  let room = await db.doc('rooms/' + code).get(), game = 'akinator';
  if (!room.exists) { room = await db.doc('qrooms/' + code).get(); game = 'quiz'; }
  if (!room.exists || room.data().host !== req.user.uid || room.data().status !== 'lobby') return res.status(403).json({ code: 'not-host', error: 'Only the host of an open room can invite' });
  const fid = await uidOfName(req.body.username);
  if (!fid || fid === req.user.uid) return res.status(404).json({ code: 'no-user', error: 'Player not found' });
  await db.doc('inbox/' + fid).set({ code, from: room.data().hostName || 'Player', game, t: Date.now() });
  res.json({ ok: true });
  notifyUid(fid, l => NT.invite[l](esc(room.data().hostName || 'Player'), code));
}));

/* ---------- private messages between approved friends only (the server checks the friendship on every send) ---------- */
app.post('/api/chat/send', needUser, wrap(async (req, res) => {
  const me = req.user.uid;
  if (!allow('cs:' + me, 30, 60e3)) return res.status(429).json({ code: 'rate', error: 'Slow down' });
  const text = String(req.body.text || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!text) return res.status(400).json({ code: 'empty', error: 'Empty message' });
  const fid = await uidOfName(req.body.username); if (!fid || fid === me) return res.status(404).json({ code: 'no-user', error: 'Player not found' });
  const [a, b] = await Promise.all([db.doc('friends/' + me).get(), db.doc('friends/' + fid).get()]);
  if (!((a.data() || {}).list || []).includes(fid) || !((b.data() || {}).list || []).includes(me)) return res.status(403).json({ code: 'not-friends', error: 'You can only message approved friends' });
  const pair = [me, fid].sort().join('_'), mine = (await db.doc('users/' + me).get()).data() || {};
  await db.collection('chats/' + pair + '/msgs').add({ from: me, u: mine.username || 'Player', text, t: Date.now() });
  res.json({ ok: true });
}));

async function safeFetch(url) {
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || (u.port && !['80', '443'].includes(u.port))) throw new Error('bad url');
    const addrs = await dns.lookup(u.hostname, { all: true });
    if (!addrs.length || addrs.some(a => privateIp(a.address))) throw new Error('blocked address');
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; KinoQuizBot/1.0)', accept: 'text/html,image/*;q=0.8,*/*;q=0.5' } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = new URL(r.headers.get('location'), u).href; continue; }
    return r;
  }
  throw new Error('too many redirects');
}
app.get('/api/media-info', needUser, wrap(async (req, res) => {
  if (!allow('mi:' + req.user.uid, 60, 600e3)) return res.status(429).json({ code: 'rate', error: 'Too many requests' });
  const url = String(req.query.url || '').slice(0, 2000);
  try {
    const r = await safeFetch(url), ct = (r.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
    if (/^(image|video|audio)\//.test(ct)) { r.body && r.body.cancel().catch(() => {}); return res.json({ image: ct.startsWith('image/') ? url : '', media: url, type: ct }); }
    if (!ct.includes('html') || !r.body) return res.json({});
    let html = ''; const rd = r.body.getReader(), dec = new TextDecoder();
    while (html.length < 600000) { const { done, value } = await rd.read(); if (done) break; html += dec.decode(value, { stream: true }); }
    rd.cancel().catch(() => {});
    let img = '';
    for (const m of html.match(/<meta[^>]+>/gi) || []) {
      const k = /(?:property|name)=["'](og:image(?::secure_url)?|twitter:image(?::src)?)["']/i.exec(m), c = /content=["']([^"']+)["']/i.exec(m);
      if (k && c) { img = c[1].replace(/&amp;/g, '&'); break; }
    }
    if (img) { try { img = new URL(img, url).href; } catch { img = ''; } if (!/^https?:\/\//i.test(img)) img = ''; }
    res.json(img ? { image: img, type: 'image/*' } : {});
  } catch { res.json({}); }
}));

// Owner or co-owner adds an admin. Owners cannot be created here.
app.post('/api/admins', needUser, needOwner, wrap(async (req, res) => {
  const email = lower(req.body.email);
  if (!isEmail(email)) return res.status(400).json({ error: 'Invalid email' });
  if (OWNERS.includes(email)) return res.status(400).json({ error: 'That email is already an owner' });
  let u, created = false, pw = null;
  try { u = await auth.getUserByEmail(email); }
  catch { pw = tempPw(); u = await auth.createUser({ email, password: pw }); created = true; }
  await auth.setCustomUserClaims(u.uid, { ...(u.customClaims || {}), role: 'admin' });
  const ref = db.doc('users/' + u.uid), d = (await ref.get()).data() || {};
  const username = d.username || await pickUsername(email.split('@')[0], u.uid);
  await ref.set({ email, username, role: 'admin', ...(created ? { mustChange: true, tempAt: Date.now() } : {}) }, { merge: true });
  const chat = await chatOf(u.uid);
  const text = created
    ? `KinoQuiz: you were made an admin.\nLogin: ${email}\nTemporary password: ${pw}\nYou must set a new password at first login.`
    : 'KinoQuiz: you are now an admin. Sign in with your usual password.';
  let sent = 'none';
  if (chat) { await say(chat, created ? `🔐 <b>You are now a KinoQuiz admin</b>\nLogin: <code>${esc(email)}</code>\nTemporary password: <code>${pw}</code>\nChange it right after you sign in.` : '🔐 <b>You are now a KinoQuiz admin.</b> Sign in with your usual password.'); sent = 'telegram'; }
  // Nobody could be messaged: show the temporary password ONCE to the owner who is adding them.
  res.json({ ok: true, sent, created, tempPassword: sent === 'none' && created ? pw : undefined });
}));

/* Owner only: wipes the leaderboard (ranks) and every player's saved best scores, then tells all open browsers to clear their cached copy. */
app.post('/api/admin/reset-rankings', needUser, needOwner, wrap(async (req, res) => {
  let ranks = 0, users = 0;
  for (;;) {                                                   // leaderboard entries, 400 at a time
    const snap = await db.collection('ranks').limit(400).get();
    if (snap.empty) break;
    const b = db.batch(); snap.docs.forEach(d => b.delete(d.ref)); await b.commit(); ranks += snap.size;
  }
  let last = null;
  for (;;) {                                                   // players' best scores
    let q = db.collection('users').orderBy(admin.firestore.FieldPath.documentId()).limit(400);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    const b = db.batch(); snap.docs.forEach(d => { if (d.data().scores !== undefined) { b.update(d.ref, { scores: FV.delete() }); users++; } }); await b.commit();
    last = snap.docs[snap.docs.length - 1];
    if (snap.size < 400) break;
  }
  await db.doc('settings/main').set({ rankEpoch: Date.now() }, { merge: true });   // browsers see this and clear their own cached rankings
  res.json({ ok: true, ranks, users });
}));

app.get('/api/admins', needUser, needOwner, wrap(async (_, res) => {
  const snap = await db.collection('users').where('role', 'in', ['admin', 'owner']).get();
  res.json({ admins: snap.docs.map(d => ({ uid: d.id, email: d.data().email, username: d.data().username, role: d.data().role })) });
}));

app.post('/api/admins/remove', needUser, needOwner, wrap(async (req, res) => {
  const u = await auth.getUser(String(req.body.uid));
  if (OWNERS.includes(lower(u.email)) || u.customClaims?.role === 'owner') return res.status(400).json({ error: 'Owners cannot be removed' });
  await auth.setCustomUserClaims(u.uid, { ...(u.customClaims || {}), role: 'user' });
  await db.doc('users/' + u.uid).set({ role: 'user' }, { merge: true });
  res.json({ ok: true });
}));

// Called by the site right after an order is saved (also wakes a sleeping free server).
app.post('/api/order-created', needUser, wrap(async (req, res) => {
  const ref = db.doc('orders/' + String(req.body.orderId)), s = await ref.get();
  if (!s.exists || s.data().uid !== req.user.uid || s.data().notified) return res.json({ ok: true });
  const o = s.data();
  await ref.update({ notified: true });
  const line = `🛍 <b>New order</b>\n${esc(o.name)} · ${esc(o.contact)}\n${esc(o.lines)}\nTotal: <b>$${Number(o.total).toFixed(2)}</b>`;
  for (const c of await supportChats()) await say(c, line);
  const buyerChat = await chatOf(o.uid);
  const thanks = `✅ Thank you! Your KinoQuiz order was received.\n${o.lines}\nTotal: $${Number(o.total).toFixed(2)}`;
  if (buyerChat) await say(buyerChat, esc(thanks));
  res.json({ ok: true });
}));

/* ---------- orders + payment (card transfer, confirmed inside the Telegram bot) ---------- */
const PAY_CARD = E.PAY_CARD || '', PAY_HOLDER = E.PAY_CARD_HOLDER || '', PAY_NOTE = E.PAY_NOTE || '', USD_UZS = Number(E.USD_TO_UZS || 0);
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const orderCode = () => Array.from({ length: 6 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
let botUser = E.BOT_USERNAME || '';
async function botName() { if (!botUser) { try { botUser = (await tg('getMe', {})).result?.username || ''; } catch {} } return botUser; }
const money = o => `$${Number(o.total).toFixed(2)}` + (USD_UZS > 0 ? ` ≈ ${Math.round(o.total * USD_UZS).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} UZS` : '');
const PAYT = {
  en: { order: 'Order', total: 'Total', how: '💳 <b>How to pay</b>\nTransfer the total to this card:', after: 'Then send a screenshot of the receipt (as a photo) right here. Our team will confirm it and reply.', wait: 'Our team will send the payment details here shortly.' },
  ru: { order: 'Заказ', total: 'Итого', how: '💳 <b>Как оплатить</b>\nПереведите сумму на эту карту:', after: 'Затем отправьте сюда скриншот чека (фото). Команда проверит и ответит.', wait: 'Команда скоро пришлёт реквизиты для оплаты.' },
  uz: { order: 'Buyurtma', total: 'Jami', how: '💳 <b>To‘lov qilish</b>\nJami summani shu kartaga o‘tkazing:', after: 'So‘ng to‘lov chekining skrinshotini (rasm sifatida) shu yerga yuboring. Jamoamiz tekshirib, javob beradi.', wait: 'Jamoamiz tez orada to‘lov rekvizitlarini shu yerga yuboradi.' }
};
function payInstructions(lang, o) {
  const T = PAYT[lang] || PAYT.en;
  const head = `🛍 <b>${T.order} ${esc(o.code)}</b>\n${esc(o.lines)}\n${T.total}: <b>${esc(money(o))}</b>\n\n`;
  if (!PAY_CARD) return head + T.wait;
  return head + `${T.how}\n<code>${esc(PAY_CARD)}</code>${PAY_HOLDER ? '\n' + esc(PAY_HOLDER) : ''}${PAY_NOTE ? '\n' + esc(PAY_NOTE) : ''}\n\n${T.after}`;
}

// The site sends the cart; the SERVER checks stock, takes the prices from the database, saves the order and notifies everyone.
app.post('/api/place-order', needUser, wrap(async (req, res) => {
  const uid = req.user.uid;
  if (!allow('po:' + uid, 10, 3600e3)) return res.status(429).json({ code: 'rate', error: 'Too many orders, try later.' });
  const name = String(req.body.name || '').trim().slice(0, 60), contact = String(req.body.contact || '').trim().slice(0, 80);
  const lang = ['uz', 'ru'].includes(req.body.lang) ? req.body.lang : 'en';
  const want = new Map();
  for (const it of (Array.isArray(req.body.items) ? req.body.items.slice(0, 30) : [])) {
    const id = String(it?.id || ''), q = Math.floor(Number(it?.qty));
    if (id && !id.includes('/') && q >= 1 && q <= 99) want.set(id, (want.get(id) || 0) + q);
  }
  if (!name || !contact || !want.size) return res.status(400).json({ code: 'bad-request', error: 'Missing fields' });
  const id = 'o' + Date.now(), code = orderCode();
  let order;
  try {
    order = await db.runTransaction(async t => {
      const refs = [...want.keys()].map(k => db.doc('products/' + k)), snaps = await t.getAll(...refs), items = [];
      let total = 0;
      snaps.forEach((snap, i) => {
        const q = want.get(refs[i].id);
        if (!snap.exists) throw Object.assign(new Error('not found'), { biz: 'not_found' });
        const p = snap.data(), price = Number(p.price) || 0, stock = Number(p.stock) || 0;
        if (stock < q) throw Object.assign(new Error('stock'), { biz: 'stock', product: p.name });
        items.push({ id: snap.id, name: String(p.name || ''), qty: q, price, left: stock - q }); total += price * q;
      });
      items.forEach(it => t.update(db.doc('products/' + it.id), { stock: it.left }));
      const o = { uid, name, contact, lang, code, status: 'New', pay: 'unpaid', notified: true, createdAt: Date.now(), total: Math.round(total * 100) / 100,
        items: items.map(({ left, ...r }) => r), lines: items.map(i => `${i.name} × ${i.qty}`).join(', ') };
      t.set(db.doc('orders/' + id), o);
      return o;
    });
  } catch (e) {
    if (e.biz === 'stock') return res.status(409).json({ code: 'stock', error: 'Not enough stock', product: e.product });
    if (e.biz === 'not_found') return res.status(404).json({ code: 'not_found', error: 'Product not found' });
    throw e;
  }
  const bn = await botName(), payUrl = bn ? `https://t.me/${bn}?start=pay_${code}` : '';
  res.json({ ok: true, id, code, total: order.total, payUrl, card: !!PAY_CARD });
  // Notifications are best-effort and never block the order.
  try {
    const buyer = await auth.getUser(uid).catch(() => null), buyerChat = await chatOf(uid);
    if (buyerChat) { await db.doc('orders/' + id).update({ chatId: buyerChat }); await say(buyerChat, payInstructions((await savedLang(buyerChat)) || lang, order)); }
    const note = `🛍 <b>New order ${code}</b>\n${esc(name)} · ${esc(contact)}${buyer?.email ? '\n' + esc(buyer.email) : ''}\n${esc(order.lines)}\nTotal: <b>${esc(money(order))}</b>\n⏳ Waiting for payment` + (buyerChat ? '' : '\n(the customer has not connected Telegram yet, they will pay via the link on the site)');
    for (const c of await supportChats()) await say(c, note);
  } catch (e) { console.error('order notify failed:', e.message); }
}));

// The customer sends a receipt photo to the bot: forward it to the owners with Confirm / Reject buttons.
async function openOrderFor(chat) {
  const found = new Map();
  for (const d of (await db.collection('orders').where('chatId', '==', chat).get()).docs) found.set(d.id, d);
  for (const l of (await db.collection('tgLinks').where('chatId', '==', chat).get()).docs)
    for (const d of (await db.collection('orders').where('uid', '==', l.id).get()).docs) found.set(d.id, d);
  return [...found.values()].filter(d => ['unpaid', 'rejected'].includes(d.data().pay)).sort((a, b) => b.data().createdAt - a.data().createdAt)[0] || null;
}
async function handleReceipt(m) {
  const chat = m.chat.id, saved = await savedLang(chat), lang = saved || detectLang(m);
  if (limited(chat)) return;
  if (!(m.photo || (m.document && /^image\/|pdf/.test(m.document.mime_type || '')))) return;
  const od = await openOrderFor(chat);
  if (!od) return say(chat, tx(lang, 'noOpenOrder'));
  const o = od.data(), ol = saved || o.lang || lang;
  await od.ref.update({ pay: 'review', receiptAt: Date.now(), chatId: chat });
  const cap = `🧾 <b>Payment receipt</b>\nOrder <b>${esc(o.code)}</b> · ${esc(o.name)} · ${esc(o.contact)}\n${esc(o.lines)}\nTotal: <b>${esc(money(o))}</b>`;
  const kb = { inline_keyboard: [[{ text: '✅ Confirm paid', callback_data: 'pay:ok:' + od.id }, { text: '❌ Reject', callback_data: 'pay:no:' + od.id }]] };
  let delivered = 0;
  for (const c of await supportChats()) { const r = await tg('copyMessage', { chat_id: c, from_chat_id: chat, message_id: m.message_id, caption: cap, parse_mode: 'HTML', reply_markup: kb }).catch(() => null); if (r?.ok) delivered++; }
  if (!delivered) console.error('receipt for order', o.code, 'reached NO one: set SUPPORT_GROUP_ID (and add the bot to the group) or connect Telegram in Profile on an owner/admin account');
  return say(chat, tx(ol, 'receiptGot'));
}
async function handleCallback(cb) {
  if (String(cb.data || '').startsWith('lang:')) { const [, l, ...rest] = String(cb.data).split(':'); return handleLangPick(cb, l, rest.join(':')); }
  const chat = cb.message?.chat?.id, [ns, act, oid] = String(cb.data || '').split(':');
  const reply = (text, alert) => tg('answerCallbackQuery', { callback_query_id: cb.id, text, show_alert: !!alert }).catch(() => {});
  if (ns === 'ann') return handleAnnounceCb(cb, act, oid, reply);
  if (ns !== 'pay' || !oid || !['ok', 'no'].includes(act)) return reply('?');
  const inGroup = SUPPORT_GROUP && String(chat) === SUPPORT_GROUP;
  if (!inGroup && !(await adminChats()).includes(chat)) return reply('Not allowed', true);
  const who = cb.from?.username ? '@' + cb.from.username : (cb.from?.first_name || 'team');
  const ref = db.doc('orders/' + oid), s = await ref.get();
  if (!s.exists) return reply('Order not found', true);
  const o = s.data();
  if (o.pay !== 'review') return reply('Already handled: ' + o.pay, true);
  const buyerChat = o.chatId || await chatOf(o.uid), ol = (await savedLang(buyerChat)) || o.lang || 'en';
  if (act === 'ok') { await ref.update({ pay: 'paid', status: 'Confirmed', paidAt: Date.now(), decidedBy: who }); if (buyerChat) await say(buyerChat, esc(tx(ol, 'payOk').replace('{code}', o.code))); }
  else { await ref.update({ pay: 'rejected', decidedBy: who }); if (buyerChat) await say(buyerChat, esc(tx(ol, 'payNo').replace('{code}', o.code))); }
  await reply(act === 'ok' ? 'Marked as paid ✅' : 'Rejected ❌');
  await tg('editMessageReplyMarkup', { chat_id: chat, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
  await say(chat, `${act === 'ok' ? '✅ Paid' : '❌ Rejected'}: order <b>${esc(o.code)}</b> · ${esc(o.name)} — by ${esc(who)}`);
}

/* ---------- Telegram bot (webhook) ---------- */
const hits = new Map();   // chatId -> recent message times (anti-spam, protects your API bill)
const limited = id => { const now = Date.now(), a = (hits.get(id) || []).filter(t => now - t < 60000); a.push(now); hits.set(id, a); if (hits.size > 5000) hits.clear(); return a.length > 8; };
const history = new Map();   // chatId -> last messages for AI context
const PROVIDER = (E.AI_PROVIDER || 'anthropic').toLowerCase();   // 'anthropic' or 'openai'
const AI_KEY = PROVIDER === 'openai' ? E.OPENAI_API_KEY : E.ANTHROPIC_API_KEY;
let prodsCache = { at: 0, text: '' };
async function productList() {
  if (Date.now() - prodsCache.at < 60000) return prodsCache.text;
  const t = (await db.collection('products').get()).docs.map(d => d.data()).map(p => `${p.name} - $${p.price} - stock ${p.stock}`).join('\n') || 'no products yet';
  prodsCache = { at: Date.now(), text: t }; return t;
}
async function ai(chatId, text, lang) {
  if (!AI_KEY) return null;
  const [prods, orders] = await Promise.all([productList(), ordersContext(chatId).catch(() => '')]);
  const h = [...(history.get(chatId) || [])]; h.push({ role: 'user', content: text });
  const system = `You are the support assistant of KinoQuiz (movie quizzes + a small store). Reply in the user's language (Uzbek, Russian or English), briefly and politely. Store products:\n${prods}\nThis person's orders (live data from the database; use it to answer order and payment questions):\n${orders || 'no orders found for this chat'}\nPassword help: tell people to send /forgot to this bot. A temporary password is sent here only when this Telegram chat is already linked to the KinoQuiz account. Otherwise they must use a one-time recovery code on the website or request administrator review. Never claim an email was sent. Payment: customers order on the site, then open the \"Pay in Telegram\" link (it opens this bot), transfer the total by bank card${PAY_CARD ? ' to the card ' + PAY_CARD + (PAY_HOLDER ? ' (' + PAY_HOLDER + ')' : '') : ''} and send a screenshot of the receipt here as a photo; the team confirms it and the bot replies. Never ask for or reveal passwords. Do not invent prices, policies or order status. How to buy: open the Store page on the website, add products to the cart, press checkout and fill in name and contact, then open the \"Pay in Telegram\" link and follow the payment steps above. Quiz facts: every quiz collection currently has 6 rounds (1 warm-up, 2 pictures, 3 music, 4 several actors shown in one image: find the movie they play in together, 5 rebus: solve the picture or emoji puzzle, 6 quotes. In the music round the timer starts only after the clip has been heard once). A 7th round is coming soon, with no date yet. Players can also play live with friends (2-8 players, first correct answer wins) and read movie news; the Akinator duel is for exactly 2 players. Updates and alerts (friend requests, room invitations, big movie news, announcements) arrive in this bot; /stop turns them off and /subscribe turns them on. Answer greetings, general questions about KinoQuiz (movie quizzes, rounds, playing with friends, news) and how-to questions yourself, in 1-4 short sentences. You are the only support person: always answer yourself, never say you will pass the chat to someone and never mention a human team taking over. If someone asks for a human, explain kindly that you handle support here and solve it with them. For order or payment status use the order data above exactly. A payment receipt sent as a photo is checked and the result arrives in this chat. For refunds or complaints be empathetic, do not promise refunds or money back, say what you can see in the data and what the next step is. If you truly do not know something, say so honestly and suggest the closest helpful option instead of inventing.`;
  const sys = LANG_NAME[lang] ? system + `\nThe person chose ${LANG_NAME[lang]} for this chat: always write your answer in ${LANG_NAME[lang]}, even if they write in another language.` : system;
  let out = '';
  for (let attempt = 0; attempt < 2 && !out; attempt++) try {
    if (PROVIDER === 'openai') {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST', signal: AbortSignal.timeout(30000), headers: { 'content-type': 'application/json', authorization: 'Bearer ' + AI_KEY },
        body: JSON.stringify({ model: E.OPENAI_MODEL, max_completion_tokens: 700, messages: [{ role: 'system', content: sys }, ...h.slice(-10)] })
      });
      const r = await res.json().catch(() => ({}));
      out = (r.choices?.[0]?.message?.content || '').trim();
      if (!out) console.error('openai: empty answer | HTTP', res.status, '|', (r.error?.message || JSON.stringify(r)).slice(0, 300));
    } else {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', signal: AbortSignal.timeout(30000), headers: { 'content-type': 'application/json', 'x-api-key': AI_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: E.AI_MODEL || 'claude-sonnet-5-5', max_tokens: 700, system: sys, messages: h.slice(-10) })
      });
      const r = await res.json().catch(() => ({}));
      // the reply can hold several blocks (e.g. thinking + text): join only the text ones
      out = (Array.isArray(r.content) ? r.content.filter(b => b.type === 'text').map(b => b.text).join('') : '').trim();
      if (!out) console.error('anthropic: empty answer | HTTP', res.status, '| stop:', r.stop_reason || '-', '|', (r.error?.message || JSON.stringify(r)).slice(0, 300));
    }
  } catch (e) { console.error('AI request failed:', e.message); out = ''; }
  if (!out) return null;
  h.push({ role: 'assistant', content: out }); history.set(chatId, h.slice(-10)); if (history.size > 2000) history.clear(); return out;
}

/* Quiz studio: when a collection is saved, the server (a) translates every question into Uzbek, Russian and English so the quiz follows the
   interface language, and (b) turns every answer into a list of accepted answers: translations plus, for a person's or character's name,
   the first name and the surname on their own ("Tom Riddle" also accepts "Tom" and "Riddle"). */
async function aiAsk(system, user, maxTokens = 6000) {
  let out = '', why = '';
  if (PROVIDER === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', signal: AbortSignal.timeout(60000), headers: { 'content-type': 'application/json', authorization: 'Bearer ' + AI_KEY },
      body: JSON.stringify({ model: E.OPENAI_MODEL, max_completion_tokens: maxTokens, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) });
    const r = await res.json().catch(() => ({})); out = (r.choices?.[0]?.message?.content || '').trim();
    if (!out) why = 'OpenAI HTTP ' + res.status + ': ' + (r.error?.message || JSON.stringify(r).slice(0, 300));
  } else {
    const model = E.AI_MODEL || 'claude-sonnet-5-5';
    const res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal: AbortSignal.timeout(60000), headers: { 'content-type': 'application/json', 'x-api-key': AI_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }) });
    const r = await res.json().catch(() => ({})); out = (Array.isArray(r.content) ? r.content.filter(b => b.type === 'text').map(b => b.text).join('') : '').trim();
    if (!out) why = 'Anthropic HTTP ' + res.status + ' (model ' + model + '): ' + (r.error?.message || ('stop_reason=' + r.stop_reason + ' ' + JSON.stringify(r).slice(0, 300)));
  }
  const a = out.indexOf('['), b = out.lastIndexOf(']');
  if (a < 0 || b < a) throw new Error(why || ('the AI answered without a JSON list: ' + out.slice(0, 200)));
  return JSON.parse(out.slice(a, b + 1));
}
const cleanStr = (v, n) => String(v == null ? '' : v).replace(/[\n\r]+/g, ' ').trim().slice(0, n);
async function aiTranslateAnswers(list) {
  const system = 'You help a movie-quiz site accept every reasonable answer. For EACH numbered input (the correct answer: a title, character, person, object or ordinary word) return the extra answers a player might type: (1) the English, Russian (Cyrillic) and Uzbek (Latin script, e.g. o‘, g‘, sh, ch) equivalents, real translations or the widely used local name only; (2) ONLY if the input is the full name of a person or fictional character, also the first name alone and the surname alone (for example "Tom Riddle" gives "Tom" and "Riddle"; "Harry Potter" gives "Harry" and "Potter") plus a well-known nickname or title such as "Lord Voldemort"; never give parts of film, book or object titles ("Iron Man" must not give "Man"), and never give a part shorter than 3 letters. Never repeat the input itself. If there is nothing to add use an empty array. Reply with ONLY a JSON array: one array of strings per input, same order, at most 8 strings each, no comments.';
  try {
    const arr = await aiAsk(system, list.map((a, i) => (i + 1) + '. ' + a).join('\n'));
    if (!Array.isArray(arr) || arr.length !== list.length) return null;
    return arr.map(x => (Array.isArray(x) ? x : []).map(v => cleanStr(v, 80).replace(/\|/g, ' ')).filter(Boolean).slice(0, 8));
  } catch (e) { console.error('translate-answers failed:', e.message); return null; }
}
async function aiTranslateQuestions(list) {
  const system = 'You translate quiz questions for a movie, TV and cartoon quiz site. Each numbered input is a question or clue written in Uzbek, Russian or English (it may be written in Latin or Cyrillic Uzbek). Return its translation into all three languages: Uzbek in Latin script, Russian, and English. Keep titles, character names and quoted lines recognisable (use the usual local spelling of names, for example Russian "Гарри Поттер", Uzbek "Garri Potter" or the original), keep the meaning and the amount of detail exactly, add no hints and never reveal the answer. Reply with ONLY a JSON array of objects {"uz":"...","ru":"...","en":"..."}, same order as the inputs, no comments.';
  try {
    const arr = await aiAsk(system, list.map((a, i) => (i + 1) + '. ' + a).join('\n'), 8000);
    if (!Array.isArray(arr) || arr.length !== list.length) return null;
    return arr.map(o => ({ uz: cleanStr(o && o.uz, 500), ru: cleanStr(o && o.ru, 500), en: cleanStr(o && o.en, 500) }));
  } catch (e) { console.error('translate-questions failed:', e.message); return null; }
}
app.post('/api/translate-answers', needUser, wrap(async (req, res) => {
  if (!allow('tra:' + req.user.uid, 60, 600e3)) return res.status(429).json({ code: 'rate', error: 'Too many requests' });
  const list = (Array.isArray(req.body?.answers) ? req.body.answers : []).slice(0, 120).map(x => cleanStr(x, 120));
  if (!list.length || !AI_KEY) return res.json({ ok: false, tr: list.map(() => []) });
  const tr = await aiTranslateAnswers(list);
  res.json(tr ? { ok: true, tr } : { ok: false, tr: list.map(() => []) });
}));
app.post('/api/translate-questions', needUser, wrap(async (req, res) => {
  if (!allow('trq:' + req.user.uid, 60, 600e3)) return res.status(429).json({ code: 'rate', error: 'Too many requests' });
  const list = (Array.isArray(req.body?.questions) ? req.body.questions : []).slice(0, 60).map(x => cleanStr(x, 500));
  if (!list.length || !AI_KEY) return res.json({ ok: false, tr: list.map(() => null) });
  const tr = await aiTranslateQuestions(list);
  res.json(tr ? { ok: true, tr } : { ok: false, tr: list.map(() => null) });
}));

/* Hints (v43): a small clue about the answer, shown to a player after a wrong try. Written by the AI when a collection is saved (or translated
   from the clue the author typed). It must never contain the answer, a part of it, a letter count or a number: every clue is checked here. */
const hintNorm = v => String(v || '').toLowerCase().replace(/[\u2018\u2019\u02BB\u02BC`']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function hintLeaks(hint, answers) {
  const h = hintNorm(hint);
  if (!h) return true;
  if (/\d/.test(hint)) return true;                                            // no numbers, no "5 letters", no years
  if (/\b(first letter|starts? with|begins? with|ends? with|letters?|syllables?)\b|букв|слог|начина(ет|ю)|harf|boshlan/i.test(hint)) return true;   // no "starts with ...", no letter counts
  const padded = ' ' + h + ' ';
  for (const a of answers) {
    for (const v of String(a || '').split(/[|,]/)) {
      const vn = hintNorm(v.replace(/\s*[\(\[][^\)\]]*[\)\]]\s*/g, ' '));
      if (vn.length >= 3 && padded.includes(' ' + vn + ' ')) return true;      // the whole answer
      for (const tok of vn.split(' ')) if (tok.length >= 4 && h.includes(tok)) return true;   // a word of the answer (also inside longer words, e.g. endings)
    }
  }
  return false;
}
async function aiMakeHints(list) {
  const system = 'You write HINTS for a movie / TV / cartoon quiz. Every numbered input has: R = the round (1 warm-up, 2 picture, 3 music, 4 several actors in one photo (answer: the movie they play in together), 5 rebus (answer: the word or title the rebus spells), 6 quote), Q = the question the player sees, A = the correct answer (secret), optionally B = a second secret answer, and optionally H = a clue the quiz author already wrote. ' +
    'For EACH input write ONE small hint that is shown only AFTER the player answered wrongly. Rules: (1) the hint must be about the ANSWER and genuinely help to think of it, but stay a little hard: a fact, a connection, a famous moment, the world or the era around it; it must not be a simple rephrase of the question. ' +
    '(2) NEVER write the answer, any word of the answer, a nickname or translation of it, the first letter, the number of letters or words, rhymes with it, or ANY digit or number (write no years, no counts, no "2nd"). (3) At most 14 words, one sentence, natural and friendly, no quotation of the answer. ' +
    '(4) If H is given, keep its meaning and only translate and polish it (still obeying rules 2-3). Otherwise invent the hint yourself. (5) Write the hint in three languages: Uzbek in Latin script (use o‘ g‘ sh ch), Russian, and English; the three must say the same thing, naturally, not word by word. ' +
    'Reply with ONLY a JSON array with one object per input, in order: [{"uz":"...","ru":"...","en":"..."}, ...]';
  const body = list.map((x, i) => `${i + 1}. R=${(+x.c || 0) + 1} | Q=${x.q} | A=${x.a}${x.b ? ' | B=' + x.b : ''}${x.h ? ' | H=' + x.h : ''}`).join('\n');
  const arr = await aiAsk(system, body, 8000);
  if (!Array.isArray(arr) || arr.length !== list.length) return null;
  return arr.map(o => ({ uz: cleanStr(o && o.uz, 220), ru: cleanStr(o && o.ru, 220), en: cleanStr(o && o.en, 220) }));
}
async function makeHintsChecked(list) {
  const out = list.map(() => ({ uz: '', ru: '', en: '' }));
  let todo = list.map((_, i) => i);
  for (let round = 0; round < 2 && todo.length; round++) {                // one retry for the clues that leaked
    let res = null;
    try { res = await aiMakeHints(todo.map(i => list[i])); } catch (e) { console.error('make-hints failed:', e.message); }
    if (!res) break;
    const bad = [];
    todo.forEach((i, k) => {
      const answers = [list[i].a, list[i].b];
      let leaked = false;
      for (const l of ['uz', 'ru', 'en']) { if (hintLeaks(res[k][l], answers)) { leaked = true; out[i][l] = ''; } else out[i][l] = res[k][l]; }
      if (leaked) bad.push(i);
    });
    todo = bad;
  }
  return out;
}
app.post('/api/make-hints', needUser, wrap(async (req, res) => {
  if (!allow('hint:' + req.user.uid, 40, 600e3)) return res.status(429).json({ code: 'rate', error: 'Too many requests' });
  const list = (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 20).map(x => ({ c: Math.max(0, Math.min(5, +x?.c || 0)), q: cleanStr(x?.q, 500), a: cleanStr(x?.a, 300), b: cleanStr(x?.b, 300), h: cleanStr(x?.h, 300) }));
  if (!list.length || !AI_KEY) return res.json({ ok: false, hints: list.map(() => null) });
  const hints = await makeHintsChecked(list);
  res.json({ ok: true, hints });
}));

/* Quiz studio: "Write questions for me". Owners and admins only; the author checks the drafts before publishing. */
const ROUND_BRIEF = [
  'warm-up: short general-knowledge questions with one short answer',
  'picture round: the player sees a poster or scene added by the author; the answer is the movie or show, the question asks to name it',
  'music round: the player hears a soundtrack added by the author; the answer is a movie or show with well-known music',
  'actors round: the player sees one picture of several actors added by the author; the answer is a movie they all play in; name those actors in the question',
  'rebus: the question is a short line followed by emojis that spell out a movie, character or object; the answer is that word or title',
  'quotes: the question is a short famous movie line in quotation marks (under 12 words) plus "Which movie?"; the answer is the movie'];
app.post('/api/generate-questions', needUser, wrap(async (req, res) => {
  const role = ((await db.doc('users/' + req.user.uid).get()).data() || {}).role;
  if (role !== 'owner' && role !== 'admin') return res.status(403).json({ code: 'admins', error: 'admins only' });
  if (!allow('gen:' + req.user.uid, 30, 600e3)) return res.status(429).json({ code: 'rate', error: 'Too many requests' });
  if (!AI_KEY) return res.json({ ok: false, items: [] });
  const b = req.body || {}, round = Math.max(0, Math.min(5, +b.round || 0)), count = Math.max(1, Math.min(10, +b.count || 5));
  const lang = b.lang === 'uz' ? 'Uzbek (Latin script)' : b.lang === 'ru' ? 'Russian' : 'English';
  const topic = cleanStr(b.topic, 100) || 'popular movies, series and cartoons';
  const avoid = (Array.isArray(b.avoid) ? b.avoid : []).slice(0, 60).map(x => cleanStr(x, 80)).join('; ');
  const system = 'You write questions for a movie / TV / cartoon quiz. Use only facts you are sure of. Each question has exactly one correct answer, and the question must not contain it. Reply with ONLY a JSON array: [{"q":"...","a":"..."}].';
  try {
    const arr = await aiAsk(system, `Write ${count} questions in ${lang}.\nTopic: ${topic}\nRound type: ${ROUND_BRIEF[round]}\nDo not reuse these answers or questions: ${avoid || 'none'}`);
    const items = (Array.isArray(arr) ? arr : []).map(o => ({ q: cleanStr(o && o.q, 500), a: cleanStr(o && o.a, 200) })).filter(o => o.q && o.a).slice(0, count);
    res.json({ ok: items.length > 0, items });
  } catch (e) { console.error('generate-questions failed:', e.message); res.json({ ok: false, items: [] }); }
}));

// Automatic, translated movie news (Variety, Deadline, THR, IMDb News, Screen Daily) - see news.js
const news = setupNews({ app, db, needUser, wrap, allow, provider: PROVIDER, key: AI_KEY, model: E.NEWS_AI_MODEL || E.AI_MODEL, openaiModel: E.NEWS_AI_MODEL || E.OPENAI_MODEL, env: E, onNew: stories => broadcastNews(stories) });

/* ---------- bot language: the PERSON chooses Uzbek / Russian / English ---------- */
const LANGS = ['uz', 'ru', 'en'];
const LANG_BTN = { uz: '🇺🇿 O‘zbekcha', ru: '🇷🇺 Русский', en: '🇬🇧 English' };
const LANG_NAME = { uz: 'Uzbek (Latin script)', ru: 'Russian', en: 'English' };
const langCache = new Map();   // chatId -> 'uz' | 'ru' | 'en'
async function savedLang(chat) {
  if (!chat) return null;
  if (langCache.has(chat)) return langCache.get(chat);
  try {
    const s = await db.doc('tgPrefs/' + chat).get(), l = s.exists ? s.data().lang : null;
    if (LANGS.includes(l)) { langCache.set(chat, l); return l; }
  } catch (e) { console.error('tgPrefs read:', e.message); }
  return null;
}
async function saveLang(chat, lang) {
  langCache.set(chat, lang); if (langCache.size > 5000) langCache.clear();
  await db.doc('tgPrefs/' + chat).set({ lang, at: Date.now() }, { merge: true }).catch(e => console.error('tgPrefs write:', e.message));
}
// Only a fallback for messages that cannot ask (receipt photos before the language was chosen).
const detectLang = m => { const c = String(m.from?.language_code || '').slice(0, 2).toLowerCase(); return LANGS.includes(c) ? c : 'en'; };
const langOf = detectLang;

// Temporary-password messages sent through Telegram (uz / ru / en).
const TEMPT = {
  en: { h: 'Temporary password', login: 'Login', or: 'or', pw: 'Password', note: 'You will be asked to set a new password right after you sign in. It works for 24 hours.' },
  ru: { h: 'Временный пароль', login: 'Логин', or: 'или', pw: 'Пароль', note: 'Сразу после входа сайт попросит задать новый пароль. Действует 24 часа.' },
  uz: { h: 'Vaqtinchalik parol', login: 'Login', or: 'yoki', pw: 'Parol', note: 'Kirgandan so‘ng sayt darhol yangi parol o‘rnatishni so‘raydi. 24 soat amal qiladi.' }
};

// Bot texts (uz / ru / en, in the language the person chose).
const TX = {
  welcome: { en: '🎬 Welcome to KinoQuiz support! Ask me anything about quizzes or the store.\n\n/forgot — recover your password (linked Telegram)\n/lang — change language\n/unlink — disconnect this chat from your account\n/stop — turn off bot notifications\n/subscribe — turn them back on\n/help — this message', ru: '🎬 Добро пожаловать в поддержку KinoQuiz! Спрашивайте о викторинах и магазине.\n\n/forgot — восстановить пароль (привязанный Telegram)\n/lang — сменить язык\n/unlink — отключить этот чат от аккаунта\n/stop — отключить уведомления бота\n/subscribe — включить их снова\n/help — эта справка', uz: '🎬 KinoQuiz yordam botiga xush kelibsiz! Viktorinalar va do‘kon haqida so‘rang.\n\n/forgot — parolni tiklash (ulangan Telegram)\n/lang — tilni o‘zgartirish\n/unlink — bu chatni hisobdan uzish\n/stop — bot xabarnomalarini o‘chirish\n/subscribe — yana yoqish\n/help — shu yordam' },
  askEmail: { en: '🔑 Password recovery. Send your KinoQuiz username or account e-mail. If this Telegram chat is linked to that account, I can verify you here. (/cancel to stop)', ru: '🔑 Восстановление пароля. Пришлите логин KinoQuiz или email аккаунта. Если этот Telegram подключён к аккаунту, я смогу подтвердить вас здесь. (/cancel — отмена)', uz: '🔑 Parolni tiklash. KinoQuiz loginingiz yoki hisob emailini yuboring. Agar shu Telegram hisobingizga ulangan bo‘lsa, sizni shu yerda tasdiqlayman. (/cancel — bekor qilish)' },
  badEmail: { en: 'Enter your KinoQuiz username or account e-mail, or /cancel.', ru: 'Пришлите логин KinoQuiz или email аккаунта, либо /cancel.', uz: 'KinoQuiz loginingiz yoki hisob emailini yuboring, yoki /cancel.' },
  notVerified: { en: 'I could not verify that this Telegram chat belongs to the account. Use a one-time recovery code on the KinoQuiz website. If you never created one, request an administrator review from the Forgot Password screen.', ru: 'Не удалось подтвердить, что этот Telegram принадлежит аккаунту. Используйте одноразовый код восстановления на сайте KinoQuiz. Если вы его не создавали, запросите проверку администратора на экране восстановления пароля.', uz: 'Bu Telegram chat hisobingizga tegishli ekanini tasdiqlay olmadim. KinoQuiz saytida bir martalik tiklash kodidan foydalaning. Agar oldindan yaratmagan bo‘lsangiz, Parolni tiklash oynasidan administrator tekshiruvini so‘rang.' },
  expired: { en: '⌛ That request expired. Send /forgot to start again.', ru: '⌛ Запрос устарел. Отправьте /forgot, чтобы начать заново.', uz: '⌛ So‘rov muddati tugadi. Qayta boshlash uchun /forgot yuboring.' },
  cancel: { en: 'Cancelled.', ru: 'Отменено.', uz: 'Bekor qilindi.' },
  rate: { en: '⏳ Too many requests. Please try again later.', ru: '⏳ Слишком много запросов. Попробуйте позже.', uz: '⏳ So‘rovlar juda ko‘p. Keyinroq urinib ko‘ring.' },
  linked: { en: '✅ Telegram connected to your KinoQuiz account.', ru: '✅ Telegram подключён к вашему аккаунту KinoQuiz.', uz: '✅ Telegram KinoQuiz hisobingizga ulandi.' },
  linkExpired: { en: '⚠️ This code expired. Press Connect again on the site.', ru: '⚠️ Код устарел. Нажмите «Подключить» на сайте ещё раз.', uz: '⚠️ Kod eskirgan. Saytda “Ulash” tugmasini qayta bosing.' },
  unlinked: { en: '🔌 This chat is no longer connected to a KinoQuiz account.', ru: '🔌 Этот чат больше не подключён к аккаунту KinoQuiz.', uz: '🔌 Bu chat endi KinoQuiz hisobiga ulanmagan.' },
  notLinked: { en: 'This chat is not connected to any account.', ru: 'Этот чат не подключён ни к какому аккаунту.', uz: 'Bu chat hech qanday hisobga ulanmagan.' },
  handoff: { en: 'I passed this to our team, they will reply soon. 🙏', ru: 'Я передал это команде, скоро ответят. 🙏', uz: 'Buni jamoamizga uzatdim, tez orada javob berishadi. 🙏' }
};
Object.assign(TX, {
  noOrder: { en: 'I could not find that order. Please place it again on the site.', ru: 'Заказ не найден. Оформите его на сайте ещё раз.', uz: 'Buyurtma topilmadi. Saytda qaytadan buyurtma bering.' },
  alreadyPaid: { en: '✅ This order is already paid. Thank you!', ru: '✅ Этот заказ уже оплачен. Спасибо!', uz: '✅ Bu buyurtma allaqachon to‘langan. Rahmat!' },
  noOpenOrder: { en: 'I do not see an unpaid order for you. Place an order on the site first, then open the “Pay in Telegram” link.', ru: 'Неоплаченных заказов не вижу. Сначала оформите заказ на сайте и откройте ссылку «Оплатить в Telegram».', uz: 'To‘lanmagan buyurtmangiz ko‘rinmayapti. Avval saytda buyurtma bering, so‘ng “Telegramda to‘lash” havolasini oching.' },
  receiptGot: { en: '🧾 Receipt received. We are checking it and will reply here soon.', ru: '🧾 Чек получен. Проверяем и скоро ответим здесь.', uz: '🧾 Chek qabul qilindi. Tekshirib, tez orada shu yerda javob beramiz.' },
  payOk: { en: '✅ Payment for order {code} is confirmed. Thank you! We will prepare your order.', ru: '✅ Оплата заказа {code} подтверждена. Спасибо! Готовим ваш заказ.', uz: '✅ {code} buyurtma to‘lovi tasdiqlandi. Rahmat! Buyurtmangizni tayyorlaymiz.' },
  payNo: { en: '❌ We could not confirm the payment for order {code}. Please send a clear receipt photo again, or write to us here.', ru: '❌ Не удалось подтвердить оплату заказа {code}. Отправьте чёткое фото чека ещё раз или напишите нам здесь.', uz: '❌ {code} buyurtma to‘lovini tasdiqlab bo‘lmadi. Chek rasmini aniqroq qilib qayta yuboring yoki shu yerga yozing.' }
});
Object.assign(TX, {
  notifyOff: { en: '🔕 Notifications are off. Send /subscribe to turn them back on.', ru: '🔕 Уведомления отключены. Отправьте /subscribe, чтобы включить снова.', uz: '🔕 Xabarnomalar o‘chirildi. Qayta yoqish uchun /subscribe yuboring.' },
  notifyOn: { en: '🔔 Notifications are on: friend requests, game invitations, big movie news and KinoQuiz updates.', ru: '🔔 Уведомления включены: запросы в друзья, приглашения в игру, главные новости кино и обновления KinoQuiz.', uz: '🔔 Xabarnomalar yoqildi: do‘stlik so‘rovlari, o‘yin takliflari, katta kino yangiliklari va KinoQuiz yangilanishlari.' },
  chooseLang: { en: '🌐 <b>Tilni tanlang · Выберите язык · Choose your language</b>', ru: '🌐 <b>Tilni tanlang · Выберите язык · Choose your language</b>', uz: '🌐 <b>Tilni tanlang · Выберите язык · Choose your language</b>' },
  langSet: { en: '✅ Language: English', ru: '✅ Язык: русский', uz: '✅ Til: o‘zbekcha' },
  linkUsage: { en: 'Send /link and the code shown on the site, for example: /link ABC123', ru: 'Отправьте /link и код с сайта, например: /link ABC123', uz: 'Saytdagi kod bilan /link yuboring, masalan: /link ABC123' }
});
const tx = (lang, k) => (TX[k][lang] || TX[k].en);

// Short-lived Telegram recovery conversation state is stored in Firestore so Render restarts do not lose it.
const recCache = new Map();   // chatId -> { step:'identifier', exp }
const recChecked = new Set();   // chats whose state we already looked up (one server = the only writer, so 'none' stays true)
function recDel(chat) { recCache.delete(chat); recChecked.add(chat); db.doc('tgRecovery/' + chat).delete().catch(() => {}); }   // background clean-up, nobody waits for it
async function recGet(chat) {
  let st = recCache.get(chat);
  if (!st && !recChecked.has(chat)) {
    try { const d = await db.doc('tgRecovery/' + chat).get(); st = d.exists ? d.data() : null; recChecked.add(chat); } catch (e) { console.error('tgRecovery read:', e.message); }
    if (st) recCache.set(chat, st);
    if (recChecked.size > 5000) recChecked.clear();
  }
  if (st && st.exp < Date.now()) { await recDel(chat); return null; }
  return st || null;
}
function recSet(chat, st) {
  recCache.set(chat, st); recChecked.add(chat); if (recCache.size > 2000) recCache.clear();
  db.doc('tgRecovery/' + chat).set(st).catch(e => console.error('tgRecovery write:', e.message));   // saved in the background so /forgot answers at once
}
const tempMessage = (lang, u, d, pw) => { const T = TEMPT[lang] || TEMPT.en; return `🔑 <b>${T.h}</b>\n${T.login}: <code>${esc(u.email)}</code>${d.username ? `  ${T.or}  <code>${esc(d.username)}</code>` : ''}\n${T.pw}: <code>${esc(pw)}</code>\n${T.note}`; };

const recent = [];   // the last password-recovery attempts: what really happened (shown by /diag, also in the Render log)
const maskEmail = e => { const x = String(e || ''), i = x.indexOf('@'); return i > 0 ? x[0] + '***' + x.slice(i) : x.slice(0, 1) + '***'; };
function note(who, email, account, result, ms) {
  recent.unshift({ at: Date.now(), who, email: maskEmail(email), account, result, ms }); if (recent.length > 8) recent.length = 8;
  console.log(`recovery: ${who} ${maskEmail(email)} | account: ${account} | ${result}${ms != null ? ' | ' + ms + ' ms' : ''}`);
}
const alertTeam = async text => { for (const c of await supportChats()) await say(c, text); };
async function recoveryIdentifier(chat, text, lang, from) {
  const identifier = lower(text).replace(/^@/, '');
  if (!identifier || identifier.length > 120) return say(chat, tx(lang, 'badEmail'));
  if (!allow('botfg:' + sha(identifier), 3, 3600e3) || !allow('botfgchat:' + chat, 6, 3600e3)) { await recDel(chat); return say(chat, tx(lang, 'rate')); }
  const t0 = Date.now();
  tg('sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => {});   // the person sees the bot is working
  const u = await findUser(identifier);
  if (!u) {
    note('bot', identifier, 'not disclosed', 'unknown account or unlinked Telegram');
    recDel(chat);
    return say(chat, tx(lang, 'notVerified'));
  }
  const [linked, profile] = await Promise.all([chatOf(u.uid), db.doc('users/' + u.uid).get()]);   // two independent reads at the same time
  if (String(linked) !== String(chat)) {
    note('bot', identifier, 'not disclosed', 'unknown account or unlinked Telegram');
    recDel(chat);
    return say(chat, tx(lang, 'notVerified'));
  }
  const d = profile.data() || {};
  recDel(chat);
  const pw = await issueTemp(u.uid);
  note('bot', identifier, 'verified', 'Telegram chat matches linked account', Date.now() - t0);
  return say(chat, tempMessage(lang, u, d, pw));
}

// Connect this Telegram chat to the account that created the code on the site (/start link_CODE or /link CODE).
async function linkAccount(chat, from, lang, rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  const s = await db.doc('tgCodes/' + code).get();
  if (!s.exists || s.data().exp < Date.now()) return say(chat, tx(lang, 'linkExpired'));
  const old = await db.collection('tgLinks').where('chatId', '==', chat).get();
  await Promise.all(old.docs.filter(d => d.id !== s.data().uid).map(d => d.ref.delete()));
  await db.doc('tgLinks/' + s.data().uid).set({ chatId: chat, username: from, at: Date.now() });
  await s.ref.delete();
  return say(chat, tx(lang, 'linked'));
}

// The language picker (Uzbek / Russian / English). What the person asked for is kept in the button, and continues after the choice.
const PAY_RE = /^\/start pay_([A-Za-z0-9]{6})$/, LINK_RE = /^\/start link_([A-Za-z0-9]{4,12})$|^\/link(?:@\w+)?\s+([A-Za-z0-9]{4,12})$/i;
async function askLang(chat, text) {
  const t = String(text || '').trim(), pay = t.match(PAY_RE), lk = t.match(LINK_RE);
  let p = '';   // '' = show the welcome after the choice, 'n' = only change the language
  if (pay) p = 'P' + pay[1];
  else if (lk) p = 'L' + (lk[1] || lk[2]);
  else if (/^\/(forgot|reset)(@\w+)?$/i.test(t) || /^\/start forgot$/i.test(t)) p = 'f';
  else if (/^\/lang(uage)?(@\w+)?$/i.test(t)) p = 'n';
  return say(chat, TX.chooseLang.en, { reply_markup: { inline_keyboard: LANGS.map(l => [{ text: LANG_BTN[l], callback_data: 'lang:' + l + ':' + p }]) } });
}
async function handleLangPick(cb, lang, payload) {
  tg('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
  const chat = cb.message?.chat?.id;
  if (!chat || cb.message.chat.type !== 'private' || !LANGS.includes(lang)) return;
  await saveLang(chat, lang);
  await tg('editMessageText', { chat_id: chat, message_id: cb.message.message_id, text: tx(lang, 'langSet') }).catch(() => {});   // also removes the buttons
  if (payload === 'n') return;
  const next = payload === 'f' ? '/forgot' : /^L[A-Za-z0-9]{4,12}$/.test(payload) ? '/start link_' + payload.slice(1) : /^P[A-Za-z0-9]{6}$/.test(payload) ? '/start pay_' + payload.slice(1) : '/start';
  return handleText(chat, next, cb.from?.username || '', lang);
}

// /diag (owners/admins whose Telegram is connected): shows what is really wrong. /diag mail also sends a test e-mail to the first owner.
async function diag(chat, withMail) {
  const t0 = Date.now(); await db.doc('tgPrefs/ping').get().catch(() => {}); const fsMs = Date.now() - t0;
  const w = ((await tg('getWebhookInfo', {}).catch(() => null)) || {}).result || {};
  const mine = PUBLIC ? `${PUBLIC}/telegram/${E.WEBHOOK_SECRET}` : '';
  const lines = [
    '🩺 <b>KinoQuiz diagnostics</b>',
    `Server: up ${Math.round(process.uptime() / 60)} min · Node ${process.version}`,
    `Firestore read: ${fsMs} ms`,
    `Webhook: ${!w.url ? '<b>NOT SET</b> (Telegram cannot reach the server)' : w.url === mine ? 'set, points to this server' : '<b>points to ANOTHER address</b> (an old/second server?)'} · waiting messages: ${w.pending_update_count ?? '?'}` + (w.last_error_message ? `\nLast Telegram error: ${esc(w.last_error_message)} (${new Date((w.last_error_date || 0) * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC)` : ''),
    `E-mail: ${mailKind}${lastMailErr ? ' · last error: ' + esc(lastMailErr) : ''}`,
    `AI: ${AI_KEY ? 'on' : 'off'}`
  ];
  if (withMail) { const t = Date.now(), ok = await mail(OWNERS[0], 'KinoQuiz mail test', 'If you can read this, e-mail sending works.'); lines.push(`Test e-mail to ${esc(OWNERS[0])}: ${ok ? 'SENT' : 'FAILED — ' + esc(lastMailErr)} (${Date.now() - t} ms)`); }
  else lines.push('Send <code>/diag mail</code> to test e-mail sending.');
  lines.push('', '<b>Recent password-recovery attempts</b> (since the server started):');
  if (!recent.length) lines.push('none yet');
  for (const r of recent) lines.push(`• ${new Date(r.at).toISOString().slice(11, 16)} UTC · ${r.who} · ${esc(r.email)} · account ${esc(r.account)} · ${esc(r.result)}${r.ms != null ? ' (' + r.ms + ' ms)' : ''}`);
  return say(chat, lines.join('\n'));
}

async function handleText(chat, text, from, lang) {
  if (PAY_RE.test(text)) {                                      // "Pay in Telegram" link from the site
    if (limited(chat)) return;
    const q = await db.collection('orders').where('code', '==', text.slice(-6).toUpperCase()).limit(1).get();
    if (q.empty) return say(chat, tx(lang, 'noOrder'));
    const o = q.docs[0].data();
    await q.docs[0].ref.update({ chatId: chat, tgUser: from });
    return say(chat, o.pay === 'paid' ? tx(lang, 'alreadyPaid') : payInstructions(lang, o));
  }
  const lk = text.match(LINK_RE);                               // account linking: the site's button or "/link CODE"
  if (lk) return linkAccount(chat, from, lang, lk[1] || lk[2]);
  const cmd = (text.match(/^\/(\w+)(?:@\w+)?(?:\s+(.*))?$/s) || [])[1]?.toLowerCase();
  const arg = (text.match(/^\/\w+(?:@\w+)?\s+(.*)$/s) || [])[1] || '';
  if (cmd === 'diag' && (await adminChats()).includes(chat)) return diag(chat, /^mail$/i.test(arg.trim()));
  if (cmd === 'recoveryapprove' || cmd === 'recoveryreject') {
    if (!(await adminChats()).includes(chat)) return say(chat, '⛔ Admin access required.');
    const ticketId = String(arg || '').trim().toUpperCase();
    if (!/^[A-F0-9]{8}$/.test(ticketId)) return say(chat, 'Usage: /' + cmd + ' TICKET');
    const ref = db.doc('recoveryTickets/' + ticketId), snap = await ref.get();
    if (!snap.exists || snap.data().status !== 'pending' || snap.data().exp < Date.now()) return say(chat, 'Ticket not found, expired, or already handled.');
    const ticket = snap.data();
    if (cmd === 'recoveryreject') { await ref.update({ status: 'rejected', reviewedAt: Date.now(), reviewedBy: chat }); return say(chat, 'Ticket ' + ticketId + ' rejected.'); }
    if (!ticket.uid) return say(chat, 'No matching account was found for this request.');
    const claimed = await db.runTransaction(async tx => { const s = await tx.get(ref); if (!s.exists || s.data().status !== 'pending' || s.data().exp < Date.now()) return false; tx.update(ref, { status: 'processing', reviewedBy: chat, reviewedAt: Date.now() }); return true; });
    if (!claimed) return say(chat, 'Ticket is already being handled.');
    try {
      const account = await auth.getUser(ticket.uid), profile = (await db.doc('users/' + ticket.uid).get()).data() || {};
      const pw = await issueTemp(ticket.uid);
      await ref.update({ status: 'approved', completedAt: Date.now() });
      return say(chat, `✅ <b>Ticket ${ticketId} approved</b>
Account: <code>${esc(profile.username || account.email || ticket.uid)}</code>
Temporary password: <code>${esc(pw)}</code>
Deliver it only after independently verifying the person's identity. They must change it immediately.`);
    } catch (e) { await ref.update({ status: 'pending', reviewedBy: null, reviewedAt: null }).catch(() => {}); throw e; }
  }
  if (cmd === 'stop' || cmd === 'mute') { await db.doc('tgPrefs/' + chat).set({ notify: false }, { merge: true }); return say(chat, tx(lang, 'notifyOff')); }
  if (cmd === 'subscribe' || cmd === 'notify') { await db.doc('tgPrefs/' + chat).set({ notify: true }, { merge: true }); return say(chat, tx(lang, 'notifyOn')); }
  if (cmd === 'announce') { if (!(await adminChats()).includes(chat)) return say(chat, '⛔ Admin access required.'); return startAnnounce(chat, arg); }
  if (cmd === 'link') return say(chat, tx(lang, 'linkUsage'));
  if (cmd === 'cancel') { await recDel(chat); return say(chat, tx(lang, 'cancel')); }
  if (cmd === 'lang' || cmd === 'language') return askLang(chat, '/lang');
  if (cmd === 'forgot' || cmd === 'reset' || (cmd === 'start' && arg.trim() === 'forgot')) {   // password recovery by bot
    await recSet(chat, { step: 'identifier', exp: Date.now() + 600000 });
    return say(chat, tx(lang, 'askEmail'));
  }
  if (cmd === 'unlink') {
    const q = await db.collection('tgLinks').where('chatId', '==', chat).get();
    if (q.empty) return say(chat, tx(lang, 'notLinked'));
    await Promise.all(q.docs.map(d => d.ref.delete())); return say(chat, tx(lang, 'unlinked'));
  }
  if (cmd === 'start' || cmd === 'help') return say(chat, esc(tx(lang, 'welcome')));
  const st = await recGet(chat);
  if (st) return st.step === 'identifier' ? recoveryIdentifier(chat, text, lang, from) : (recDel(chat), say(chat, tx(lang, 'expired')));
  if (/^\d{6}$/.test(text.replace(/[\s-]/g, ''))) return say(chat, tx(lang, 'expired'));
  if (cmd) return say(chat, esc(tx(lang, 'welcome')));
  if (limited(chat)) return;
  if (SUPPORT_GROUP) {
    const hm = await db.doc('humanMode/' + chat).get().catch(() => null);
    if (hm && hm.exists && hm.data().until > Date.now()) { await say(SUPPORT_GROUP, `💬 <b>Customer message</b> from @${esc(from)} (chat ${chat}):\n${esc(text)}`); return; }
  }
  tg('sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => {});
  let answer = ((await ai(chat, text, lang)) || '').replace(/\[\[HANDOFF\]\]/g, '').trim();   // the AI answers on its own; nobody has to step in
  if (!answer) answer = faqAnswer(lang, text);   // AI service down or no key: built-in answer instead of waiting for a person
  say(chat, esc(answer));
  if (SUPPORT_GROUP && E.SUPPORT_FORWARD_ALL === '1') say(SUPPORT_GROUP, `👤 <b>@${esc(from || 'user')}</b> (chat ${chat}):\n${esc(text)}\n\n🤖 ${esc(answer)}`);
}

app.post('/telegram/' + E.WEBHOOK_SECRET, async (req, res) => {
  res.sendStatus(200);
  if (req.body.callback_query) return handleCallback(req.body.callback_query).catch(e => console.error(e));
  const m = req.body.message;
  if (m && m.chat && m.chat.type !== 'private') {   // group chats: only used by the support team
    const gtext = (m.text || '').trim();
    if (/^\/groupid(@\w+)?$/i.test(gtext)) return say(m.chat.id, `This group's ID: <code>${m.chat.id}</code>\nPut it in Render as <b>SUPPORT_GROUP_ID</b>.`);
    // A team member replies to a "Support request" message -> the answer is sent to that customer.
    if (SUPPORT_GROUP && String(m.chat.id) === SUPPORT_GROUP && /^\/announce(@\w+)?(\s|$)/i.test(gtext)) return startAnnounce(m.chat.id, gtext.replace(/^\/announce(@\w+)?\s*/i, ''));
    if (SUPPORT_GROUP && String(m.chat.id) === SUPPORT_GROUP && /^\/ai(@\w+)?$/i.test(gtext) && m.reply_to_message?.from?.is_bot) {   // reply "/ai" = give the customer back to the AI
      const t0 = ((m.reply_to_message.text || '').match(/\(chat (-?\d+)\)/) || [])[1];
      if (t0) { await db.doc('humanMode/' + t0).delete().catch(() => {}); tg('sendMessage', { chat_id: m.chat.id, text: '🤖 The AI answers this customer again', reply_to_message_id: m.message_id }).catch(() => {}); }
      return;
    }
    if (SUPPORT_GROUP && String(m.chat.id) === SUPPORT_GROUP && gtext && !gtext.startsWith('/') && m.reply_to_message?.from?.is_bot) {
      const target = ((m.reply_to_message.text || '').match(/\(chat (-?\d+)\)/) || [])[1];
      if (target) {
        await db.doc('humanMode/' + target).set({ until: Date.now() + HUMAN_MIN * 60000, by: m.from?.username || '' }).catch(e => console.error('humanMode:', e.message));
        const sent = await tg('sendMessage', { chat_id: target, text: `💬 ${gtext}` }).catch(() => null);
        tg('sendMessage', { chat_id: m.chat.id, text: sent && sent.ok ? `✅ Sent. For ${HUMAN_MIN} min the customer's messages come to this group and the AI stays quiet (reply /ai to a message to hand back sooner)` : '⚠️ Could not send (the customer may have blocked the bot)', reply_to_message_id: m.message_id }).catch(() => {});
      }
    }
    return;
  }
  if (!m || m.chat?.type !== 'private') return;
  if (!m.text) return (m.photo || m.document) ? handleReceipt(m).catch(e => console.error(e)) : undefined;
  const chat = m.chat.id, text = m.text.trim(), from = m.from?.username || '', t0 = Date.now();
  try {
    const lang = await savedLang(chat);
    if (!lang) { if (limited(chat)) return; return await askLang(chat, text); }   // first contact: the person picks Uzbek / Russian / English
    return await handleText(chat, text, from, lang);
  } catch (e) { console.error(e); }
  finally { const ms = Date.now() - t0; if (ms > 1500) console.log(`slow bot update: ${ms} ms (chat ${chat}, ${text.slice(0, 12).replace(/[\w.-]+@[\w.-]+/, '<email>')})`); }
});

/* ---------- automatic setup on every start ---------- */
async function ensureOwners() {
  for (const email of OWNERS) {
    try {
      const r = await ensureOwner(email);
      console.log(r.created ? `owner created: ${email}` + (r.usedInitial ? ' (sign in with OWNER_INITIAL_PASSWORD, you must change it)' : ' -> open the site and sign in with OWNER_INITIAL_PASSWORD') : `owner ok: ${email}`);
    } catch (e) { console.error('owner setup failed for', email, '-', e.message); }
  }
}
async function publishRules() {
  if (E.DISABLE_RULES_SYNC) return;
  try { await admin.securityRules().releaseFirestoreRulesetFromSource(fs.readFileSync(path.join(__dir, 'firestore.rules'), 'utf8')); console.log('firestore rules published'); }
  catch (e) { console.error('firestore rules NOT published (paste firestore.rules in the Firebase console):', e.message); }
  try { await admin.securityRules().releaseStorageRulesetFromSource(fs.readFileSync(path.join(__dir, 'storage.rules'), 'utf8')); console.log('storage rules published'); }
  catch (e) { console.error('storage rules NOT published (paste storage.rules in the Firebase console):', e.message); }
}

app.listen(E.PORT || 3000, async () => {
  console.log('server up', '| e-mail:', mailKind === 'OFF' ? 'OFF (set MAIL_WEBHOOK_URL + MAIL_WEBHOOK_SECRET)' : mailKind, '| AI:', AI_KEY ? 'on' : 'off');
  if (!(GAS_URL && GAS_SECRET) && (BREVO || RESEND) && !FROM_EMAIL) console.error('MAIL_FROM is missing: set it to the sender address you verified at your e-mail provider.');
  if (mailKind === 'smtp') mailer.verify().then(() => console.log('smtp ok')).catch(e => console.error('smtp NOT working (Render free plan blocks SMTP ports):', e.message));
  const botIdentity = await tg('getMe', {}).catch(e => ({ ok: false, description: e.message }));
  const actualBot = botIdentity && botIdentity.ok && botIdentity.result ? botIdentity.result.username : '';
  const botMatches = actualBot.toLowerCase() === 'kinoquizofficial_bot';
  if (!actualBot) console.error('Telegram bot identity check failed:', botIdentity && botIdentity.description || 'unknown error');
  else if (!botMatches) console.error(`WARNING: TELEGRAM_BOT_TOKEN belongs to @${actualBot}, expected @KinoQuizofficial_bot. Webhook registration is skipped to avoid changing the wrong bot.`);
  else console.log('Telegram bot identity verified: @' + actualBot);
  if (PUBLIC && botMatches) {
    console.log('webhook:', (await tg('setWebhook', { url: `${PUBLIC}/telegram/${E.WEBHOOK_SECRET}`, allowed_updates: ['message', 'callback_query'] }).catch(e => ({ description: String(e) }))).description);
    // Free Render sleeps after 15 min without traffic; pinging ourselves keeps the bot awake.
    setInterval(() => fetch(PUBLIC + '/healthz').catch(() => {}), 4 * 60 * 1000);
    // A cold Firestore/Auth connection costs 1-3 s on the first request. Touch both regularly so /forgot never pays that price.
    const warm = () => { db.doc('tgPrefs/ping').get().catch(() => {}); auth.getUserByEmail(OWNERS[0] || 'warm@up.invalid').catch(() => {}); };
    warm(); setInterval(warm, 4 * 60 * 1000);
  } else if (!PUBLIC) console.log('PUBLIC_URL / RENDER_EXTERNAL_URL not set: Telegram webhook not registered');
  const CMDS = {
    en: [['start', 'Start / help'], ['forgot', 'Recover your password'], ['lang', 'Change language'], ['unlink', 'Disconnect this chat from your account'], ['stop', 'Turn off notifications'], ['subscribe', 'Turn notifications on']],
    ru: [['start', 'Начать / справка'], ['forgot', 'Восстановить пароль'], ['lang', 'Сменить язык'], ['unlink', 'Отключить чат от аккаунта'], ['stop', 'Отключить уведомления'], ['subscribe', 'Включить уведомления']],
    uz: [['start', 'Boshlash / yordam'], ['forgot', 'Parolni tiklash'], ['lang', 'Tilni o‘zgartirish'], ['unlink', 'Chatni hisobdan uzish'], ['stop', 'Xabarnomalarni o‘chirish'], ['subscribe', 'Xabarnomalarni yoqish']]
  };
  if (botMatches) {
    tg('setMyCommands', { commands: CMDS.en.map(([command, description]) => ({ command, description })) }).catch(() => {});
    for (const l of ['ru', 'uz']) tg('setMyCommands', { language_code: l, commands: CMDS[l].map(([command, description]) => ({ command, description })) }).catch(() => {});
  }
  await ensureOwners();
  await publishRules();
  news.start();
});
