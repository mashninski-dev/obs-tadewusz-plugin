import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TwitchClock } from '../core/twitch/clock.js';
import { Voting } from '../core/voting/voting.js';
import { clock, store } from './helpers.js';

test('гадзіннік Twitch: адхіленне — найбольшы з апошніх замераў, шум меншы за секунду не лічыцца', () => {
  const now = clock();
  const twitch = new TwitchClock({ now, keep: 3 });
  assert.equal(twitch.skew(), 0);
  twitch.observe(now() + 400);
  assert.equal(twitch.skew(), 0);
  twitch.observe(now() + 27_700); // затрымка дастаўкі памяншае замер
  twitch.observe(now() + 28_000);
  assert.equal(twitch.skew(), 28_000);
  twitch.observe(Number.NaN);
  assert.equal(twitch.skew(), 28_000);
  // Гадзіннік камп’ютара паправілі: старыя замеры выцясняюцца.
  for (let i = 0; i < 3; i++) twitch.observe(now() + 100);
  assert.equal(twitch.skew(), 0);
});

test('гадзіннік камп’ютара адстае ад Twitch на 28 с — пакупка прымаецца адразу, а не праз зверку', t => {
  const now = clock();
  const s = store(t, now);
  const voting = new Voting({ store: s, now, notify: () => {} });
  now.advance(10_000);
  const entry = voting.add('Stray');
  const event = { id: 'r1', reward: { id: 'support', cost: 500 }, user_input: entry.code, user_login: 'v', user_name: 'V',
    redeemed_at: new Date(now() + 28_000).toISOString(), status: 'UNFULFILLED' };
  assert.throws(() => voting.receive(event, { account: 'acc', role: 'support' }), /purchase_format/);
  const result = voting.receive(event, { account: 'acc', role: 'support', skewMs: 28_000 });
  assert.equal(result.decision, 'accepted_support');
  assert.equal(voting.entries()[0].score, 500);
});

test('гадзіннік камп’ютара спяшаецца — пакупка ў апошнія секунды раўнда не трапляе «паміж раўндамі»', t => {
  const now = clock();
  const s = store(t, now);
  const voting = new Voting({ store: s, now, notify: () => {} });
  const entry = voting.add('Portal');
  // Раўнд адкрыты 2 с таму па мясцовым гадзінніку; па Twitch пакупка была 20 с таму — да раўнда.
  now.advance(2000);
  const event = { id: 'r2', reward: { id: 'support', cost: 300 }, user_input: entry.code, user_login: 'v', user_name: 'V',
    redeemed_at: new Date(now() - 20_000 + 1000).toISOString(), status: 'UNFULFILLED' };
  const result = voting.receive(event, { account: 'acc', role: 'support', skewMs: -20_000 });
  assert.equal(result.decision, 'accepted_support');
});
