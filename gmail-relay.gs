// Google Apps Script: lets KinoQuiz send e-mail through YOUR Gmail over HTTPS.
// 1) script.google.com -> New project -> paste this file.
// 2) Replace the placeholder SECRET below with a unique random secret (at least 32 characters).
//    Set the EXACT same value in Render -> Environment -> MAIL_WEBHOOK_SECRET. Never share or commit it.
// 3) Deploy -> New deployment -> type "Web app" -> Execute as: Me, Who has access: Anyone -> Deploy -> allow permissions.
// 4) Copy the Web app URL to Render as MAIL_WEBHOOK_URL.
const SECRET = 'REPLACE-WITH-A-UNIQUE-32-CHARACTER-OR-LONGER-SECRET';

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (!SECRET || SECRET.startsWith('REPLACE-') || d.secret !== SECRET) return out({ ok: false, error: 'bad secret or SECRET is still the placeholder' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.to || '')) return out({ ok: false, error: 'bad recipient' });
    MailApp.sendEmail({ to: d.to, subject: String(d.subject || '').slice(0, 200), body: String(d.text || ''), name: d.name || 'KinoQuiz' });
    return out({ ok: true });
  } catch (err) { return out({ ok: false, error: String(err) }); }
}
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
