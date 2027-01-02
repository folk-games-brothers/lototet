const assert = require('node:assert/strict');
const { test } = require('node:test');
const { waitForReportStage, verifyComposeGreetings } = require('./compose-console-assertions');

function greetings() {
  const id = 'test-run';
  const groups = ['1,2', '3,4,5'].map((players, index) => ({
    path: '/api/session-voice/greeting', run: id, players, at: 10 * index,
  }));
  return {
    id,
    greetingResponses: groups.map(group => ({ ...group, status: 200, type: 'audio/wav' })),
    playback: groups.map(group => ({
      ...group, at: group.at + 1, bubbleHidden: false, mouthSpeaking: true,
    })),
    mediaEvents: groups.flatMap(group => [
      { ...group, stage: 'play', bubbleHidden: true, mouthSpeaking: false },
      { ...group, at: group.at + 3, stage: 'ended', bubbleHidden: true, mouthSpeaking: false, caption: '' },
    ]),
  };
}

test('Compose accepts both groups only when their real playback completes in order', () => {
  const evidence = greetings();
  verifyComposeGreetings(evidence);
  evidence.playback[1].at = 2;
  assert.throws(() => verifyComposeGreetings(evidence), /without overlapping browser playback/);
});

test('Compose identifies the group and event when a reused audio element is misattributed', () => {
  const evidence = greetings();
  evidence.mediaEvents[1].players = '3,4,5';
  assert.throws(() => verifyComposeGreetings(evidence), /greeting group 1,2 must be recorded as ended/);
});

test('Compose finds the greeting milestone in the report after later stages, independent of the rendered log', async () => {
  const verified = { stage: 'greeting-overlap-verified', first: [1, 2], second: [3, 4, 5] };
  const report = async () => [{ stage: 'tv-ready' }, verified, { stage: 'batch-ready' }];
  assert.equal(await waitForReportStage(report, verified.stage, 1000), verified);
});

test('Compose stops waiting if the owned report ends before greetings are verified', async () => {
  const report = async () => [{ stage: 'tv-ready' }, { stage: 'done', outcome: 'failed' }];
  await assert.rejects(waitForReportStage(report, 'greeting-overlap-verified', 1000),
    /Console ended before greeting-overlap-verified: failed/);
});
