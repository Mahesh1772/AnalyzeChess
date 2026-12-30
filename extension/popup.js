// The toolbar button. The script on the chess.com page does the work, and this shows the answer.

async function review() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    return await chrome.tabs.sendMessage(tab.id, { type: 'toolbar' });
  } catch {
    // Nobody is listening: another site, or a page that was open before the extension was installed.
    return { error: 'This only works on chess.com. If this is a chess.com page, reload it once and click again.' };
  }
}

const { ok, error } = (await review()) ?? { error: 'Something went wrong. Please try again.' };
if (ok) window.close();
else document.getElementById('message').textContent = error;
