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

test('shows what the Live Trader sent, and says when this copy of the page is older', async t => {
  let clock = 1e12; const x = await up(t, () => clock), hash = require('crypto').createHash('sha256').update(require('fs').readFileSync(require('path').join(__dirname, '../public/index.html'))).digest('hex').slice(0, 16);
  assert.match(await (await x.get('/')).text(), /Waiting for your server/);
  const j = await (await x.push({ status: { n: 2, csrf: 'secret' }, pageHash: hash, page: '<body>EVIL</body>' })).json(); assert.deepEqual(j, { ok: true, viewing: true, commands: [] });
  const s = await (await x.get('/api/status')).json(); assert.equal(s.n, 2); assert.equal(s.csrf, '', 'the form token is never kept');
  const r = await x.get('/'), html = await r.text(); assert.match(html, /Live Trader/); assert.match(html, /viewbar/); assert.ok(!html.includes('EVIL'), 'a page can not be sent in from outside'); assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  clock += 60000; assert.deepEqual(await (await x.get('/age')).json(), { age: 60, control: false, old: false });
  await x.push({ status: { n: 3 }, pageHash: 'other' }); assert.equal((await (await x.get('/age')).json()).old, true);
});

test('a stop or target change: needs the password and the page itself, is handed over once, and expires', async t => {
  let clock = 1e12; const x = await up(t, () => clock), cmd = { msg: '{"id":"1"}', sig: 'a'.repeat(64) };
  const send = (h = {}, c = cmd) => fetch(x.base + '/command', { method: 'POST', headers: { ...AUTH(PASS), 'x-live-view': '1', ...h }, body: JSON.stringify(c) });
  await x.push({ status: { n: 1 } }); assert.equal((await send()).status, 403, 'off unless the Live Trader says it is on');
  await x.push({ status: { n: 1, control: { on: true, nonce: 'n', results: [] } } });
  assert.equal((await send({ authorization: 'Basic x' })).status, 401); assert.equal((await send({ 'x-live-view': '' })).status, 403); assert.equal((await send({ origin: 'https://evil.example' })).status, 403);
  assert.equal((await send({}, { msg: 'x', sig: 'short' })).status, 400); assert.equal((await send()).status, 202);
  const on = { status: { control: { on: true } } }; assert.deepEqual((await (await x.push(on)).json()).commands, [cmd]); assert.deepEqual((await (await x.push(on)).json()).commands, []);
  await send(); clock += 16000; assert.deepEqual((await (await x.push(on)).json()).commands, [], 'too old to act on');
  clock += 30000; assert.equal((await send()).status, 409, 'the server is away');
});

test('view only: every request that could change something is refused', async t => {
  const x = await up(t); await x.push({ status: { n: 1 } });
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
