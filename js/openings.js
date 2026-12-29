// Opening names, from the Lichess openings list (CC0). Built by tools/build-openings.mjs.

/** The part of a FEN that identifies a position. */
export const positionKey = (fen) => fen.split(' ').slice(0, 4).join(' ');

export function openingBook(data) {
  const names = new Map(Object.entries(data.named));
  const known = new Set(data.path);
  return {
    has: (fen) => {
      const key = positionKey(fen);
      return names.has(key) || known.has(key);
    },
    /** The last named opening the game passed through. */
    nameFor(game) {
      let found = null;
      if (!game.isStandardStart) return null;
      for (const ply of game.plies) {
        const hit = names.get(positionKey(ply.fenAfter));
        if (hit) found = { eco: hit.slice(0, 3), name: hit.slice(4) };
      }
      return found;
    },
  };
}

export async function loadOpenings(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Openings list: HTTP ${response.status}`);
  return openingBook(await response.json());
}
