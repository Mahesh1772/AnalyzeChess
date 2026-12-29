# AnalyzeChess

Paste a chess game (PGN) and get a full review: every inaccuracy, mistake and blunder, the better move, and the reason.
Stockfish 19 runs in the browser, so there is no server, no account, and games are not uploaded.

## Run it

You need Python 3, and nothing to install:

```
py serve.py
```

Then open http://localhost:8000. Opening `index.html` directly from the folder does not work, because browsers block the engine there.

To put it online, upload the folder to any static host, such as GitHub Pages. There is no build step.

## How a review works

1. `js/pgn.js` reads the PGN and lists every position.
2. `js/review.js` searches each position, with several copies of Stockfish sharing the work.
3. Wherever the score moved, the positions on both sides of the move are searched again with four times the effort.
   This catches errors the first pass was too shallow to see.
4. `js/score.js` turns scores into winning chances. The drop decides the label, and the drops combine into accuracy.
5. `js/explain.js` writes the reasons, using only what the engine's lines show (mates, material won or lost).

| Drop in winning chances | Label |
| --- | --- |
| under 2 points | Excellent (Best if it is the engine's first choice) |
| 2 to 5 | Good |
| 5 to 10 | Inaccuracy |
| 10 to 15 | Mistake |
| 15 or more | Blunder |

Allowing or missing a forced mate has its own rules. The cutoffs, mate rules and accuracy formula follow Lichess.
Chess.com does not publish its formula, so its accuracy numbers will differ.

The three settings are in `PRESETS` in `js/review.js`. The numbers are engine nodes per position:

| Setting | Engine | First pass | Second look |
| --- | --- | --- | --- |
| Quick | compact | 250,000 | 1 million |
| Thorough | compact | 1 million | 4 million |
| Maximum | full strength | 1.5 million | 6 million |

The compact engine is in this repo. The full-strength one is 95 MB, so it is downloaded from unpkg the first time it is
used, checked against a known fingerprint, and kept by the browser.

## Tests

```
node --test
```

This needs Node.js, but has nothing to install. `test/review.test.js` runs the real engine and takes about 20 seconds.

## Not included yet

- Trying your own moves on the board
- "Brilliant" and "Great" labels
- Importing games by username
- Chess960 and other variants

## Credits and license

GPL-3.0 (see `LICENSE`), as required by the engine and board it includes:

- [Stockfish](https://stockfishchess.org), through [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.2, GPL-3.0
- [Chessground](https://github.com/lichess-org/chessground) 10.5.0, the board and pieces, GPL-3.0
- [chess.js](https://github.com/jhlywa/chess.js) 1.4.0, BSD-2-Clause
- [Lichess openings list](https://github.com/lichess-org/chess-openings), CC0
