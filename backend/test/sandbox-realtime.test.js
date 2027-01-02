const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { playerBatches, preparePlayers } = require('./sandbox-realtime');
const { ticketCountForPlayer, ticketPlan } = require('./sandbox-ticket-plan');

test('ticket coverage cycles through one, two, three and four tickets per player', () => {
  assert.deepEqual(Array.from({ length: 8 }, (_, i) => ticketCountForPlayer(i + 1)), [1, 2, 3, 4, 1, 2, 3, 4]);
  assert.deepEqual(ticketPlan(1), { totalTickets: 1, playersByTicketCount: { 1: 1 } });
  assert.deepEqual(ticketPlan(4), { totalTickets: 10, playersByTicketCount: { 1: 1, 2: 1, 3: 1, 4: 1 } });
  assert.deepEqual(ticketPlan(20), { totalTickets: 50, playersByTicketCount: { 1: 5, 2: 5, 3: 5, 4: 5 } });
  assert.deepEqual(ticketPlan(50), { totalTickets: 123, playersByTicketCount: { 1: 13, 2: 13, 3: 12, 4: 12 } });
});

test('realtime uses five solo runs, three pairs and three triples for 20 players', () => {
  assert.deepEqual(playerBatches(20).map(batch => batch.length), [1, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3]);
  for (let count = 1; count <= 50; count++) {
    const batches = playerBatches(count);
    assert.deepEqual(batches.flat(), Array.from({ length: count }, (_, i) => i + 1));
    assert.ok(batches.every(batch => batch.length > 0 && batch.length <= 3));
  }
  assert.deepEqual(playerBatches(6).at(-1), [6]);
  assert.deepEqual(playerBatches(13).at(-1), [12, 13]);
});

test('players within a batch run concurrently, but all must finish before the next batch', async () => {
  const pending = new Map();
  const events = [];
  const run = preparePlayers(15, player => new Promise(resolve => pending.set(player, resolve)),
    (stage, details) => events.push({ stage, ...details }));
  for (const batch of playerBatches(15)) {
    assert.deepEqual([...pending.keys()], batch);
    for (const player of batch.slice(0, -1)) {
      pending.get(player)();
      pending.delete(player);
      await nextTurn();
      assert.equal(events.at(-1).stage, 'batch-start');
      assert.deepEqual([...pending.keys()], batch.slice(batch.indexOf(player) + 1));
    }
    const last = batch.at(-1);
    pending.get(last)();
    pending.delete(last);
    await nextTurn();
  }
  await run;
  assert.equal(events.length, playerBatches(15).length * 2);
  assert.deepEqual(events.at(-1), {
    stage: 'batch-ready', batch: 10, size: 1, firstPlayer: 15, players: 15, ready: 15,
  });
});
