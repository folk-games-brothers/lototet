const assert = require('node:assert/strict');
const { test } = require('node:test');
const { drawDuration } = require('../../../src/domain/game-draw/draw-timing');

test('automatic cage draw lasts at least 10 seconds and respects the 20-second cap', () => {
  assert.equal(drawDuration({ manual: false, rollSeconds: 2 }), 10000);
  assert.equal(drawDuration({ manual: false, rollSeconds: 12 }), 12000);
  assert.equal(drawDuration({ manual: false, rollSeconds: 30 }), 20000);
});

test('manual draw duration is bounded independently from automatic cage timing', () => {
  assert.equal(drawDuration({ manual: true, durationOverride: 5 }), 1000);
  assert.equal(drawDuration({ manual: true, durationOverride: 5000 }), 5000);
  assert.equal(drawDuration({ manual: true, durationOverride: 30000 }), 20000);
});
