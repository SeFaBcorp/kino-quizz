## Recovery attempts are recorded (v32)
Every "forgot password" attempt (bot and site) is now written to the Render log and shown by `/diag`, with the e-mail masked (`a***@gmail.com`): **account found / NOT FOUND**, and whether the e-mail was **handed to the e-mail service**, **FAILED** (with the reason) or **instant** (linked Telegram), plus how long it took. This tells you at once which case you are in:
- `NOT FOUND` -> the address typed in the bot is not an account on the site (use the exact e-mail you signed up with);
- `handed to the e-mail service` but nothing in the inbox -> look in **Spam**, and in the sender Gmail's **Sent** folder (Sent has it = the relay works and it is a delivery/Spam matter; Sent is empty = open script.google.com -> your project -> *Executions* to see the error);
- `FAILED` -> the line says why (wrong secret, deployment not "Anyone", no permission, timeout).

## Speed + self-diagnosis (v31)
- **The bot answers at once.** In "forgot password" the bot replies immediately and sends the e-mail in the background; if the e-mail fails, a second message says so (and the team is told why). Before, the person waited in silence for the whole e-mail send.
- **E-mail can no longer hang the bot.** Every e-mail provider call stops after 20 s (`MAIL_TIMEOUT_MS` to change).
- **Linked chats are instant.** If this Telegram chat was connected to the account (Profile -> Telegram), the bot gives the temporary password right away, with no e-mail at all.
- **Fewer database reads per message** (recovery state is remembered in memory when there is none; the product list for the AI is cached for 60 s).
- **`/diag`** (only for owners/admins whose Telegram is connected) shows: server uptime, Firestore speed, whether Telegram's webhook is set and points to THIS server, how many messages wait, Telegram's last delivery error, e-mail status and last e-mail error. **`/diag mail`** also sends a test e-mail to the first owner address and tells how long it took.
- Render log line `slow bot update: N ms` appears when a bot message takes longer than 1.5 s.
- **If the bot does not answer at all**, open `https://api.telegram.org/bot<YOUR_TOKEN>/getWebhookInfo` in a browser (never share this link: it contains the token). `url` empty = webhook not registered; `last_error_message` says why Telegram cannot reach the server; a big `pending_update_count` = the server is down or asleep.

## Bot language + forgot-password fixes (v30)
**Language.** The first time someone opens the bot (any entry: /start, /forgot, a "Pay in Telegram" link, the site's Connect button) it shows three buttons: **O‘zbekcha / Русский / English**. The choice is saved (Firestore `tgPrefs/{chat}`) and used for every bot message, the AI answers, the order/payment messages and the e-mails the bot sends. What the person asked for continues right after they choose. `/lang` changes it later. The old behaviour (guessing from the phone's language) is only a fallback for receipt photos sent before a language was chosen. The command menu (the `/` button) is registered in the three languages too.

**Why the e-mail never arrived while the bot said it was sent.** When sending failed, the bot still answered "I sent a 6-digit code" and only warned admins who had linked Telegram. Now:
- if the e-mail fails the person is told (`could not send the e-mail right now`), their tries are not used up, and the team chat (`SUPPORT_GROUP_ID`, or linked admins) gets a message with the real reason (for example `gmail-relay 200 bad secret`);
- if the person's Telegram chat is already linked to that account, the bot gives the temporary password directly when e-mail is down;
- every failed Telegram send is now written to the Render log instead of disappearing;
- the code can be typed as `123 456` or `123-456`;
- the "I sent a code" message also says to check Spam;
- the e-mails themselves (verification code, temporary password) are in Uzbek / Russian / English; the site passes the language the visitor is using.

**Recovery no longer breaks on restart.** The "e-mail -> code" step used to live in server memory, so a Render restart or sleep in between made the code useless. It is now stored in Firestore (`tgRecovery/{chat}`, 10 minutes, 5 tries).

**`/link CODE` now works.** The site tells people to send `/link CODE` when Telegram does not open, but the bot only understood the `/start link_CODE` deep link.

**If the e-mail still does not arrive**, look at Render -> Logs: `e-mail: gmail-relay` must appear at start-up, and a line `mail failed: ...` gives the exact reason. For the Gmail relay: Apps Script -> Deploy -> *Manage deployments* -> edit -> **New version**, *Who has access: Anyone*, and `SECRET` in the script must equal `MAIL_WEBHOOK_SECRET` on Render.

