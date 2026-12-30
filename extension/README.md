# AnalyzeChess for chess.com (Chrome extension)

When your game on chess.com ends, a small card offers to review it. One click opens your AnalyzeChess page with the
game already loaded.

## Install

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick this `extension` folder.
4. Reload any chess.com tab that was already open.

Start the site (`py serve.py`) before you click **Review this game**. If it isn't running, the card says so.

The toolbar button (under the puzzle piece, pin it if you like) does the same for the finished game on the page you are
looking at, such as an older one. Its **Settings** link has two choices: the address of your AnalyzeChess page, and
whether to open the review straight away without asking (off by default).

## Fair play

While a game is being played, the extension only looks for signs that it has ended. It reads no moves, asks chess.com
nothing and shows nothing. A game counts as over when two of these agree:

- the result under the move list
- chess.com's end-of-game box, or the buttons that replace the game controls
- chess.com's own data for that game says it is finished

A Resign button that can still be clicked, or chess.com saying the game goes on, overrules them. Any doubt means no card.

## Where the game comes from

1. **chess.com's own data for the game** (`/callback/live/game/{number}`, the same that its game page uses). It has the
   moves, names, ratings, date and time control. It appears a few seconds after a live game ends.
2. **The move list on the page**, for computer games, or if chess.com hasn't published the game after half a minute.
   This has no time control, and uses today's date.

Either way the game is replayed move by move, and anything that isn't a legal game is turned down.

The public API (`api.chess.com`) isn't used: chess.com says it refreshes only every 12 to 24 hours, which is too late
for a game that just ended.

None of this is documented by chess.com, so it can change. Everything that depends on it is in `page.js`.

## Permissions

| Permission | Why |
| --- | --- |
| Pages on `www.chess.com` | To notice the end of a game, read it, and show the card |
| `storage` | Your two settings, and which games the card was already shown for, so it doesn't come back |

Nothing else. Checking that your AnalyzeChess page answers needs no permission. There is no tracking. The game goes to
your AnalyzeChess page in the part of the address after `#`, which browsers don't send to servers. It does stay in
your browser's history like any other address.

## Files

- `page.js`: what chess.com's pages look like, and when a game counts as over
- `content.js`: watches for the end of a game
- `card.js`: the card
- `background.js`, `pgn.js`, `site.js`: build the PGN and open the review
- `popup.*`, `options.*`, `ui.css`: the toolbar button and the settings
- `vendor/chess.js`: a copy of the site's [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause), because an
  extension can't load files from outside its folder

The tests are in `test/extension.test.js`.
