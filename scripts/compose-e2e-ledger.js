// Read-only reconciliation inside the disposable DB service after the browser run.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const expected = JSON.parse(readFileSync(0, 'utf8'));
const db = new DatabaseSync('/data/loto.db', { readOnly: true });
try {
  const game = JSON.parse(db.prepare("SELECT payload_json FROM app_documents WHERE doc_key='game_state'").get().payload_json);
  assert.ok(game.settled && game.maxWinnersReached, 'round was not durably settled');
  assert.ok(game.winners.length && game.drawn.length === new Set(game.drawn).size);
  assert.equal(game.id, expected.gameId);
  assert.deepEqual(game.drawn, expected.drawn);
  const winnerCodes = winners => winners.map(w => w.code).sort();
  assert.deepEqual(winnerCodes(game.winners), winnerCodes(expected.winners));
  const tickets = game.tickets.filter(t => t.owner && t.locked);
  assert.equal(tickets.length, 50);
  assert.equal(new Set(tickets.map(t => t.code)).size, 50);
  const names = new Map();
  for (const ticket of tickets) names.set(ticket.name, (names.get(ticket.name) || 0) + 1);
  const byCount = {};
  for (const count of names.values()) byCount[count] = (byCount[count] || 0) + 1;
  assert.equal(names.size, 20);
  assert.deepEqual(byCount, { 1: 5, 2: 5, 3: 5, 4: 5 });
  const accounts = db.prepare('SELECT payload_json FROM finance_accounts').all()
    .map(r => JSON.parse(r.payload_json)).filter(a => names.has(a.name));
  assert.equal(accounts.length, 20);
  const prizePool = game.config.betPerTicket * tickets.length;
  const share = Math.floor(prizePool / game.winners.length / 1000) * 1000;
  const expectedAccounts = new Map(expected.accounts.map(account => [account.name, account]));
  assert.equal(expectedAccounts.size, 20);
  let credited = 0;
  for (const account of accounts) {
    const observed = expectedAccounts.get(account.name);
    const ownedCodes = tickets.filter(t => t.name === account.name && t.owner === observed.playerId)
      .map(t => t.code).sort();
    assert.deepEqual(ownedCodes, [...observed.ticketCodes].sort());
    for (const key of ['deposited', 'winnings', 'debt', 'totalWon']) {
      assert.equal(account[key], observed[key], `Persisted account ${key} differs from browser results`);
    }
    assert.deepEqual(account.transactions.map(({ type, amount, gameId }) => ({
      type, amount, ...(gameId ? { gameId } : {}),
    })), observed.transactions);
    const total = (type, byGame = true) => account.transactions
      .filter(t => t.type === type && (!byGame || t.gameId === game.id))
      .reduce((sum, t) => sum + t.amount, 0);
    assert.equal(total('game-start'), -game.config.betPerTicket * names.get(account.name));
    const credit = total('prize');
    assert.equal(credit, account.winnings + total('reward-paid', false));
    credited += credit;
  }
  assert.equal(credited, share * game.winners.length);
  console.log(JSON.stringify({ settled: true, players: names.size, tickets: tickets.length,
    draws: game.drawn.length, winners: game.winners.length, prizePool, credited }));
} finally {
  db.close();
}
