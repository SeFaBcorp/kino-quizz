## v52
**Harry Potter theme music included.** The uploaded soundtrack is installed as `public/themes/music/wizard.mp3`, matching the existing Wizard School · Harry Potter theme. Choose the Wizard School profile and turn on the theme-music speaker button to play it. Browsers may require a click before audio starts.

## v51
**Write questions for me.** Each round in the quiz studio has a box: type a topic, pick 3, 5 or 10, press *Write*. The drafts fill the question and answer boxes; check them, then add pictures or music where the round needs it. Owners and admins only (`POST /api/generate-questions`, same AI key as translations).
**Question text is optional** in the picture, music and actors rounds (and in the rebus round when there is an image). A standard question is used.
**New theme:** Wizard School · Harry Potter (Profile). Optional music file: `public/themes/music/wizard.mp3`.

## v50
The real reason an AI call fails is now written to the server log. `translate-answers failed: ...`, `translate-questions failed: ...` and `make-hints failed: ...` now say e.g. `Anthropic HTTP 404 (model xyz): model not found` instead of the unhelpful `Unexpected end of JSON input`.

## v49
When the server cannot translate answers (no AI key on the server, or the AI call fails), saving a collection now shows a warning toast telling the author to type the other spellings by hand (`Spider-Man, Человек-паук`). Before, it failed silently. Check `https://YOUR-SITE/api/status`: it must show `"ai":true`.

## v48 (final clean package)
Contains v44 to v47: rebus round, actors-in-one-image round, music timer after listening, timers in solo practice too, Uzbek `ey/ay` spelling, comma-separated alternative answers. Removed from the package: the duplicated nested project folder and the four old unused pages (`index.html`, `index (1).html`, `KinoQuiz_Cinema_Studio_v10/v11.html`). The live site is `public/index.html`; start with `npm install && npm start`.

## v47 changes
**Alternative answers use a comma.** Write extra accepted answers as `Tom Holland, Holland` (the old `Tom Holland | Holland` still works, and both can be mixed). Applies to the checker, the studio and Edit page hints, the bulk-paste hint, answer translation (saved back as `A, B`) and the server's hint safety check (`index.js`). Because a comma now splits answers, do not use a comma inside a single answer (write `Hello Dolly`, not `Hello, Dolly`). The `/` character is not a separator, so titles like `AC/DC` stay intact.

## v46 changes
**Uzbek spelling of English sounds.** The answer checker now treats the English "ay/ey" sound and a silent final "e" as the same, so `Jeyms` = `James`, `Jeyn` = `Jane`, `Jeyson` = `Jason`, `Jeyms Bond` = `James Bond`. Vowel-only differences such as `Jim` / `James` or `Tom` / `Tim` are still wrong. Logic: `kqDiph` in `kqVariantMatch`, `public/index.html`.

## v45 changes
**Timers in practice too.** Every solo attempt is now timed per question, not only the ranked first attempt: practice replays show the same countdown (question value, then round value, then default; `0` = no limit), and the music round still waits until the clip has been heard. Anti-cheat checks (no paste, page-leave count) stay ranked-only. Local friends games (2+ players) remain untimed. Logic: `kqTimerActive` and `kqRankBanner` in `public/index.html`.

## v44 changes
**Round 5 is now a rebus.** "Find the character and the object" is gone. Round 5 (key `rebus` in `CATS`) has one question, an optional rebus picture (or emojis written in the question) and ONE correct answer; alternatives are still written `A | B`. Old round-5 questions that were saved with a second answer (`answer2`) keep working and keep both boxes on their Edit page. Round 2 is unchanged (poster or scene).
**Round 4:** show several actors in ONE image (a collage works, exactly 1 image per question); the answer is the movie or show they play in together. Studio texts, placeholders, AI hint and translation prompts and the bot's knowledge were updated to match.
**Music round timer:** in a ranked attempt the timer no longer runs while the clip is playing for the first time. It starts when the clip has played once, when the player taps "I have listened, start the timer" (needed for YouTube / Spotify, where the page cannot hear the end), or after 90 seconds at the latest (`KQ_LISTEN_MAX`). Practice replays are still untimed.

