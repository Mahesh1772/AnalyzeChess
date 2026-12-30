// Talks to Stockfish (UCI protocol) and shares work between several copies of it.

/** Read one "info ..." line. Returns null for lines without a usable score. */
export function parseInfo(line) {
  if (!line.startsWith('info ') || !line.includes(' pv ')) return null;
  if (line.includes(' lowerbound') || line.includes(' upperbound')) return null;
  const score = / score (cp|mate) (-?\d+)/.exec(line);
  if (!score) return null;
  return {
    depth: Number(/ depth (\d+)/.exec(line)?.[1] ?? 0),
    multipv: Number(/ multipv (\d+)/.exec(line)?.[1] ?? 1),
    kind: score[1],
    value: Number(score[2]),
    pv: line.slice(line.indexOf(' pv ') + 4).trim().split(/\s+/),
  };
}

/** UCI scores are from the side to move. Convert to White's side. */
export function toWhite(info, turn) {
  const value = turn === 'w' ? info.value : -info.value;
  return info.kind === 'mate' ? { mate: value } : { cp: value || 0 };
}

export class Engine {
  /** @param transport { send(cmd), onLine(fn), onError(fn), close() } */
  constructor(transport) {
    this.transport = transport;
    this.waiter = null;
    this.failure = null;
    transport.onLine((line) => this.waiter?.line(line));
    transport.onError((err) => this.fail(err));
  }

  fail(err) {
    this.failure ??= err;
    this.waiter?.reject(this.failure);
    this.waiter = null;
  }

  /** Send commands, collect lines until `isDone(line)`. */
  ask(commands, isDone, onLine) {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiter = {
        reject,
        line: (line) => {
          onLine?.(line);
          if (isDone(line)) {
            this.waiter = null;
            resolve(line);
          }
        },
      };
      for (const command of commands) this.transport.send(command);
    });
  }

  async start({ hash = 32, lines = 2, threads = 1, timeout = 60_000 } = {}) {
    // A worker that fails to load its wasm can stay silent, so don't wait forever.
    const timer = setTimeout(
      () => this.fail(new Error('The chess engine did not start. Reload the page and try again.')),
      timeout,
    );
    try {
      await this.ask(['uci'], (l) => l === 'uciok');
      await this.ask(
        [...(threads > 1 ? [`setoption name Threads value ${threads}`] : []), `setoption name Hash value ${hash}`, `setoption name MultiPV value ${lines}`, 'isready'],
        (l) => l === 'readyok',
      );
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Search one position. Moves are sent from the start of the game so the
   * engine knows about repetitions. Memory is cleared first, so the same game
   * gets the same answer every time. (With several threads, nearly the same.)
   * `keep` holds on to it, so a longer look at the same position picks up from the last.
   */
  async evaluate({ startFen, moves, turn, nodes, keep = false }) {
    const best = new Map();
    const position = `position fen ${startFen}${moves.length ? ` moves ${moves.join(' ')}` : ''}`;
    const done = await this.ask(
      [...(keep ? [] : ['ucinewgame']), position, `go nodes ${nodes}`],
      (l) => l.startsWith('bestmove'),
      (l) => {
        const info = parseInfo(l);
        if (info) best.set(info.multipv, info);
      },
    );
    const lines = [...best.values()]
      .sort((a, b) => a.multipv - b.multipv)
      .map((info) => ({ score: toWhite(info, turn), depth: info.depth, pv: info.pv }));
    if (!lines.length) throw new Error('The engine returned no evaluation.');
    return { lines, best: done.split(' ')[1] };
  }

  close() {
    this.fail(new DOMException('Stopped', 'AbortError'));
    this.transport.close();
  }
}

/** Run Stockfish in a Web Worker. The wasm address is passed after the '#'. */
export function workerTransport(scriptUrl, wasmUrl) {
  const worker = new Worker(`${scriptUrl}#${encodeURIComponent(wasmUrl)}`);
  return {
    send: (command) => worker.postMessage(command),
    onLine: (fn) => {
      worker.onmessage = (event) => {
        if (typeof event.data === 'string') event.data.split('\n').forEach((l) => fn(l.trim()));
      };
    },
    onError: (fn) => {
      worker.onerror = (event) => {
        event.preventDefault?.();
        fn(new Error(event.message || 'The chess engine stopped working.'));
      };
    },
    close: () => worker.terminate(),
  };
}
