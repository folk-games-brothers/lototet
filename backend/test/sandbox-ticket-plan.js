// Deterministic coverage: every group of four players exercises all supported counts.
const maxTicketsPerPlayer = 4;
const ticketCountForPlayer = player => ((player - 1) % maxTicketsPerPlayer) + 1;

function ticketPlan(players) {
  const playersByTicketCount = {};
  let totalTickets = 0;
  for (let player = 1; player <= players; player++) {
    const count = ticketCountForPlayer(player);
    totalTickets += count;
    playersByTicketCount[count] = (playersByTicketCount[count] || 0) + 1;
  }
  return { totalTickets, playersByTicketCount };
}

module.exports = { maxTicketsPerPlayer, ticketCountForPlayer, ticketPlan };