## SEO (v28)
`seo.js` gives every language its own address and proper tags: `/uz/ /ru/ /en/` (the app, with title, description, canonical, hreflang, Open Graph, JSON-LD), content pages `/{lang}/kino-viktorina`, `marvel-quiz`, `dostlar-bilan-oynash`, `kino-yangiliklari` (+ one page per news story), `/sitemap.xml`, `/robots.txt`. `/` shows the Uzbek version.
After deploying:
1. Open https://search.google.com/search-console, add the property `https://kino-quizz.onrender.com`, verify it, then **Sitemaps -> add `sitemap.xml`**. Do the same in Bing Webmaster Tools and Yandex Webmaster.
2. In Search Console use **URL inspection** on `/uz/` and `/uz/kino-viktorina` and press *Request indexing*.
3. Share the new addresses (Telegram channel, social networks): links from other sites are what lifts the ranking.
News story pages with a very short summary are marked `noindex` on purpose (thin content); they still work for readers.
Adding Turkish later: add `tr` to `LANGS`/`HL`, the slugs, and the texts in `seo.js`, plus the translations in the app.

## News: how to switch the translation on (v28)
1. Create an API key at https://console.anthropic.com (Settings -> API keys) and add a few dollars of credit.
2. Render -> your service -> Environment: set `ANTHROPIC_API_KEY` = the key, `AI_PROVIDER` = `anthropic`. Optional and cheaper: `NEWS_AI_MODEL` = `claude-haiku-5-5`.
3. Save (Render restarts). After about 20 seconds the server fetches the feeds. Admins can also press **Refresh now** on the News page.
Never paste the key into the code, the zip or a chat: only into Render's Environment page.
Without a key the news page is no longer empty: stories appear in English (marked auto) and are translated automatically once the key works.
The Render free plan sleeps when nobody visits; news refreshes when the server wakes up (and every hour while it is awake).

# KinoQuiz v19

## Live quiz lobby (Play with friends)
2-8 players on their own phones. RACE rules: the first correct answer wins the question (the server lets only one claim through), 3 tries each, 30 s per question, then 'who found it' and the next question. Every collection round has an animated intro; round 1 = 1 point per question, round 2 = 2 points, and so on. Scores are hidden during the game (only who found each answer is shown); the end screen shows the ranking and your own score. Collections can still be played solo from the Quiz page; Akinator is always exactly 2 players. Rooms: Firestore `qrooms/{CODE}`. One code box joins either kind of room.

## Akinator duel (Play with friends -> Akinator)
Two players on two phones. One hides a character, the other asks questions and gets **Yes / No / Maybe** (25 questions, 3 wrong guesses). Roles swap on every rematch.
- **Rooms** live in Firestore `rooms/{CODE}`; the secret is stored in `rooms/{CODE}/priv/{uid}` which only its owner can read, so the opponent cannot peek.
- **Invitations**: the host presses Invite next to a friend -> `POST /api/rooms/invite` -> the friend gets a banner (collection `inbox`). A room code also works.
- **Reliability**: every step is a Firestore transaction that names the step it expects, so double taps / retries are ignored; a heartbeat shows when the opponent is offline; a refresh rejoins the room; leaving closes the room for both.
- **Deploy**: redeploy the server (it publishes the new `firestore.rules` itself) and the `public/` folder.

# KinoQuiz v18


## Franchise themes (Profile -> Theme)
Nine new colour themes, each with light and dark mode: Dark Side (black + red), Web Slinger (Spider-Man red/blue), Doomsday (black + toxic green), Heroes Assemble (Avengers), Dark Knight (Gotham black + yellow), Man of Steel (blue/red/yellow), Wizard School (burgundy + gold), Iron Throne (Game of Thrones steel + ice) and Middle-earth Gold. Colours only, no logos.
**Theme scenes:** each franchise theme also has an animated backdrop (ruined skyline + glowing rift and drifting embers for Doomsday, red eclipse for Dark Side, web corner for Web Slinger, rain + searchlight for Dark Knight, castle + sparkles for Wizard School, snow + mountains for Iron Throne, and so on). Turn it off in Profile -> Theme -> "Theme scene & animation"; it also respects the device's reduced-motion setting.

## What changed in v18 (quiz studio + desktop menu)
- **Desktop: no menu button.** On screens wider than 900 px the sidebar is always open and the hamburger button is gone. Phones/tablets keep the slide-in menu.
- **Quiz studio fixed.** Before, every question box was `required`, so Publish silently failed unless all 7 rounds were completely filled. Now empty rounds/boxes are simply skipped (at least one question is needed), and any real problem is shown in red under the button, with the broken question highlighted and scrolled into view. The Publish button shows "Saving..." and cannot be double-clicked.
- **Files upload the moment you choose them**, with a preview (image/video/audio), a progress bar, and "Uploaded - everyone can see it". Failures are shown right there. Publish waits for any upload still running.
- **Faster question writing:** round tabs with live question counts, sticky Publish bar with totals, Enter in the answer box jumps to the next question (adds one if needed), and *Paste many questions at once* in every round (`Question => Answer | alt answer => optional media link`, also works pasted from Excel).

