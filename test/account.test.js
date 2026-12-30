import test from 'node:test';
import assert from 'node:assert/strict';
import { accounts, answerIn, nameOf } from '../js/account.js';

const SITE = 'https://example.github.io/AnalyzeChess/';
const config = { url: 'https://x.supabase.co', key: 'sb_publishable_x', providers: ['google'] };
const ANN = { id: 'u1', email: 'ann@example.com', user_metadata: { full_name: 'Ann' } };

function setUp({ address = SITE, saved = null, session = null, failed = null, loads = true } = {}) {
  const seen = { loaded: 0, address, asked: null };
  let report;
  const auth = {
    onAuthStateChange: (fn) => (report = fn),
    initialize: async () => ({ error: failed }),
    getSession: async () => ({ data: { session } }),
    signInWithOAuth: async (options) => ((seen.asked = options), { error: failed }),
    signOut: async (options) => ((seen.out = options), { error: null }),
  };
  const account = accounts({
    config,
    load: async () => {
      seen.loaded++;
      if (!loads) throw new Error('offline');
      return { createClient: () => ({ auth }) };
    },
    page: {
      location: new URL(address), localStorage: { getItem: () => saved },
      history: { replaceState: (_, __, to) => (seen.address = to) },
    },
  });
  return { account, seen, report: (...args) => report(...args) };
}

test('reads what the sign-in page sent back', () => {
  assert.equal(answerIn(SITE), null);
  assert.equal(answerIn(`${SITE}#section`), null);
  assert.deepEqual(answerIn(`${SITE}?code=abc`), { error: null });
  assert.equal(answerIn(`${SITE}?error=access_denied#error=access_denied`).error, 'Sign-in was cancelled.');
  assert.match(answerIn(`${SITE}#error=server_error&error_code=500`).error, /did not work/);
});

test('a guest never loads the library', async () => {
  const { account, seen } = setUp();
  await account.begin();
  assert.equal(seen.loaded, 0);
  assert.deepEqual([account.user, account.error, account.busy], [null, null, false]);
});

test('without a project there is no sign-in', async () => {
  const account = accounts({ config: { url: '', key: '' }, load: () => assert.fail('loaded'), page: {} });
  assert.equal(account.available, false);
  await account.begin();
});

test('coming back signs in and takes the code out of the address', async () => {
  const { account, seen } = setUp({ address: `${SITE}?code=abc`, session: { user: ANN } });
  const done = account.begin();
  assert.equal(account.busy, true);
  await done;
  assert.deepEqual([account.user.id, account.error, account.busy], ['u1', null, false]);
  assert.equal(seen.address, '/AnalyzeChess/');
});

test('says so when signing in failed or was cancelled', async () => {
  const cancelled = setUp({ address: `${SITE}?error=access_denied` });
  await cancelled.account.begin();
  assert.equal(cancelled.account.error, 'Sign-in was cancelled.');
  const broken = setUp({ address: `${SITE}?code=used`, failed: new Error('used') });
  await broken.account.begin();
  assert.match(broken.account.error, /did not work/);
});

test('a returning visitor who can\'t be checked is told, not blocked', async () => {
  for (const options of [{ loads: false }, { failed: new Error('offline') }]) {
    const { account } = setUp({ saved: '{}', ...options });
    const { warn } = console;
    console.warn = () => {};
    await account.begin();
    console.warn = warn;
    assert.deepEqual([account.user, account.busy], [null, false]);
    assert.match(account.error, /still review games/);
  }
});

test('signing in returns to the folder the site is in', async () => {
  const { account, seen } = setUp({ address: `${SITE}index.html` });
  assert.equal(await account.signIn('google'), true);
  assert.deepEqual(seen.asked, { provider: 'google', options: { redirectTo: SITE } });
});

test('only a different person counts as a change', async () => {
  const { account, report } = setUp({ saved: '{}', session: { user: ANN } });
  await account.begin();
  let changes = 0;
  await new Promise((resolve) => setTimeout(resolve, 5));
  account.onChange(() => changes++);
  report('SIGNED_IN', { user: { ...ANN } });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(changes, 0);
  report('SIGNED_OUT', null);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual([changes, account.user], [1, null]);
});

test('signs out of this device only', async () => {
  const { account, seen } = setUp({ saved: '{}', session: { user: ANN } });
  await account.begin();
  await account.signOut();
  assert.deepEqual([account.user, seen.out], [null, { scope: 'local' }]);
});

test('names people by what the provider knows', () => {
  assert.equal(nameOf(ANN), 'Ann');
  assert.equal(nameOf({ email: 'a@b.c', user_metadata: { user_name: 'ann99' } }), 'ann99');
  assert.equal(nameOf({ email: 'a@b.c' }), 'a@b.c');
});
