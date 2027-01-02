class CheckpointReporter {
  onStepBegin(_test, _result, step) {
    if (step.category === 'test.step') console.log(`▶️ [RUN] App: ${step.title}`);
  }

  onStepEnd(_test, _result, step) {
    if (step.category !== 'test.step') return;
    const state = step.error ? '❌ [FAIL]' : '✅ [PASS]';
    console.log(`${state} App: ${step.title} (${(step.duration / 1000).toFixed(1)}s)`);
  }
}

module.exports = CheckpointReporter;