# KinoQuiz v16

## What changed in v16 (phones, safety, friends, news)
- **Game mode like Kahoot.** Pressing Play opens the real browser full screen (Android, iPad, desktop). iPhone Safari has no full-screen API, so the game also hides every menu and shows only a slim top bar (progress, ⛶, ✕). For a true full screen on iPhone: Share -> *Add to Home Screen*, then open KinoQuiz from the icon (`manifest.webmanifest` + icons are included; a hint is shown on iPhones).
- **"Are you sure?" before leaving.** Menu taps, logout, the browser Back button / iPhone swipe-back, and closing the tab all ask first while a game is running or a quiz is being written. Delete buttons (quiz, news, product, friend, avatar) ask too. Tapping outside the login window no longer closes it when something is typed.
- **Nothing is lost.** The quiz studio auto-saves a draft on this device (typing, added questions, media slots; picked files must be chosen again) and restores it with a "Draft restored" bar. A running game is saved after every answer: **Resume your game** appears on Home and Quiz.
- **Question shuffle** switch on the Quiz and Lobby pages (order inside every round).
- **Uploaded files are visible to everyone.** With the server on, a file is never kept only on the creator's phone any more: the upload waits for the server or says so, saving a quiz with a device-only file is refused, and an unavailable file shows a clear note instead of silently disappearing.
- **Friends.** Only logged-in members can search; only registered usernames are found (no e-mails are ever shown). Friends are stored on the server (`/api/friends...`, collections `friends`, `presence`, not readable from the browser) and show a green dot when online. Players sitting on the same device are added under "Add a player on this device".
- **News like afisha.uz.** Card grid with pictures, category tabs: Marvel, DC, Premieres, Actors, Awards, Casting, Festivals, Football, Formula 1. New feeds: Marvel and DC (Google News search) and BBC Sport Football / F1. Everything is translated to Uz/Ru/En by the AI and shown in the chosen language. `NEWS_IMAGES=0` turns pictures off.
- Fixed: the page asked for a file that does not exist (`firebase-bridge.js`); old duplicate pages (v10 `index.html`, `index (1).html`) removed - the live site is `public/index.html`.
- **Owners:** set `OWNER_EMAILS=egabehruz0@gmail.com,dilshodabdurahimov12@gmail.com` in Render (check the first address is spelled exactly like the real Gmail, otherwise that account shows as a guest).

# KinoQuiz v15

