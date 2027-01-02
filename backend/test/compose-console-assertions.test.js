const assert = require('node:assert/strict');
const { test } = require('node:test');
const { waitForReportStage, verifyComposeGreetings, verifyComposeHandoff } = require('./compose-console-assertions');

function greetings() {
  const id = 'test-run';
  const groups = ['1,2', '3,4,5'].map((players, index) => ({
    path: '/api/session-voice/greeting', run: id, players, clipId: index + 1, ms: 10 * index,
  }));
  return {
    id,
    greetingResponses: groups.map(group => ({ ...group, status: 200, type: 'audio/wav' })),
    playback: groups.map(group => ({
      ...group, ms: group.ms + 1, bubbleHidden: false, mouthSpeaking: true,
    })),
    mediaEvents: groups.flatMap(group => [
      { ...group, stage: 'play', bubbleHidden: true, mouthSpeaking: false },
      { ...group, ms: group.ms + 3, stage: 'ended', bubbleHidden: true, mouthSpeaking: false, caption: '' },
    ]),
  };
}

test('Compose accepts both groups only when their real playback completes in order', () => {
  const evidence = greetings();
  verifyComposeGreetings(evidence);
  evidence.playback[1].ms = 2;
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

function handoff() {
  const path = '/voice-data/loto-voice-maygira.mp3';
  return {
    draw: 1,
    numberClip: { clipId: 2 },
    continuations: [{ clipId: 3, ms: 1040, path }, { clipId: 4, ms: 1410, path }],
    media: [
      { clipId: 1, stage: 'ended', ms: 800, path }, // Same path already played in the opening.
      { clipId: 2, stage: 'ended', ms: 1000 },
      { clipId: 3, stage: 'play', ms: 1010, path },
      { clipId: 3, stage: 'ended', ms: 1400, path },
      { clipId: 4, stage: 'play', ms: 1400, path },
      { clipId: 4, stage: 'ended', ms: 1800, path },
    ],
  };
}

test('handoff pairs repeated clips by playback ID and uses the browser monotonic clock', () => {
  const evidence = handoff();
  const { request, end } = verifyComposeHandoff(evidence);
  assert.equal(request.clipId, 3);
  assert.equal(end.clipId, 4);
});

test('handoff rejects a missing native end, a real 500ms delay and overlapping audio', () => {
  const missing = handoff();
  missing.media = missing.media.filter(e => e.clipId !== 2);
  assert.throws(() => verifyComposeHandoff(missing), /number recording has no native ended event/);
  const slow = handoff();
  slow.media[2].ms = 1500;
  assert.throws(() => verifyComposeHandoff(slow), /requested after 500\.0ms/);
  const overlap = handoff();
  overlap.media[4].ms = 1390;
  assert.throws(() => verifyComposeHandoff(overlap), /continuation 2 overlaps the preceding audio/);
});
