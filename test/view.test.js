'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const { createApp } = require('../server');

const PASS = 'correct horse 1', KEY = 'k'.repeat(32), AUTH = p => ({ authorization: 'Basic ' + Buffer.from('me:' + p).toString('base64') });
async function up(t, now) {
  const app = createApp({ password: PASS, pushKey: KEY, now });
  await new Promise(r => app.listen(0, '127.0.0.1', r)); t.after(() => { app.closeAllConnections(); app.close(); });
  const base = `http://127.0.0.1:${app.address().port}`;
  const push = (d, key = KEY) => fetch(base + '/push', { method: 'POST', headers: { 'x-push-key': key }, body: zlib.gzipSync(JSON.stringify(d)) });
  return { base, push, get: (p, h = AUTH(PASS), o = {}) => fetch(base + p, { headers: h, ...o }) };
}

test('needs a real password and key to start', () => {
  assert.throws(() => createApp({ password: 'short', pushKey: KEY })); assert.throws(() => createApp({ password: PASS, pushKey: 'short' })); assert.throws(() => createApp({}));
});

test('nothing without the password; nothing pushed without the key', async t => {
  const x = await up(t);
  for (const p of ['/', '/api/status', '/age', '/fonts/schibsted-grotesk-latin-wght-normal.woff2']) assert.equal((await x.get(p, {})).status, 401, p);
  assert.equal((await x.get('/', AUTH('nope'))).status, 401);
  assert.equal((await x.push({ status: { a: 1 } }, 'x'.repeat(32))).status, 401); assert.equal((await x.get('/api/status')).status, 503, 'the refused push changed nothing');
});

test('shows what the Live Trader sent, asks for the page when it has none or an old one', async t => {
  let clock = 1e12; const x = await up(t, () => clock);
  let j = await (await x.push({ status: { n: 1, csrf: 'secret' }, pageHash: 'h1' })).json();
  assert.deepEqual([j.needPage, j.viewing], [true, false]);
  j = await (await x.push({ status: { n: 2, csrf: 'secret' }, pageHash: 'h1', page: '<html><body>PAGE</body></html>' })).json(); assert.equal(j.needPage, false);
  assert.equal((await (await x.push({ status: { n: 2, csrf: 'secret' }, pageHash: 'h2' })).json()).needPage, true, 'the page changed on the server');
  const s = await (await x.get('/api/status')).json(); assert.equal(s.n, 2); assert.equal(s.csrf, '', 'the form token is never kept');
  const html = await (await x.get('/')).text(); assert.match(html, /PAGE/); assert.match(html, /viewbar/); assert.ok(html.indexOf('viewbar') < html.indexOf('</body>'));
  assert.equal((await (await x.push({ status: { n: 3 }, pageHash: 'h1' })).json()).viewing, true);
  clock += 60000; assert.equal((await (await x.get('/age')).json()).age, 60);
});

test('view only: every request that could change something is refused', async t => {
  const x = await up(t); await x.push({ status: { n: 1 }, page: '<body></body>', pageHash: 'h' });
  for (const p of ['/api/kill', '/api/confirm/drive', '/api/levels/gapfade2/1', '/api/token', '/api/resume']) for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await x.get(p, AUTH(PASS), { method })).status, 403, method + p);
  for (const p of ['/kite/login', '/kite/callback', '/server.js', '/fonts/../server.js', '/.env']) assert.equal((await x.get(p)).status, 404, p);
});

test('ten wrong passwords: locked for ten minutes; broken or huge pushes are refused', async t => {
  let clock = 1e12; const x = await up(t, () => clock);
  for (let i = 0; i < 10; i++) assert.equal((await x.get('/', AUTH('guess' + i))).status, 401);
  assert.equal((await x.get('/')).status, 429); clock += 11 * 60000; assert.equal((await x.get('/')).status, 200);
  const raw = b => fetch(x.base + '/push', { method: 'POST', headers: { 'x-push-key': KEY }, body: b });
  assert.equal((await raw('not gzip')).status, 400); assert.equal((await raw(zlib.gzipSync('{"status":'))).status, 400); assert.equal((await raw(zlib.gzipSync(Buffer.alloc(8 * 1024 * 1024)))).status, 400, 'a zip bomb');
});
