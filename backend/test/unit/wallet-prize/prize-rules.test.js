const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  calculatePrizePool,
  calculatePrizePerWinner,
  payRewardFromWinnings,
  offsetDebtWithReward,
} = require('../../../src/domain/wallet-prize/prize-rules');

test('prize pool counts only owned and locked tickets', () => {
  const tickets = [
    { owner: 'A', locked: true },
    { owner: 'B', locked: false },
    { owner: '', locked: true },
  ];
  assert.equal(calculatePrizePool(tickets, 5000), 5000);
});

test('prize per winner rounds down to whole thousands and handles zero winners', () => {
  assert.equal(calculatePrizePerWinner(10000, 3), 3000);
  assert.equal(calculatePrizePerWinner(10000, 0), 10000);
  assert.equal(calculatePrizePerWinner(-10000, 3), 0);
});

test('debt offset consumes only the smaller of debt and winnings', () => {
  const account = { debt: 3000, winnings: 5000 };
  assert.equal(offsetDebtWithReward(account), 3000);
  assert.deepEqual(account, { debt: 0, winnings: 2000 });
});

test('reward payout transfers the available winnings exactly once', () => {
  const account = { balance: 1000, winnings: 5000 };
  assert.equal(payRewardFromWinnings(account), 5000);
  assert.equal(payRewardFromWinnings(account), 0);
  assert.deepEqual(account, { balance: 6000, winnings: 0 });
});
