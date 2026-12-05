function calculatePrizePool(tickets, betPerTicket) {
  const lockedTickets = tickets.filter((ticket) => ticket.owner && ticket.locked).length;
  return lockedTickets * (Number(betPerTicket) || 0);
}

function calculatePrizePerWinner(pool, winnerCount) {
  if (!winnerCount) return pool;
  return Math.max(0, Math.floor(pool / winnerCount / 1000) * 1000);
}

function payRewardFromWinnings(account) {
  const reward = Number(account.winnings) || 0;
  if (reward <= 0) return 0;
  account.balance += reward;
  account.winnings = 0;
  return reward;
}

function offsetDebtWithReward(account) {
  const used = Math.min(Number(account.winnings) || 0, Number(account.debt) || 0);
  if (used <= 0) return 0;
  account.winnings -= used;
  account.debt -= used;
  return used;
}

module.exports = {
  calculatePrizePool,
  calculatePrizePerWinner,
  payRewardFromWinnings,
  offsetDebtWithReward,
};
