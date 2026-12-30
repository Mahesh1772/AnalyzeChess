# AnalyzeChess

Paste a chess game (PGN) and get a full review: every inaccuracy, mistake and blunder, the better move, and the reason.
Stockfish 19 runs in the browser. Guests need no account, and their games are not uploaded.
Signing in with Google or GitHub is optional. It keeps your games and reviews in "My games", and from 20 games on, it
teaches you from the mistakes you repeat.

AnalyzeChess is an independent project. It is not affiliated with or endorsed by Chess.com or Lichess.

## Run it

You need Python 3, and nothing to install:

```
py serve.py
```

Then open http://localhost:8000. Opening `index.html` directly from the folder does not work, because browsers block the engine there.

To put it online, upload the folder to any static host, such as GitHub Pages. There is no build step.

## While reviewing

- **Try your own moves**: move any piece, at any point in the game or in an engine line. The bar, the label and the
  explanation follow your move, next to what happened in the game. Escape goes back.
- **Next mistake** (or `m`) plays the moves of both sides up to the next mistake and stops there. Press it again to be
  there at once.
- **Look deeper** reviews a finished game again with a deeper setting: Thorough or Maximum after Quick, Maximum after
  Thorough. The review you have stays on the screen, and each score is replaced once the engine has something better.
  Cancel brings the earlier review back.
- **The bar beside the board** shows who is better. The orange mark is where it stood one move earlier.
- **Pieces**: Merida, Celtic or Fantasy, from the pawn button.
- **Sounds** for moves, captures, castling, checks and promotions. The speaker button turns them off.
- **Voice** reads each explanation aloud. It is off until you choose one from the speech button: the device's own
  voice, or a more natural one that is downloaded once (21 MB). Both run on your device.

## Accounts and My games

Signing in saves every game you analyze, and its review when it is done. A saved review opens again on any device without
running the engine. Pasting the same game again updates it, and a quick review never replaces a deeper one. In the list,
the games you won are shaded green and the ones you lost red.

### Getting games in