One Node server (`index.js`) does everything: it serves the website (`public/`), the account API, the Telegram bot,
and on every start it automatically
- registers the Telegram webhook (uses Render's own URL),
- creates/claims the owner accounts from `OWNER_EMAILS`,
- publishes `firestore.rules` and `storage.rules`,
- pings itself every 10 minutes so the free Render instance stays awake.

## What changed in v15: automatic, translated news
`news.js` connects **Variety, Deadline, The Hollywood Reporter, IMDb News and Screen Daily**. Every `NEWS_REFRESH_MIN` minutes (default 60) the server
downloads their RSS feeds, has the AI (the same `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` the bot uses) translate each new headline and short summary
into **Uzbek, Russian and English**, picks the category, and saves it in Firestore `news`. The site shows the story in the language chosen with UZ / EN / RU.
- Only the headline and a short summary are stored; every story links to the original article.
- Admins/owners can press **Refresh now** under *News sources*. The chips there show Connected / Error per source.
- A story an admin deletes does not come back (ids are remembered in `newsMeta/seen`).
- IMDb has no public RSS, so IMDb News and Screen Daily are read through Google News' RSS search. Replace any feed with `NEWS_FEEDS` (see `.env.example`).
- Cost: only NEW stories are translated (about 4 per AI request). Set `NEWS_AI_MODEL` to a cheaper model if you want.

## What changed in v10
- **Sign in with e-mail OR username.** Both are unique (checked by the server when someone signs up).
- **Roles are decided by the server** after every sign-in. `OWNER_EMAILS` = owners (full power, can add admins, cannot be removed).
  Owners are created by the server, so nobody can sign up with an owner's e-mail and steal the role.
  An account that was self-registered with an owner e-mail **before** is claimed on the next start: its old password stops working
  and the owner sets a new one (Forgot password, or `OWNER_INITIAL_PASSWORD`). This is what fixes "I log in with my gmail and see Guest".
- **Forgot password, two ways**
  1. *By e-mail* — the site asks for e-mail or username; the server e-mails a **temporary password** (valid 24 h). At sign-in the site forces a new password.
  2. *By Telegram bot* — send `/forgot` to the bot → it asks for your **e-mail** → it e-mails a **6-digit code** to that address → you type the code in the bot → the bot sends the **temporary password**. (Code: 10 min, 5 tries.)
- New sign-in / recovery screens. The built-in `admin / admin123` login was removed.
- The bot also understands `/unlink`, `/help`, `/cancel` and answers in Uzbek, Russian or English.

## E-mail setup (needed for e-mail recovery and for the bot's verification code)
**Option A (no Brevo, no domain): send through your own Gmail with Google Apps Script.** Steps are at the top of `gmail-relay.gs`. Render env: `MAIL_WEBHOOK_URL` + `MAIL_WEBHOOK_SECRET`. Logs should show `e-mail: gmail-relay`. (Gmail limit ~100 mails/day.)

**Option B: Render's FREE plan blocks SMTP (Gmail SMTP will not work there), so use an HTTPS e-mail API. Brevo is free (300 e-mails/day):**
1. Create an account at https://www.brevo.com
2. *Senders, Domains & Dedicated IPs → Senders → Add a sender*: add the Gmail you want mail to come from and confirm the e-mail Brevo sends you.
3. *SMTP & API → API keys → Generate a new API key*.
4. Render → Environment: `BREVO_API_KEY` = that key, `MAIL_FROM` = the verified sender address. Save → Render redeploys.
5. In the Render logs you should see `e-mail: brevo`.

(Resend works too: `RESEND_API_KEY` + `MAIL_FROM`. Plain SMTP with `SMTP_*` only works on a paid Render plan or another host.)
Tip: mails from a free Gmail sender can land in Spam at first — tell people to check Spam. A domain of your own fixes that later.

## Deploy
1. Upload this folder's contents to the GitHub repo (index.js and package.json at the repo root, site in `public/`).
2. Render → Environment: `TELEGRAM_BOT_TOKEN`, `WEBHOOK_SECRET`, `FIREBASE_SERVICE_ACCOUNT`, `OWNER_EMAILS`, `BREVO_API_KEY`, `MAIL_FROM` (see `.env.example`).
3. Firebase Console → Authentication → Sign-in method: **Email/Password** must be enabled.
4. Open https://kino-quizz.onrender.com → **Sign in → Forgot password** with an owner e-mail → temporary password arrives by e-mail → set your own password.
   (No e-mail yet? Set `OWNER_INITIAL_PASSWORD` (8+ chars) once, sign in with it, you are forced to change it.)
5. Owners/admins: Profile → Telegram → Connect, to receive new-order alerts in the bot.

`seed.js` is optional (manual owner creation from a PC).


## Orders and payment (in the Telegram bot)
1. The customer places an order on the site. The server checks the stock, takes the prices from the database and saves the order with a 6-letter code.
2. The site shows a **Pay in Telegram** button. It opens the bot, which sends the order, the total (and UZS if `USD_TO_UZS` is set) and the card from `PAY_CARD`.
3. The customer pays and sends a photo/screenshot of the receipt to the bot.
4. Every owner/admin whose Telegram is connected (Profile -> Telegram) gets the receipt with **Confirm paid / Reject** buttons. The customer is told the result in the bot, and the order shows Awaiting payment / Receipt under review / Paid on the site.
Set `PAY_CARD`, `PAY_CARD_HOLDER` (and optionally `PAY_NOTE`, `USD_TO_UZS`) in Render -> Environment. Without `PAY_CARD` the bot tells the customer that the team will send the details.

## News: only big stories (v28)
The AI now gives every story a size score from 1 to 5 and only 4-5 (huge / major, world-famous things) are published. Small, niche and
routine stories are dropped. Change the bar with `NEWS_MIN_IMPORTANCE` (default 4; 3 lets more through). `NEWS_MAX_PER_SOURCE` (default 14) is how
many of the newest stories per source are looked at. Without an AI key a keyword list of famous franchises, stars, awards and clubs is used instead.
On the first run after this update the old small stories are removed automatically.

## Faster sign-in (v28)
The signed-in user is remembered on the device, so the site shows the account immediately (Firebase confirms it a moment later), and Firebase now starts as soon
as the page is parsed instead of after everything has loaded.

## News in your language (v29)
Uzbek / Russian / English versions come from the AI (best quality, needs `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`). If there is no key, or the AI is
down, the server now uses a free machine translation instead of leaving English, so the Uzbek interface always shows Uzbek news. Stories that were saved
in English before are translated on the next refresh (up to 40 per run). When the AI works again, new stories use it automatically.
