'use strict';
/**
 * QuantBlock Live View: shows the Live Trader's page on Render, to look at only.
 *
 *   Live Trader (your server)  -- sends the page and its numbers -->  this app (Render)  <-- you, any browser + password
 *
 * This app never talks to Kite or to your server, holds no Kite keys and has no way to send anything back to the Live Trader,
 * so nothing here can place, change or close a trade. It keeps only the latest picture, in memory.
 *
 *   VIEW_PASSWORD   what you type in the browser (10 characters or more; the user name can be anything)
 *   PUSH_KEY        shared with the Live Trader (VIEW_KEY in its .env), 24 characters or more
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const MAX_PUSH = 1024 * 1024, MAX_JSON = 6 * 1024 * 1024, WINDOW = 10 * 60000, MAX_WRONG = 10, MAX_WRONG_ALL = 200;

// added to the Live Trader's page: no buttons that act, no dragging, and a line that says how old the picture is
const VIEW_ONLY = `<style>
#kill,#login,#dl,#tokForm,[data-act],.lv.off,.lv button{display:none!important}.lv{pointer-events:none!important}
#viewbar{position:sticky;bottom:0;z-index:50;padding:8px 14px;text-align:center;font:500 13px/1.4 inherit;font-family:inherit;background:#101828;color:#fff}
#viewbar.old{background:#B42318}
</style><div id="viewbar" role="status">View only</div><script>
(()=>{const b=document.getElementById('viewbar');
const ago=s=>s<90?s+' seconds':s<5400?Math.round(s/60)+' minutes':Math.round(s/3600)+' hours';
async function f(){let t,o=true;try{const r=await fetch('/age',{cache:'no-store'});const j=await r.json();
if(j.age==null)t='Waiting for the first update from your server (up to a minute). At night, 11 PM to 8 AM, nothing is sent.';
else if(j.age>150)t='View only. Old picture: last update '+ago(j.age)+' ago. Your server may be off, or it is night (11 PM to 8 AM).';
else{t='View only. Updated '+ago(j.age)+' ago';o=false}}catch{t='This page cannot be reached right now'}
if(b.textContent!==t)b.textContent=t;b.classList.toggle('old',o)}
f();setInterval(f,5000)})();
</script>`;

function createApp({ password, pushKey, now = Date.now }) {
  if (!password || password.length < 10) throw new Error('VIEW_PASSWORD is missing or shorter than 10 characters');
  if (!pushKey || pushKey.length < 24) throw new Error('PUSH_KEY is missing or shorter than 24 characters');
  let status = null, at = 0, page = null, pageHash = '', lastView = 0;
  const wrong = new Map();                                     // address -> times of wrong passwords or keys
  let wrongAll = [];

  const reply = (res, code, body, type = 'application/json; charset=utf-8', more = {}) => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', ...more });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  const zipped = (req, res, buf, type) => (/\bgzip\b/.test(req.headers['accept-encoding'] || '') ? reply(res, 200, buf, type, { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }) : reply(res, 200, zlib.gunzipSync(buf), type));
  // Render puts the visitor's address first in x-forwarded-for; a visitor can fake it, so there is also a limit over everybody
  const who = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim().slice(0, 64);
  const recent = list => list.filter(t => now() - t < WINDOW);
  const blocked = req => { wrongAll = recent(wrongAll); return recent(wrong.get(who(req)) || []).length >= MAX_WRONG || wrongAll.length >= MAX_WRONG_ALL; };
  const miss = req => { const k = who(req); if (wrong.size > 5000) wrong.clear(); wrong.set(k, [...recent(wrong.get(k) || []), now()]); wrongAll.push(now()); };
  const given = req => { const m = String(req.headers.authorization || '').match(/^Basic (.+)$/); return m ? Buffer.from(m[1], 'base64').toString().split(':').slice(1).join(':') : null; };

  async function push(req, res) {
    const key = req.headers['x-push-key'];
    if (typeof key !== 'string' || !same(key, pushKey)) { req.resume(); return reply(res, 401, { error: 'wrong key' }); }
    const parts = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > MAX_PUSH) return reply(res, 413, { error: 'too big' }, undefined, { Connection: 'close' }); parts.push(c); }
    let d;
    try { d = JSON.parse(zlib.gunzipSync(Buffer.concat(parts), { maxOutputLength: MAX_JSON }).toString()); } catch { return reply(res, 400, { error: 'not readable' }); }
    if (!d || typeof d.status !== 'object' || !d.status) return reply(res, 400, { error: 'no status' });
    if (typeof d.page === 'string' && d.page.includes('</body>')) {
      const i = d.page.lastIndexOf('</body>');
      page = zlib.gzipSync(d.page.slice(0, i) + VIEW_ONLY + d.page.slice(i)); pageHash = String(d.pageHash || '');
    }
    status = zlib.gzipSync(JSON.stringify({ ...d.status, csrf: '' })); at = now();
    return reply(res, 200, { ok: true, needPage: !page || pageHash !== String(d.pageHash || ''), viewing: now() - lastView < 20000 });
  }

  return http.createServer(async (req, res) => {
    try {
      const p = new URL(req.url, 'http://x').pathname;
      if (p === '/healthz') return reply(res, 200, 'ok', 'text/plain');
      if (p === '/push' && req.method === 'POST') return await push(req, res);
      const pass = given(req);
      if (pass == null || blocked(req) || !same(pass, password)) {
        if (blocked(req)) return reply(res, 429, 'Too many wrong passwords. Try again in 10 minutes.', 'text/plain; charset=utf-8');
        if (pass != null) miss(req);
        return reply(res, 401, 'Password required', 'text/plain', { 'WWW-Authenticate': 'Basic realm="QuantBlock Live View", charset="UTF-8"' });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 403, { error: 'This page is view only' });
      if (p === '/age') { lastView = now(); return reply(res, 200, { age: at ? Math.round((now() - at) / 1000) : null }); }
      if (p === '/api/status') { lastView = now(); return status ? zipped(req, res, status, 'application/json; charset=utf-8') : reply(res, 503, { error: 'no data yet' }); }
      if (p === '/') {
        lastView = now();
        if (page) return zipped(req, res, page, 'text/html; charset=utf-8');
        return reply(res, 200, '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="5"><title>Live View</title><body style="font:16px/1.5 system-ui;margin:15vh auto;max-width:30em;padding:0 20px"><h1 style="font-size:22px">Waiting for your server</h1><p>The Live Trader sends its first picture within a minute. This page opens by itself when it arrives.</p><p>Nothing is sent at night, from 11 PM to 8 AM.</p>', 'text/html; charset=utf-8');
      }
      const font = p.match(/^\/fonts\/([a-z0-9-]+\.woff2)$/), file = font && path.join(__dirname, 'public', 'fonts', font[1]);
      if (file && fs.existsSync(file)) return reply(res, 200, fs.readFileSync(file), 'font/woff2', { 'Cache-Control': 'private, max-age=31536000, immutable' });
      return reply(res, 404, { error: 'not found' });
    } catch { if (!res.headersSent) reply(res, 500, { error: 'error' }); else res.end(); }
  });
}

if (require.main === module) {
  let app;
  try { app = createApp({ password: process.env.VIEW_PASSWORD, pushKey: process.env.PUSH_KEY }); } catch (e) { console.error(`${e.message}. Set it in Render under Environment.`); process.exit(1); }
  const port = Number(process.env.PORT) || 10000;
  app.listen(port, '0.0.0.0', () => console.log(`Live View on port ${port}`));
}
module.exports = { createApp };
