// Signing in with Google or GitHub, through Supabase. No passwords are handled here.
//
// Guests never load any of it: the library is only fetched for someone who signs
// in, is on the way back from doing so, or did on an earlier visit.
import { SUPABASE } from './config.js';

export const PROVIDERS = { google: 'Google', github: 'GitHub' };
const SESSION = 'analyzechess-account';
const UNREACHABLE = 'Your account can\'t be reached right now. You can still review games.';

let library = null;
function loadLibrary() {
  library ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('../vendor/supabase/supabase.js', import.meta.url);
    script.onload = () => resolve(globalThis.supabase);
    script.onerror = () => {
      library = null; // So the next try starts over.
      script.remove();
      reject(new Error('The sign-in library did not load.'));
    };
    document.head.append(script);
  });
  return library;
}

/** What the sign-in page sent back in the address: null, or { error } where error may be null. */
export function answerIn(address) {
  const { searchParams, hash } = new URL(address);
  // Supabase repeats errors after the '#'.
  const all = new URLSearchParams([...searchParams, ...new URLSearchParams(hash.slice(1))]);
  if (all.has('error') || all.has('error_code')) {
    return { error: all.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : 'Sign-in did not work. Please try again.' };
  }
  return all.has('code') ? { error: null } : null;
}

/** The name to show for a Supabase user. */
export function nameOf({ user_metadata: about = {}, email }) {
  return about.full_name || about.name || about.user_name || email || 'your account';
}

export function accounts({ config = SUPABASE, load = loadLibrary, page = globalThis } = {}) {
  let client = null;
  let user = null;
  let busy = false;
  let error = null;
  const listeners = [];
  // Supabase holds a lock while it reports a change, so anything that asks it for more has to wait.
  const tell = () => setTimeout(() => listeners.forEach((fn) => fn()), 0);

  const remembered = () => {
    try {
      return page.localStorage.getItem(SESSION) !== null;
    } catch {
      return false; // Storage is blocked.
    }
  };

  async function connect() {
    if (client) return client;
    const { createClient } = await load();
    client ??= createClient(config.url, config.key, { auth: { flowType: 'pkce', storageKey: SESSION } });
    client.auth.onAuthStateChange((event, session) => {
      const next = session?.user ?? null;
      // This also fires when a tab comes back into view.
      if (next?.id === user?.id) return;
      user = next;
      if (user) error = null;
      tell();
    });
    return client;
  }

  return {
    available: Boolean(config.url && config.key),
    get user() { return user; },
    get client() { return client; },
    /** Finding out who this is. Reloading the page now would spoil it. */
    get busy() { return busy; },
    get error() { return error; },
    onChange: (fn) => listeners.push(fn),

    /** Pick up where the last visit, or the sign-in page, left off. */
    async begin() {
      if (!this.available) return;
      const answer = answerIn(page.location.href);
      if (!answer && !remembered()) return;
      busy = true;
      tell();
      try {
        const { auth } = await connect();
        const { error: failed } = await auth.initialize();
        const { data } = await auth.getSession();
        user = data.session?.user ?? null;
        if (failed) console.warn(failed);
        if (!user) error = answer ? answer.error ?? 'Sign-in did not work. Please try again.' : remembered() ? UNREACHABLE : null;
      } catch (err) {
        console.warn(err);
        error = UNREACHABLE;
      }
      // The code only works once, so it shouldn't stay in the address.
      if (answer) page.history.replaceState(null, '', page.location.pathname);
      busy = false;
      tell();
    },

    /** Leaves for the provider's page, which comes back here. */
    async signIn(provider) {
      error = null;
      try {
        const { auth } = await connect();
        const { error: failed } = await auth.signInWithOAuth({
          provider, options: { redirectTo: new URL('.', page.location.href).href },
        });
        if (failed) throw failed;
        return true;
      } catch (err) {
        console.warn(err);
        error = 'Sign-in could not start. Check your connection and try again.';
        tell();
        return false;
      }
    },

    /** On this device only. */
    async signOut() {
      const { error: failed } = await client.auth.signOut({ scope: 'local' });
      if (failed) console.warn(failed); // The device has forgotten the account either way.
      user = null;
      error = null;
      tell();
    },
  };
}
