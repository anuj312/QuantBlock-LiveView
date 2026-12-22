'use strict';
/**
 * QuantBlock Live View: shows the Live Trader's page on Render.
 *
 *   Live Trader (your server)  -- sends the page's numbers -->  this app (Render)  <-- you, any browser + password
 *
 * This app never talks to Kite and never calls your server. It keeps only the latest numbers, in memory.
 *
 * View only, except: when the Live Trader has a CONTROL_PASSWORD, the stop and the target of an open trade can be dragged. The
 * browser signs that change with the control password; this app does not know the password, it only hands the signed change to
 * the Live Trader the next time that one sends its numbers, and the Live Trader checks it (its lib/remote.js).
 *
 *   VIEW_PASSWORD   what you type in the browser to see the page (10 characters or more; the user name can be anything)
 *   PUSH_KEY        shared with the Live Trader (VIEW_KEY in its .env), 24 characters or more
 *   public/index.html is a copy of the Live Trader's own page
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const MAX_PUSH = 1024 * 1024, MAX_JSON = 6 * 1024 * 1024, WINDOW = 10 * 60000, MAX_WRONG = 10, MAX_WRONG_ALL = 200;

const PAGE = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8'), ADD = fs.readFileSync(path.join(__dirname, 'public', 'add.html'), 'utf8');
const PAGE_HASH = crypto.createHash('sha256').update(PAGE).digest('hex').slice(0, 16);
const HTML = zlib.gzipSync(PAGE.replace(/<\/body>(?![\s\S]*<\/body>)/, () => ADD + '</body>'));
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'";
const CMD_MS = 15000, FRESH_MS = 20000, MAX_CMD_MIN = 30;

function createApp({ password, pushKey, now = Date.now }) {
  if (!password || password.length < 10) throw new Error('VIEW_PASSWORD is missing or shorter than 10 characters');
  if (!pushKey || pushKey.length < 24) throw new Error('PUSH_KEY is missing or shorter than 24 characters');
  let status = null, at = 0, control = false, old = false, lastView = 0, queue = [], sent = [];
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
    status = zlib.gzipSync(JSON.stringify({ ...d.status, csrf: '' })); at = now();
    control = !!(d.status.control && d.status.control.on); old = !!d.pageHash && d.pageHash !== PAGE_HASH;
    const commands = queue.filter(c => now() - c.at < CMD_MS).map(({ msg, sig }) => ({ msg, sig })); queue = [];      // each is handed over once
    return reply(res, 200, { ok: true, viewing: now() - lastView < 20000, commands });
  }

  /** A signed stop/target change from the browser: only its shape can be checked here, the Live Trader checks the signature. */
  async function command(req, res) {
    // a request from another web site cannot carry this header, so your saved password cannot be used from there
    if (req.headers['x-live-view'] !== '1' || (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)) { req.resume(); return reply(res, 403, { error: 'Open the page itself to do this' }); }
    let body = ''; for await (const c of req) { body += c; if (body.length > 2000) return reply(res, 413, { error: 'too big' }, undefined, { Connection: 'close' }); }
    let d; try { d = JSON.parse(body); } catch { d = null; }
    if (!d || typeof d.msg !== 'string' || d.msg.length > 600 || !/^[0-9a-f]{64}$/.test(d.sig || '')) return reply(res, 400, { error: 'not readable' });
    if (!control) return reply(res, 403, { error: 'Moving the stop or target from here is switched off' });
    if (now() - at > FRESH_MS) return reply(res, 409, { error: 'Your server is not answering right now. Nothing was changed.' });
    sent = sent.filter(t => now() - t < 60000);
    if (queue.length >= 5 || sent.length >= MAX_CMD_MIN) return reply(res, 429, { error: 'Too many changes, wait a moment' });
    sent.push(now()); queue.push({ msg: d.msg, sig: d.sig, at: now() });
    return reply(res, 202, { ok: true });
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
      if (p === '/command' && req.method === 'POST') return await command(req, res);
      if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 403, { error: 'This page is view only' });
      if (p === '/age') { lastView = now(); return reply(res, 200, { age: at ? Math.round((now() - at) / 1000) : null, control, old }); }
      if (p === '/api/status') { lastView = now(); return status ? zipped(req, res, status, 'application/json; charset=utf-8') : reply(res, 503, { error: 'no data yet' }); }
      if (p === '/') {
        lastView = now();
        if (status) { res.setHeader('Content-Security-Policy', CSP); return zipped(req, res, HTML, 'text/html; charset=utf-8'); }
        return reply(res, 200, '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="5"><meta name="color-scheme" content="light dark"><title>Live View</title><body style="font:16px/1.5 system-ui;margin:15vh auto;max-width:30em;padding:0 20px"><h1 style="font-size:22px">Waiting for your server</h1><p>The Live Trader sends its first picture within a minute. This page opens by itself when it arrives.</p><p>Your server normally sends it from 9 AM to 4 PM, India time.</p>', 'text/html; charset=utf-8');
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
