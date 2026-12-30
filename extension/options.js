import { cleanSite, DEFAULTS } from './site.js';

const at = (id) => document.getElementById(id);

const saved = await chrome.storage.local.get(DEFAULTS);
at('site').value = saved.site;
at('auto').checked = saved.autoOpen;

at('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const site = cleanSite(at('site').value || DEFAULTS.site);
  if (!site) {
    at('message').textContent = 'That is not a web address. It should look like http://localhost:8000.';
    at('site').focus();
    return;
  }
  await chrome.storage.local.set({ site, autoOpen: at('auto').checked });
  at('site').value = site;
  at('message').textContent = 'Saved.';
});
