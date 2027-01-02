const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setTimeout: wait } = require('node:timers/promises');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveVoiceFile, greetingSpeech } = require('./sandbox-voice');
const { createGreetingQueue } = require('../../frontend/js/tv-session-voice');

function harness() {
  const plays = [];
  const queue = createGreetingQueue(batch => new Promise(finish => {
    plays.push({ ids: batch.map(p => p.player), finish });
  }), 5);
  return { plays, queue };
}

test('greetings deduplicate ids, group arrivals and wait for the previous greeting', async () => {
  const { plays, queue } = harness();
  queue.enqueue(1, 'Load1');
  queue.enqueue(1, 'Renamed');
  await wait(15);
  assert.equal(plays.length, 0, 'waiting for the TV click');
  queue.resume();
  await wait(0);
  queue.enqueue(2, 'Load2');
  queue.enqueue(3, 'Load3');
  await wait(15);
  assert.deepEqual(plays.map(p => p.ids), [[1]]);
  plays[0].finish();
  await wait(0);
  assert.deepEqual(plays.map(p => p.ids), [[1], [2, 3]]);
  queue.close();
});

test('draw audio can interrupt a greeting and put it back ahead of later arrivals', async () => {
  const { plays, queue } = harness();
  queue.resume();
  queue.enqueue(1, 'Load1');
  await wait(15);
  queue.pause();
  queue.enqueue(2, 'Load2');
  await wait(15);
  assert.deepEqual(plays.map(p => p.ids), [[1]]);
  queue.resume();
  await wait(0);
  plays[0].finish();
  await wait(0);
  assert.deepEqual(plays.map(p => p.ids), [[1], [1]]);
  plays[1].finish();
  await wait(0);
  assert.deepEqual(plays.map(p => p.ids), [[1], [1], [2]]);
  queue.close();
});

test('greeting text uses names for small groups and a count for larger groups', () => {
  assert.equal(greetingSpeech(['An!', 'Bình']), 'Dê Lửa chào An và Bình! Chúc mọi người chơi vui vẻ.');
  assert.equal(greetingSpeech(['A', 'B', 'C', 'D']), 'Dê Lửa chào bốn bạn vừa vào phòng!');
});

test('closing the lobby discards waiting and future greetings', async () => {
  const { plays, queue } = harness();
  queue.resume();
  queue.enqueue(1, 'Load1');
  await wait(15);
  queue.enqueue(2, 'Load2');
  queue.close();
  queue.resume();
  queue.enqueue(3, 'Load3');
  plays[0].finish();
  await wait(15);
  assert.deepEqual(plays.map(p => p.ids), [[1]]);
});

test('BotSing media resolves only regular files in allowed local voice paths', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'number-clip-')));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const folder = fs.mkdirSync(path.join(root, 'loto-25'), { recursive: true });
  const mp3 = path.join(folder, '25.mp3');
  fs.writeFileSync(path.join(folder, 'readme.txt'), '');
  fs.writeFileSync(path.join(folder, '25.m4a'), '');
  fs.writeFileSync(mp3, '');
  fs.symlinkSync(folder, path.join(root, 'loto-26'));
  assert.equal(resolveVoiceFile(root, '/loto-25/25.mp3'), mp3);
  assert.equal(resolveVoiceFile(root, '/loto-26/25.mp3'), null);
  assert.equal(resolveVoiceFile(root, '/loto-25/readme.txt'), null);
  assert.equal(resolveVoiceFile(root, '/loto-25/%2e%2e/loto-25/25.mp3'), null);
  fs.symlinkSync(mp3, path.join(folder, 'alias.mp3'));
  assert.equal(resolveVoiceFile(root, '/loto-25/alias.mp3'), null);
});
