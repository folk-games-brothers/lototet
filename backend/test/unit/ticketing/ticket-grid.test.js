const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  ROWS, COLS, PER_ROW, buildGrid, gridSignature, createSeededRandom,
} = require('../../../src/domain/ticketing/ticket-grid');

test('ticket grid contains 5 numbers per row in valid decade columns', () => {
  const rows = buildGrid([], () => 0);
  assert.equal(rows.length, ROWS);
  assert.equal(new Set([gridSignature(rows)]).size, 1);
  for (const row of rows) {
    assert.equal(row.cells.length, COLS);
    assert.equal(row.cells.filter(Boolean).length, PER_ROW);
  }
  for (let column = 0; column < COLS; column++) {
    const values = rows.map((row) => row.cells[column]?.value).filter(Boolean);
    const min = column === 0 ? 1 : column * 10;
    const max = column === COLS - 1 ? 90 : column * 10 + 9;
    assert.equal(values.length, PER_ROW);
    assert.deepEqual(values, [...values].sort((a, b) => a - b));
    assert.ok(values.every((value) => value >= min && value <= max));
  }
});

test('ticket grid marks previously drawn values without changing its layout', () => {
  const original = buildGrid([], () => 0);
  const alreadyDrawn = original.flatMap((row) => row.cells.filter(Boolean))[0].value;
  const regenerated = buildGrid([alreadyDrawn], () => 0);
  const matched = regenerated.flatMap((row) => row.cells.filter(Boolean))
    .find((cell) => cell.value === alreadyDrawn);

  assert.equal(matched.matched, true);
  assert.equal(regenerated.flatMap((row) => row.cells.filter(Boolean)).length, ROWS * PER_ROW);
});

test('a fixed random seed produces a repeatable ticket grid', () => {
  const first = buildGrid([], createSeededRandom('pr-14-e2e-v1'));
  const second = buildGrid([], createSeededRandom('pr-14-e2e-v1'));
  assert.equal(gridSignature(first), gridSignature(second));
});