## v43 changes
**Hints.** After a wrong answer the player sees a small 💡 hint under the question (from the first wrong try; free, the same for everyone, ranked or practice). The hint is a clue about the answer, a little hard but helpful: never the answer, a part of it, a letter, a letter count or any number.
- **Where it comes from:** each question has an optional *Hint* box in the studio and on the Edit page. If you leave it empty, the server (`POST /api/make-hints`, same AI key as the translations) writes one in Uzbek, Russian and English when the collection is saved; if you typed a clue it keeps your meaning and translates it. The player sees the hint in the interface language. All three translations are editable under *Hint translations* on the Edit page.
- **Safety check on the server:** a hint is thrown away (and written again once) if it contains the answer, any word of it, a digit, or phrases like "starts with" / "letters". If the AI is off or fails, the question simply has no hint (or shows your typed clue).
- **Old collections:** open *Edit* and press *Save* once to give every question a hint. Unchanged hints are not regenerated; a hint is remade only when the question, the answer or your typed clue changes. Hand-edited translations are kept.
- Not in this version: hints inside *Play with friends* (live race rooms).
- Stored per question as `h` (typed clue), `hi` (`{uz,ru,en}`), `hs` (fingerprint). `firestore.rules` needs no change.
- Already in place and unchanged: only the first attempt at each collection is ranked (v40) and the owner's *Reset rankings* button (v39), to use after a prize is given.

## v35 changes
**Round 7 removed everywhere.** Collections now have **6 rounds**: warm-up, pictures, music, actors, character + object, quotes. The video round is gone from the quiz studio, the game, the live lobby, the home page, translations (uz/ru/en), the SEO pages and the bot's knowledge. Questions that were already saved in the old round 7 are simply hidden (nothing is deleted from the database). When the new 7th round is ready, add it to `CATS` in `public/index.html` and the studio and game pick it up automatically.
The four old stand-alone pages (`index.html`, `index (1).html`, `KinoQuiz_Cinema_Studio_v10/v11.html`) were not used by the server and still contained round 7, so they were removed. The live site is `public/index.html`.

**Everything is sent by the bot (@KinoQuizofficial_bot), not by e-mail.**
- Personal alerts go to the person's linked Telegram: friend requests, friend request accepted, game/room invitations, admin access, order confirmation and payment result.
- **News:** after each news refresh the bot sends the biggest new stories (default 2 per refresh) to everyone who started the bot. `NEWS_PUSH=0` turns this off, `NEWS_PUSH_MAX` changes the number. The first refresh after a fresh install does not send anything.
- **Updates / announcements:** an owner or admin (Telegram connected, or inside the support group) sends `/announce Your text`. The bot shows a preview with a **Send** button, then delivers it to all subscribers. Per language: `/announce` followed by lines `uz: ...`, `ru: ...`, `en: ...`; each person gets their own language.
- People can switch it off with `/stop` and on again with `/subscribe`. A chat that blocks the bot is switched off automatically.
- E-mail is no longer used for any notification. The mail settings are optional and only used by `/diag mail`.

**Timers per round (v42).** Every round has its own *Seconds for each question* field, in the studio and on the Edit page (for example warm-up 15 s, music 40 s). A single question can override it with *Time for this question*. Order: question value, then round value, then the built-in default (15 / 25 / 40 / 25 / 30 / 25 s for rounds 1 to 6). Empty = default, `0` = no limit, otherwise 5 to 900 seconds. Timers run in ranked attempts (practice replays stay untimed); when time runs out the question counts as wrong.

