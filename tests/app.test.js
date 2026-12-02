import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../core/app.js';
import { MemoryVault } from '../core/storage/vault.js';
import { tempDir } from './helpers.js';

async function start(t) {
  const dir = tempDir(), web = join(dir, 'web');
  mkdirSync(web);
  writeFileSync(join(web, 'dock.html'), '<!doctype html><title>dock</title>');
  const app = await createApp({ dataDir: join(dir, 'data'), webRoot: web, port: 0, vault: new MemoryVault(), autoStart: false, backupDirectory: join(dir, 'daily') });
  t.after(() => app.close());
  const page = await fetch(`${app.origin}/`);
  const cookie = page.headers.get('set-cookie').split(';')[0];
  return { app, cookie, origin: app.origin };
}

test('ахова API: cookie для чытання, Origin і загаловак для каманд, дакладны Host', async t => {
  const { origin, cookie } = await start(t);
  assert.equal((await fetch(`${origin}/api/state`)).status, 401);
  assert.equal((await fetch(`${origin}/api/state`, { headers: { cookie } })).status, 200);
  const command = headers => fetch(`${origin}/api/vote/add`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...headers }, body: '{"title":"Stray"}' });
  assert.equal((await command({})).status, 403);
  assert.equal((await command({ origin: 'http://evil.example', 'x-tadewusz': '1' })).status, 403);
  assert.equal((await command({ origin, 'x-tadewusz': '1' })).status, 200);
  const { request } = await import('node:http');
  const status = await new Promise(resolve => {
    request(`${origin}/api/state`, { headers: { host: 'attacker.test', cookie } }, res => { res.resume(); resolve(res.statusCode); }).end();
  });
  assert.equal(status, 403);
});

test('стан для дока і оверлея: пазіцыі з кодамі, без сакрэтаў', async t => {
  const { origin, cookie } = await start(t);
  const headers = { cookie, origin, 'x-tadewusz': '1', 'content-type': 'application/json' };
  await fetch(`${origin}/api/vote/add`, { method: 'POST', headers, body: JSON.stringify({ title: 'Doom Eternal' }) });
  const state = await (await fetch(`${origin}/api/state`, { headers: { cookie } })).json();
  assert.equal(state.vote.entries[0].code, 'DET');
  assert.equal(JSON.stringify(state).includes('access_token'), false);
  const overlay = await (await fetch(`${origin}/overlay/state`, { headers: { cookie } })).json();
  assert.deepEqual(Object.keys(overlay.vote.entries[0]).sort(), ['availability', 'code', 'id', 'score', 'title']);
});

test('завяршэнне раўнда: оверлей атрымлівае сцэнарый, бягучы радок абвяшчае пераможцу', async t => {
  const { app, origin, cookie } = await start(t);
  const headers = { cookie, origin, 'x-tadewusz': '1', 'content-type': 'application/json' };
  const post = (path, body = {}) => fetch(`${origin}${path}`, { method: 'POST', headers, body: JSON.stringify(body) }).then(r => r.json());
  const titles = ['Stray', 'Doom Eternal', 'Portal', 'Apex', 'Magicka', 'Blade of Darkness'];
  for (const title of titles) await post('/api/vote/add', { title });
  const entries = app.voting.entries();
  await post('/api/vote/edit', { id: entries.find(e => e.title === 'Stray').id, score: 5000 });
  await post('/api/vote/edit', { id: entries.find(e => e.title === 'Doom Eternal').id, score: 3000 });
  await post('/api/vote/close');
  // Без Twitch вынік фіксуецца на наступным кроку цыкла.
  for (let i = 0; i < 30 && app.voting.current().status !== 'closed'; i++) await new Promise(r => setTimeout(r, 100));
  const overlay = await (await fetch(`${origin}/overlay/state`, { headers: { cookie } })).json();
  assert.equal(overlay.vote.status, 'closed');
  assert.equal(overlay.vote.show.winner.title, 'Stray');
  assert.equal(overlay.vote.show.removed.length, 1); // 6 пазіцый → выбывае адна
  assert.equal(overlay.notification, null); // пераможцу паказвае сцэнарый, не звычайная абвестка
  const { WINNER_SHOW } = await import('../shared/winner-show.js');
  await new Promise(r => setTimeout(r, WINNER_SHOW.revealMs + 400));
  const config = app.ticker.config();
  assert.equal(config.announcements[0].text, 'Пераможца галасавання — **Stray**');
  assert.equal(app.ticker.snapshot().queue[0]?.text ?? app.ticker.snapshot().current?.text, 'Пераможца галасавання — **Stray**');
  await post('/api/vote/next');
  const reopened = await (await fetch(`${origin}/overlay/state`, { headers: { cookie } })).json();
  assert.equal(reopened.vote.show, null);
  assert.equal(reopened.vote.entries.length, 5);
});

test('адрас localhost — толькі для рамкі плэера YouTube: без API і без cookie, CSP пускае рамку ў старонкі праграмы', async t => {
  const dir = tempDir(), web = join(dir, 'web');
  mkdirSync(web);
  writeFileSync(join(web, 'dock.html'), '<!doctype html><title>dock</title>');
  writeFileSync(join(web, 'yt-frame.html'), '<!doctype html><title>frame</title>');
  const app = await createApp({ dataDir: join(dir, 'data'), webRoot: web, port: 0, vault: new MemoryVault(), autoStart: false, backupDirectory: join(dir, 'daily') });
  t.after(() => app.close());
  const port = new URL(app.origin).port;
  const { request } = await import('node:http');
  const get = path => new Promise(resolve => {
    request(`${app.origin}${path}`, { headers: { host: `localhost:${port}` } }, res => { res.resume(); resolve(res); }).end();
  });
  const frame = await get('/yt-frame.html');
  assert.equal(frame.statusCode, 200);
  assert.equal(frame.headers['set-cookie'], undefined);
  assert.match(frame.headers['content-security-policy'], new RegExp(`frame-ancestors ${app.origin} http://localhost:${port}`));
  assert.equal((await get('/')).statusCode, 403);
  assert.equal((await get('/api/state')).statusCode, 403);
  const dock = await fetch(`${app.origin}/`);
  assert.match(dock.headers.get('content-security-policy'), new RegExp(`frame-src [^;]*http://localhost:${port}`));
  assert.match(dock.headers.get('content-security-policy'), /frame-ancestors 'self'/);
});
