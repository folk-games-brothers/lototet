const ROWS = 9;
const COLS = 9;
const PER_ROW = 5;

function shuffle(items, random = Math.random) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function createSeededRandom(seed) {
  let state = Number(seed) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function buildGrid(drawn = [], random = Math.random) {
  const used = new Set(drawn);
  const grid = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  const offsets = shuffle([...Array(COLS).keys()], random);

  for (let column = 0; column < COLS; column++) {
    const min = column === 0 ? 1 : column * 10;
    const max = column === COLS - 1 ? 90 : column * 10 + 9;
    const pool = Array.from({ length: max - min + 1 }, (_, index) => min + index);
    shuffle(pool, random);
    const numbers = pool.slice(0, PER_ROW).sort((a, b) => a - b);
    const rowSlots = Array.from({ length: PER_ROW }, (_, index) => (offsets[column] + index) % ROWS)
      .sort((a, b) => a - b);
    numbers.forEach((value, index) => {
      grid[rowSlots[index]][column] = { value, matched: used.has(value) };
    });
  }

  return grid.map((cells) => {
    const complete = cells.filter(Boolean).every((cell) => cell.matched);
    return { cells, complete, awarded: complete, waitingNotified: false, kinhPosition: null };
  });
}

function gridSignature(rows) {
  return rows.map((row) => row.cells.map((cell) => (cell ? cell.value : '_')).join(',')).join('|');
}

function rowNumbers(row) {
  return row.cells.filter(Boolean);
}

module.exports = {
  ROWS, COLS, PER_ROW, shuffle, buildGrid, gridSignature, rowNumbers, createSeededRandom,
};