- **From Chess.com**: type a username in My games to get the last 20 or 50 games. This uses Chess.com's
  [public API](https://support.chess.com/en/articles/9650547), which needs no key and is asked for one thing at a time.
  Browsers that say they are automated ("HeadlessChrome") are refused.
- **Only the latest one**: New game has a button that looks up your last game, says when it ended, and asks if it is the
  right one before reviewing it. New games are usually listed within a minute. Chess.com only promises 12 hours.
- **From anywhere else**: paste a PGN with several games, or open a file, and press Review all. It takes up to 100 at a time.

They are reviewed one after the other at the Quick setting, about half a minute each on a laptop. Each review is saved
as it is done, so the rest can wait for another day.

My games keeps 100 games. When there are more, the oldest are deleted, reviews included. Your own games go by when you played
them, and any others by when you saved them. A game you just reviewed always stays. To delete several yourself, press
Select above the list.

### Learning from your games

From 20 reviewed games on, My games shows the habit that costs you the most, and opens a lesson on it: up to three of
your mistakes explained, then up to six positions from your other games to solve. Some of those are calm on purpose,
because in a real game nobody says when there is something to find. Any good move counts. What you miss comes back after
1, 3, 7 and 21 days.

Each position starts with a quick run through the game that led to it. The buttons and arrow keys step back and forth
through that game, but not past a position you haven't answered yet. Try again asks the same position once more, also after
a good answer. Only the first try counts. With a voice switched on, lessons are read aloud too.

- `js/lessons.js` files each mistake under a habit: loose pieces, walking into tactics, missed material, mates allowed
  or missed, the opening, the endgame. What fits none of them is counted, but not taught.
- A habit has to show up in 4 different games, and in at least one game out of ten.
- There is no comparison with other players yet, so it says what costs you the most, not what is unusual for your rating.
- Lesson progress and the names you go by are kept in the browser, so they don't follow you to another device.

There is still no server of our own: the page talks to [Supabase](https://supabase.com), which handles the sign-in and
the database. `js/account.js` signs people in and `js/history.js` keeps the games. Guests never load either's library.

To use your own Supabase project:

1. Run `supabase/schema.sql` in the SQL editor. It makes the table and the rules that keep everyone to their own games.
2. Under Authentication, URL Configuration, set the Site URL to where the site is hosted, and add
   `http://localhost:8000/` to the redirect URLs.
3. Under Authentication, Sign In / Providers, switch on Google, GitHub or both. Each needs a client ID and secret from
   an OAuth app of yours, whose callback URL is `https://<project>.supabase.co/auth/v1/callback`.
4. Put the project's URL, its publishable key and the providers you switched on in `js/config.js`. Leave the URL empty
   for a site without sign-in.

On Supabase's free plan, a project pauses after about a week with little use. Reviews keep working, but signing in and
My games don't until it is resumed from the dashboard.

## How a review works

1. `js/pgn.js` reads the PGN and lists every position.
2. `js/review.js` goes over the game three times, with several copies of Stockfish sharing the work:
   a **draft** in a few seconds, a full **scan** that starts with the most eventful moments, and a **recheck** with
   four times the effort wherever the score moved.
3. `js/score.js` turns engine scores into winning chances. The chances a move gave away decide its label and the accuracy.
4. `js/tactics.js` checks whether a piece was really sacrificed, and whether a move was an obvious one.
5. `js/ideas.js` finds the point of a move in one line, and `js/explain.js` adds the reasons. Stockfish gives scores and
   lines but no words, so these come from the board and the engine's lines. Nothing is said that can't be checked there.
6. `js/explore.js` runs one more small engine for the moves you try yourself.

### Labels

The cutoffs are the ones [chess.com publishes](https://support.chess.com/en/articles/8572705):

| Winning chances lost | Label |
| --- | --- |
| none (the engine's first choice) | Best |
| under 2 points | Excellent |
| 2 to 5 | Good |
| 5 to 10 | Inaccuracy |
| 10 to 20 | Mistake |
| 20 or more | Blunder |

- **Masterpiece**: a sound piece sacrifice, when the player is not in a bad position and was not winning anyway.
- **Clutch**: the one move that keeps or changes the result, unless it was obvious (a recapture, a free piece, leaving check).
- **Missed chance**: the opponent slipped, or there was a forced mate, and the player let the chance go without ending up worse.

The names and exact rules of these three are our own. Chess.com has labels like them, but describes those only in words.
Its "Tricky" label is not included.

### Winning chances depend on rating

Chess.com says its winning chances depend on the player's rating, but does not publish the numbers. The curves in
`js/score.js` were fitted to the results of 71,960 analysed Lichess games from September 2025. For example, a lead of
three pawns scored about 59% for players under 900 and 73% for players over 2300. Without ratings in the PGN, a 1500
Lichess rating is assumed (about 1100 on chess.com). Ratings can also be typed in on the setup page. The conversion between chess.com and Lichess ratings is a rough estimate.

### Accuracy

Fitted to the accuracy chess.com reports for public games. Over 88 such games it lands about 5 points away on average,
so treat it as close, not identical.

### Settings

They are in `PRESETS` in `js/review.js`. The numbers are engine nodes per position:

| Setting | Engine | Draft | Scan | Recheck |
| --- | --- | --- | --- | --- |
| Quick | compact | 50,000 | 250,000 | 1 million |
| Thorough | compact | 80,000 | 1 million | 4 million |
| Maximum | full strength | 80,000 | 1.5 million | 6 million |

The compact engine is in this repo. The full-strength one is 95 MB, so it is downloaded from unpkg the first time it is
used, checked against a known fingerprint, and kept by the browser.

Maximum runs one full-strength engine on several processor threads. Browsers only allow that on pages sent with two
extra headers, which hosts like GitHub Pages can't send, so `sw.js` adds them. The first visit reloads the page once for
this. Where it isn't possible, Maximum falls back to two single-threaded engines, at about half the speed. With several
threads, repeated reviews of the same game can differ very slightly.

### The natural voice

[Kitten TTS 2 Nano](https://huggingface.co/KittenML/kitten-tts-2-nano), run by `js/voice-worker.js` away from the page.
The model comes from Hugging Face and its runtime from jsDelivr, both checked against known fingerprints and kept by the
browser. It makes speech four to five times faster than it is spoken on a laptop processor (i7-1255U). Kokoro only just
keeps up with speech there, and the smallest Qwen3-TTS is a download of about 2 GB, so neither is used. The device's
voice fills in while it loads, or if it can't be downloaded. Voices that send the text to a server are never used.

## Tests

```
node --test
```

This needs Node.js, but has nothing to install. `test/review.test.js` runs the real engine and takes about half a minute.

## Not included yet

- The "Tricky" label
- Importing games from Lichess by username
- Playing a position out against the engine
- Chess960 and other variants

## Credits and license

The code written for AnalyzeChess is under the MIT license (see `LICENSE`): everything outside `vendor/`, `data/` and
`fonts/`. You can reuse it in projects of any kind.

Some of the parts it is built on are under GPL-3.0 (see `LICENSE-GPL-3.0`), above all the board and the engine. So the site
**as a whole**, with those parts in it, can only be passed on under GPL-3.0, source code included. For an app that
is MIT throughout, they would have to be replaced.

It includes:

- [Stockfish](https://stockfishchess.org), through [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.2, GPL-3.0
- [Chessground](https://github.com/lichess-org/chessground) 10.5.0, the board, GPL-3.0
- Pieces: Merida by Armando Hernandez Marroquin, GPL-2.0 or later, and Celtic and Fantasy by
  [Maurizio Monge](https://github.com/maurimo/chess-art), MIT
- [chess.js](https://github.com/jhlywa/chess.js) 1.4.0, BSD-2-Clause
- [Kitten TTS 2 Nano](https://github.com/KittenML/KittenTTS), the natural voice, Apache-2.0
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.31.1, which runs it, MIT
- [phonemizer.js](https://github.com/xenova/phonemizer.js), with eSpeak NG inside, Apache-2.0 and GPL-3.0
- [supabase-js](https://github.com/supabase/supabase-js) 2.121.0, for signing in and saved games, MIT
- [Lichess openings list](https://github.com/lichess-org/chess-openings), CC0
- [Archivo](https://github.com/Omnibus-Type/Archivo), the typeface, SIL Open Font License 1.1

The Google and GitHub logos on the sign-in buttons are trademarks of their owners.
