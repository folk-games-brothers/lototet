/* Logic nghiệp vụ: sinh lưới vé, Kinh, tài chính, chia giải, cấn nợ, khóa cài đặt. */
const ticketGrid = require('./domain/ticketing/ticket-grid');
const prizeRules = require('./domain/wallet-prize/prize-rules');
const {
  ROWS, COLS, PER_ROW, shuffle, gridSignature, rowNumbers, createSeededRandom,
} = ticketGrid;
const testRandom = process.env.LOTO_TEST_SEED
  ? createSeededRandom(process.env.LOTO_TEST_SEED)
  : Math.random;
function buildGrid(drawn) {
  return ticketGrid.buildGrid(drawn, testRandom);
}

function server() { return require('./server'); }
function state() { return server().state; }
function game() { return state().game; }
function finances() { return state().finances; }

function financeKey(name) { return server().financeKey(name); }
function accountFor(name) {
  const financesObj = finances();
  const key = financeKey(name);
  if (!financesObj[key]) financesObj[key] = { name: String(name || ''), deposited: 0, winnings: 0, totalWon: 0, debt: 0, balance: 0, transactions: [] };
  const account = financesObj[key];
  if (!Number.isFinite(Number(account.deposited))) account.deposited = Number(account.balance) || 0;
  if (!Number.isFinite(Number(account.balance))) account.balance = Number(account.deposited) || 0;
  if (!Number.isFinite(Number(account.totalWon))) account.totalWon = 0;
  if (!Array.isArray(account.transactions)) account.transactions = [];
  return account;
}

function leaderboard() {
  return Object.values(finances())
    .map((account) => ({
      name: account.name,
      totalWon: Number(account.totalWon) || 0,
      winnings: Number(account.winnings) || 0,
    }))
    .filter((entry) => entry.totalWon > 0)
    .sort((a, b) => b.totalWon - a.totalWon || a.name.localeCompare(b.name, 'vi'));
}

function prizePool() {
  const g = game();
  return prizeRules.calculatePrizePool(g.tickets, g.config.betPerTicket);
}

function prizePerWinner() {
  const g = game();
  return prizeRules.calculatePrizePerWinner(prizePool(), g.winners.length);
}

function isRoundComplete() {
  const g = game();
  const limit = Number(g.config.maxWinners) || 0;
  return limit > 0 ? g.winners.length >= limit : g.winners.length > 0;
}

function lockedSettingFields() {
  return ['betPerTicket', 'maxPlayers', 'maxTicketsPerPlayer', 'maxWinners'];
}

function isRoundStarted(game, rolling) {
  return game.drawn.length > 0 || !!rolling || game.tickets.some((t) => t.locked);
}

function settleGame() {
  const s = server();
  const g = state().game;
  const financesObj = state().finances;
  if (g.settled) return false;
  const paidPlayers = new Set();
  (g.winners || []).forEach((w) => {
    if (!g.topWinners.find((t) => t.playerId === w.playerId)) {
      g.topWinners.push({ playerId: w.playerId, name: w.name, wins: 1 });
    } else {
      const t = g.topWinners.find((x) => x.playerId === w.playerId);
      t.wins = (t.wins || 0) + 1;
      t.name = w.name;
    }
    const account = accountFor(w.name);
    const amount = prizePerWinner();
    const debtOffset = Math.min(Number(account.debt) || 0, amount);
    account.winnings += amount;
    account.totalWon += amount;
    account.balance += amount - debtOffset;
    s.appendFinanceTransaction(account, 'prize', amount, { gameId: g.id });
    if (debtOffset > 0) {
      account.debt -= debtOffset;
      s.appendFinanceTransaction(account, 'debt-offset', -debtOffset, {
        reason: 'Trừ nợ từ tiền thưởng', gameId: g.id,
      });
    }
    if (g.payments[w.playerId]) g.payments[w.playerId].debt = account.debt;
    paidPlayers.add(w.playerId);
  });
  g.settled = true;
  // Commit settlement, balances and history in the same SQLite transaction.
  s.appendHistory();
  paidPlayers.forEach((playerId) => s.emitWalletSummary(playerId));
  return true;
}

module.exports = {
  ROWS, COLS, PER_ROW,
  buildGrid, gridSignature, rowNumbers, financeKey, accountFor, leaderboard,
  prizePool, prizePerWinner, isRoundComplete, lockedSettingFields, isRoundStarted, settleGame,
  shuffle,
  ...prizeRules,
};
