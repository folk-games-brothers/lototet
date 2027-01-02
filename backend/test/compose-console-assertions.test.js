const assert = require('node:assert/strict');
const { test } = require('node:test');
const { verifyComposeGreetings } = require('./compose-console-assertions');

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
