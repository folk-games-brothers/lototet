function drawDuration({ manual, durationOverride, rollSeconds }) {
  if (manual) return Math.max(1000, Math.min(20000, Number(durationOverride) || 1000));
  return Math.max(10000, Math.min(20000, (Number(rollSeconds) || 10) * 1000));
}

module.exports = { drawDuration };
