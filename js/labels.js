// How each move label is named and drawn. The colours are in css/app.css under [data-label].

const bang = (x) => `<path d="M${x} 5v8.2M${x} 18.6v.01"/>`;
const query = (x) => `<path d="M${x - 3.3} 8.4a3.4 3.4 0 1 1 5.2 2.9c-1.3.8-1.9 1.5-1.9 2.9M${x} 18.6v.01"/>`;

// The keys are also in saved reviews, so they stay as they are when a name changes.
// Drawn on a 24 by 24 grid, in one stroke weight.
const INFO = {
  brilliant: ['Masterpiece', 'is a masterpiece', bang(8) + bang(16)],
  great: ['Clutch', 'is a clutch move', bang(12)],
  best: ['Best', 'is the best move',
    '<path class="solid" d="M12 4.6l2.3 4.8 5.2.7-3.8 3.6.9 5.2L12 16.4l-4.6 2.5.9-5.2-3.8-3.6 5.2-.7z"/>'],
  excellent: ['Excellent', 'is an excellent move', '<path d="M3.4 12.6l3.4 3.8L13.2 8M13 16.4L19.8 8"/>'],
  good: ['Good', 'is a good move', '<path d="M6 12.8l4 4.2L18 7.4"/>'],
  book: ['Book', 'is a book move',
    '<path d="M12 8c-2-1.4-4.4-1.8-7-1.5v10c2.6-.3 5 .1 7 1.5 2-1.4 4.4-1.8 7-1.5v-10C16.4 6.2 14 6.6 12 8zv10"/>'],
  forced: ['Forced', 'is forced', '<path d="M7 7h10v10H7z"/>'],
  inaccuracy: ['Inaccuracy', 'is an inaccuracy', query(7.6) + bang(16.6)],
  // The piece hops over its target.
  miss: ['Missed chance', 'is a missed chance',
    '<path d="M4 13.5C5.5 5.5 15 4.5 18.8 11.5M19.6 6v6h-6"/><circle class="solid" cx="11.5" cy="17" r="2"/>'],
  mistake: ['Mistake', 'is a mistake', query(12)],
  blunder: ['Blunder', 'is a blunder', query(6.7) + query(16.9)],
};

const known = (label) => Object.hasOwn(INFO, label ?? '');

export const title = (label) =>
  known(label) ? INFO[label][0] : String(label).replace(/^./, (c) => c.toUpperCase());
export const phrase = (label) => (known(label) ? INFO[label][1] : `is labelled ${label}`);

/** Constant markup only: nothing from the PGN ever reaches this. */
export const tileMarkup = (label) =>
  `<g class="tile" data-label="${known(label) ? label : 'other'}"><rect width="24" height="24" rx="4"/>${
    known(label) ? INFO[label][2] : '<path d="M7 12h10"/>'}</g>`;

export function tile(label) {
  const box = document.createElement('span');
  box.className = 'tile-box';
  box.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${tileMarkup(label)}</svg>`;
  return box;
}