**Edit collections, translated questions, partial names (v41).** Admins see an *Edit* button on every collection card: change, add or remove questions and answers, replace a media link (leave it empty to keep the current one), rename the collection, change the price. On save the server (`POST /api/translate-questions` and `/api/translate-answers`, same AI key as before) translates every new or changed question into Uzbek, Russian and English (stored as `qi`, shown in the player's interface language; editable under *Question translations* in the editor) and extends the accepted answers: translations, and for a person's or character's full name also the first name and surname alone (`Tom Riddle` also accepts `Tom` and `Riddle`; titles like `Iron Man` never get `Man`). Unchanged questions are skipped (fingerprint `th`), so re-saving is cheap. To translate old collections, open *Edit* and press *Save*. If the AI key is missing the collection saves as typed.

**Fair rankings (v40).** (1) Only a player's *first* attempt at each collection is ranked: the leaderboard document id is `<uid>_<collection id>` and `firestore.rules` only allows `create`, so replays are practice and cannot change it. **Redeploy the rules** (`firebase deploy --only firestore:rules`). (2) The board shows one row per player: points and time summed over the collections they have ranked in. (3) A ranked attempt has a time limit per question (45 s, 75 s with audio/video/images), no pasting into the answer box, no copy / right-click on the question, and page-leaves are counted: 3 leaves of 3+ seconds, or an average under 2 s per question, uses the attempt up with 0 points. Rules also reject impossible results (score above total, less than 2 s per question). (4) Games with friends (2+ players) are never ranked. Limits: the answers are still downloaded to the browser with each collection, so these are deterrents and not proof against a determined cheater; server-side grading is the real fix.

**Reset rankings (v39).** The owner sees a *Reset rankings* button under the Hall of fame on the Dashboard. It calls `POST /api/admin/reset-rankings` (owner only), which deletes every document in the `ranks` collection, removes `scores` from every user document, and stamps `settings/main.rankEpoch`. Every open or returning browser sees the new stamp once and clears its own cached leaderboard and best scores, so old results cannot be uploaded again. Collections, news, store and accounts are untouched.

**Accounts, dark theme, formal default (v38).** Guests can browse (news, collections, store) but must sign in or create an account to play any quiz, resume a game, add friends or use *Play with friends* / rooms / Akinator; those pages show a sign-in card and playing opens the login window. The site is dark-only (the light/system switch is gone, even on phones set to light). First-time visitors get the plain **Classic · Formal** theme (flat dark slate, blue accent, no scene, music or animation); the franchise themes stay selectable in Profile. People who already chose a theme keep it, just in dark mode.

**Translated answers (v37).** When a collection is saved in the quiz studio, the server (`POST /api/translate-answers`, uses the same AI key as the support bot: `ANTHROPIC_API_KEY`, or `OPENAI_API_KEY` + `OPENAI_MODEL`) translates every answer into English, Russian and Uzbek and adds the results as extra accepted answers, e.g. `voqelik | reality | реальность`. Spelling variants of those are then handled by the matcher. If no AI key is set or the call fails, the collection saves exactly as typed (add translations by hand with `|`). Collections saved before this update are not changed automatically.

**Answer checking (v36).** Typed answers are compared by sound, not by exact spelling: Latin and Cyrillic are treated alike (`Harry Potter` = `Гарри Поттер` = `Xarri Potter`), Uzbek `o‘ g‘ ў ғ қ ҳ` and apostrophe variants work, `q=k`, `w=v`, `y=i`, `c/k/s`, `sh/ch/zh/kh`, doubled letters, spacing and hyphens (`Spiderman` = `Spider-Man`), a leading `the`, word order for names, and number forms (`2` = `II` = `two` = `два` = `ikki`). Typos are forgiven by length (none up to 4 letters except a swapped pair, 1 up to 9, 2 up to 15, 3 beyond) but numbers must always match exactly. Extra accepted answers are still written `A | B`, and a bracket note such as `Tom Holland (Spider-Man)` may be left out. Logic: `answerMatches` in `public/index.html`.

**AI auto-reply answers without you.** The bot's AI now always answers by itself: it no longer hands customers over to the team. It knows the products, the payment steps, the 6 rounds, and the person's own orders (status of payment read from the database). It retries once if the AI service hiccups, and if the AI is down or no key is set it gives a built-in answer (password, buying, general) instead of waiting for a person. Requirements: `ANTHROPIC_API_KEY` (or `OPENAI_API_KEY` + `OPENAI_MODEL`) in Render. Receipts still need a human tap on **Confirm paid / Reject** (the bot cannot see your bank account); everything else is automatic. Optional: `SUPPORT_FORWARD_ALL=1` copies conversations into the support group so you can read them, and replying to a message there still lets you take over a chat for `HUMAN_MODE_MIN` minutes (`/ai` hands it back).

## v34 changes
**Bot speed (/forgot):** the bot no longer waits for Firestore before it replies (recovery state is kept in memory and saved in the background); the account/link/profile lookups run in parallel; the temporary-password steps run in parallel; Telegram calls have a 12 s timeout; Firestore + Auth connections are kept warm every 4 minutes (and the self-ping now runs every 4 min instead of 10). `/diag` still shows timings, and recovery log lines now include the total time.

**Rounds:**
- Round 4 (actors): exactly **1 image** per question (was 3+ media).
- Round 5: players must find the **character AND the object**. In the studio each question has two answer boxes (Character, Object). Players type both in one box, e.g. `Thor, hammer` (any order). Bulk paste for round 5: `Question => Character => Object`. Older round-5 questions with a single answer still work.
- Round 7 (video) was later removed in v35.

## Telegram-only password recovery (v33)
Password recovery no longer sends a reset code or temporary password by e-mail. The official bot is **@KinoQuizofficial_bot**.

- **Telegram already linked:** open the bot, send `/forgot`, then enter the KinoQuiz username or account e-mail. The bot sends a temporary password only if the message comes from the Telegram chat already linked to that exact account. The user must change it after signing in.
- **Telegram not linked, but recovery codes were saved:** on the Forgot Password screen, enter the account login, one unused recovery code and a new password (minimum 10 characters). A code is consumed once, the password is changed by the server, and existing refresh-token sessions are revoked.
- **No Telegram link and no recovery code:** submit an administrator-review request from Forgot Password. This does not change the password. The team must verify ownership independently using trusted records. A linked admin receives a ticket in Telegram and can use `/recoveryapprove TICKET` only after verification, or `/recoveryreject TICKET`. Approval gives the admin a temporary password to deliver through an independently verified channel. Never approve based only on a username or the request itself.

### Create recovery codes before you need them
Sign in to KinoQuiz → Profile → **One-time recovery codes**. Re-enter the current password. The server creates 10 random codes and stores only their hashes in Firestore. Save the codes somewhere secure; they are displayed once. Generating a new set invalidates every code from the previous set. Do not screenshot or share them.

### Existing accounts and deployment
Existing Telegram links are preserved. Existing accounts that have never generated recovery codes will need either their already-linked Telegram or administrator-assisted recovery. Before deploying, make sure each owner can still sign in. If the server needs to claim an owner account, set a strong `OWNER_INITIAL_PASSWORD` in Render temporarily, sign in with it, change it, link the owner's Telegram, and generate recovery codes. Remove the temporary environment variable after setup.

The server requires the existing `TELEGRAM_BOT_TOKEN` to belong to **@KinoQuizofficial_bot**. The bot must be started by the user before it can send them messages. Keep `SUPPORT_GROUP_ID` configured or make sure at least one owner/admin has linked Telegram so account-review alerts reach the team.

Security controls: one-time recovery codes are high-entropy random values; only hashes are stored; code redemption is rate-limited by IP and account; password reset requires a valid code; Telegram recovery requires a pre-existing verified chat link; administrator review never automatically resets a password.

## Bot diagnostics
`/diag` (only for owners/admins whose Telegram is connected) shows server uptime, Firestore speed, webhook state, pending Telegram updates, and recent recovery attempts. Render logs record recovery outcomes with identifiers masked. Never share a bot token, Firebase service-account JSON, or recovery codes.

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
  and the owner signs in with `OWNER_INITIAL_PASSWORD` (configured temporarily before the claim). This is what fixes "I log in with my gmail and see Guest".
- **Forgot password:** Telegram-linked users recover through **@KinoQuizofficial_bot**. Users who previously generated recovery codes can reset with a one-time code on the website. Users without either method request a human administrator review; no email is used for password recovery.
- New sign-in / recovery screens. The built-in `admin / admin123` login was removed.
- The bot also understands `/unlink`, `/help`, `/cancel` and answers in Uzbek, Russian or English.

## Optional e-mail setup (not used for password recovery)
**Optional Gmail relay:** send non-recovery admin messages through your own Gmail with Google Apps Script. Open `gmail-relay.gs` in Apps Script and replace the `SECRET` placeholder with a unique random secret (32+ characters). Deploy it as a **Web app**, execute as **Me**, and set access to **Anyone**. Authorize Gmail sending. Copy the deployed `/exec` URL (not the editor URL) into Render as `MAIL_WEBHOOK_URL`, and put the exact same secret into Render as `MAIL_WEBHOOK_SECRET`. Save the Render environment and redeploy. Logs should show `e-mail: gmail-relay`. This relay is not used for password recovery. If you edit the Apps Script later, use **Deploy → Manage deployments → Edit → New version**; otherwise Render may still call the old version. (Gmail sending limits apply.)

**Optional HTTPS e-mail API:** Render's FREE plan blocks SMTP, so an HTTPS provider such as Brevo can be used for non-recovery admin messages:
1. Create an account at https://www.brevo.com
2. *Senders, Domains & Dedicated IPs → Senders → Add a sender*: add the Gmail you want mail to come from and confirm the e-mail Brevo sends you.
3. *SMTP & API → API keys → Generate a new API key*.
4. Render → Environment: `BREVO_API_KEY` = that key, `MAIL_FROM` = the verified sender address. Save → Render redeploys.
5. In the Render logs you should see `e-mail: brevo`.

(Resend works too: `RESEND_API_KEY` + `MAIL_FROM`. Plain SMTP with `SMTP_*` only works on a paid Render plan or another host.)
Tip: mails from a free Gmail sender can land in Spam at first — tell people to check Spam. A domain of your own fixes that later.

## Deploy
1. Upload this folder's contents to the GitHub repo (index.js and package.json at the repo root, site in `public/`).
2. Render → Environment: `TELEGRAM_BOT_TOKEN` (must belong to `@KinoQuizofficial_bot`), `WEBHOOK_SECRET`, `FIREBASE_SERVICE_ACCOUNT`, `OWNER_EMAILS`, `PUBLIC_URL` (or rely on Render's `RENDER_EXTERNAL_URL`), and `SITE_ORIGIN`. E-mail variables are optional and are not used for password recovery.
3. Firebase Console → Authentication → Sign-in method: **Email/Password** must be enabled.
4. Open https://kino-quizz.onrender.com, sign in, connect the owner Telegram account in Profile, and generate one-time recovery codes. If an owner account must be claimed on first deployment, temporarily set `OWNER_INITIAL_PASSWORD` in Render and change it after signing in.
5. Owners/admins: Profile → Telegram → Connect, to receive recovery-review and new-order alerts in the bot. If using a support group, set `SUPPORT_GROUP_ID` and add the bot to that group.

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

## Bilingual quiz authoring (Uzbek + Russian)

The quiz studio now supports Uzbek and Russian text for each question and answer. In each question card, fill in the Uzbek question, Russian question, Uzbek answer, Russian answer, and at least four accepted alternative answers.

Bulk paste format (one question per line):

`Uzbek question || Русский вопрос => Uzbek answer || Ответ по-русски => alternative 1, alternative 2, alternative 3, alternative 4`

A collection must contain at least 15 questions before it can be saved. Answer checking accepts Uzbek Latin/Cyrillic and common Russian/English keyboard-layout variants, in addition to the listed alternatives.


### Rebus media uploads

Round 5 (Rebus) accepts one uploaded image, video, or audio file per question, or a media URL. Media is required when saving a Rebus question. Uploads work in both the quiz creator and the Edit Collection screen; replacing an existing file is supported. The saved media is shown in solo quizzes and live rooms.

## Latest gameplay improvements (2027-01-01)
- Added an animated stage-transition screen whenever play moves from one quiz round/category to the next.
- Added a clear Continue button on the transition screen; the next question starts only after the player presses it.
- Added tap-to-zoom for image clues, with a full-screen viewer and Escape / close-button dismissal.
- Added an expand control for uploaded video clues, opening a larger playback view.
- Updated the live app entry point at `public/index.html`.
