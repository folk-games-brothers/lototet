const assert = require('node:assert/strict');
const { mkdir, writeFile } = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');
const path = require('node:path');

async function waitForReportStage(report, target, timeoutMs, intervalMs = 1000) {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    const events = await report();
    const milestone = events.find(event => event.stage === target);
    if (milestone) return milestone;
    const done = events.find(event => event.stage === 'done');
    if (done) throw new Error(`Console ended before ${target}: ${done.outcome}`);
    const remaining = deadline - performance.now();
    if (remaining > 0) await delay(Math.min(intervalMs, remaining));
  }
  throw new Error(`Console report did not reach ${target} within ${timeoutMs}ms`);
}

function verifyComposeGreetings({ id, greetingResponses, playback, mediaEvents }) {
  const greeting = '/api/session-voice/greeting';
  const groupOf = event => event?.players?.split(',').map(Number).sort((a, b) => a - b);
  const plays = mediaEvents.filter(event => event.path === greeting && event.stage === 'play');
  const playing = playback.filter(event => event.path === greeting);
  const ended = mediaEvents.filter(event => event.path === greeting && event.stage === 'ended');
  for (const [index, group] of [[1, 2], [3, 4, 5]].entries()) {
    assert.ok(Number.isInteger(plays[index]?.clipId), `greeting group ${group.join(',')} is missing a playback ID`);
    for (const [phase, event] of [['requested', plays[index]], ['playing', playing[index]], ['ended', ended[index]]]) {
      assert.deepEqual(groupOf(event), group, `greeting group ${group.join(',')} must be recorded as ${phase}`);
      assert.equal(event.run, id, `greeting group ${group.join(',')} ${phase} must belong to the owned run`);
      assert.equal(event.clipId, plays[index].clipId, `greeting group ${group.join(',')} ${phase} must match the same playback`);
    }
    assert.ok(plays[index].bubbleHidden && !plays[index].mouthSpeaking, 'the mascot must be idle before VieNeu plays');
    assert.ok(!playing[index].bubbleHidden && playing[index].mouthSpeaking, 'the mascot must speak with VieNeu playback');
    assert.ok(ended[index].bubbleHidden && !ended[index].mouthSpeaking && ended[index].caption === '',
      'the mascot must reset when the greeting ends');
    assert.ok(greetingResponses.some(response => response.run === id && response.players === playing[index].players &&
      [200, 206].includes(response.status) && /^audio\/wav\b/i.test(response.type)),
      'the owned Console must serve genuine greeting WAV media to Chromium');
  }
  assert.ok(playing[0].ms <= ended[0].ms && ended[0].ms <= playing[1].ms && playing[1].ms <= ended[1].ms,
    'both greetings must complete in order without overlapping browser playback');
}

function verifyComposeHandoff({ draw, numberClip, continuations, media }) {
  function observed(stage, clip, label) {
    assert.ok(Number.isInteger(clip?.clipId), `draw ${draw}: missing playback ID for ${label}`);
    const event = media.find(entry => entry.clipId === clip.clipId && entry.stage === stage);
    const failed = media.find(entry => entry.clipId === clip.clipId && entry.stage === 'error');
    assert.ok(Number.isFinite(event?.ms), `draw ${draw}: ${label} has no native ${stage} event` +
      (failed ? ` (media error ${failed.code ?? 'unknown'})` : ''));
    return event;
  }

  assert.ok(continuations.length, `draw ${draw}: no continuation playback was observed`);
  const numberEnd = observed('ended', numberClip, 'number recording');
  let previous = numberEnd;
  let request;
  for (const [index, clip] of continuations.entries()) {
    const label = `continuation ${index + 1}`;
    const play = observed('play', clip, label);
    const end = observed('ended', clip, label);
    const gap = play.ms - previous.ms;
    assert.ok(gap >= 0, `draw ${draw}: ${label} overlaps the preceding audio (${gap.toFixed(1)}ms)`);
    if (index === 0) {
      assert.ok(gap < 500, `draw ${draw}: first continuation requested after ${gap.toFixed(1)}ms (must be <500ms)`);
      request = play;
    }
    assert.ok(play.ms <= clip.ms && clip.ms <= end.ms, `draw ${draw}: ${label} native playback is out of order`);
    previous = end;
  }
  return { request, end: previous };
}

function verifyComposeRound({ id, events, playback, mediaEvents, rolls, reveals, preRolls, finish, maygira }) {
  const starting = events[0];
  assert.equal(starting?.id, id, 'the full report must belong to the launched run');
  assert.equal(starting.mode, 'realtime-voice');
  assert.equal(starting.players, 20);
  const waiting = events.find(event => event.stage === 'waiting-tv');
  assert.equal(waiting?.rollSeconds, 10, 'use the standard roll duration');
  assert.equal(waiting.autoRollSeconds, 9, 'use the standard automatic roll interval');
  assert.equal(events.at(-1)?.stage, 'done');
  assert.equal(events.at(-1).outcome, 'passed');
  assert.ok(!events.some(event => event.stage === 'failed'), 'the full round must run without failure events');

  const verified = events.find(event => event.stage === 'verified');
  const settlements = events.filter(event => event.stage === 'settled');
  assert.equal(settlements.length, 1, 'the sandbox must verify SQLite settlement exactly once');
  const [settled] = settlements;
  assert.equal(verified.prize, 250000, 'the pool must reflect all 50 tickets at the standard stake');
  assert.equal(verified.paid, 0);
  assert.equal(settled.tickets, verified.tickets);
  assert.deepEqual(settled.playersByTicketCount, verified.playersByTicketCount);
  assert.equal(settled.prize, verified.prize);
  assert.ok(Number.isInteger(finish?.winnerCount) && finish.winnerCount >= 2, 'TV must receive the winning limit');
  const prizePerWinner = Math.floor(settled.prize / finish.winnerCount / 1000) * 1000;
  assert.equal(finish.prizePerWinner, prizePerWinner);
  assert.ok(prizePerWinner > 0, 'winners must receive a positive payout');
  assert.equal(settled.paid, prizePerWinner * finish.winnerCount, 'TV prizes must match the actual SQLite wallet credits');

  const plans = events.filter(event => event.stage === 'rolling');
  const results = events.filter(event => event.stage === 'result');
  const landings = events.filter(event => event.stage === 'landed');
  const numbers = results.map(event => event.number);
  assert.equal(settled.draws, numbers.length);
  assert.equal(new Set(numbers).size, numbers.length, 'the full round must have unique draws');
  assert.deepEqual(plans.map(event => event.plannedNumber), numbers, 'all spoken plans must match published results');
  assert.deepEqual(landings.map(event => event.number), numbers, 'every result must come with a real TV landing');
  assert.deepEqual(rolls.map(roll => roll.number), numbers);
  assert.deepEqual(preRolls.map(preRoll => preRoll.number), numbers.slice(1), 'each handoff must reserve exactly the next ball');
  assert.deepEqual(reveals, numbers.map(number => ({
    number, lastBall: String(number).padStart(2, '0'), hiddenLanding: false,
  })), 'the LED must reveal the latest landed number after each draw');
  assert.equal(finish.lastBall, reveals.at(-1).lastBall, 'the LED must show the last result when the round finishes');

  const intervals = [];
  const milestoneDraws = new Set();
  for (const [index, number] of numbers.entries()) {
    const draw = index + 1;
    const voice = playback.filter(event => event.drawNumber === number);
    const media = mediaEvents.filter(event => event.drawNumber === number);
    const [clip] = voice.filter(event => Number(event.path.match(/^\/voice-data\/loto-(\d+)\//)?.[1]) === number);
    assert.ok(plans[index].hasNumberClip && clip?.run === id, `draw ${draw} must play its real run-scoped number recording`);
    assert.ok(clip.hiddenLanding && clip.lastBall === '?', `draw ${draw} must hide the landed ball during number playback`);

    const continuations = voice.filter(event => event.caption?.includes('Hát nối tiếp'));
    const songPaths = continuations.map(event => event.path);
    if (draw === numbers.length) {
      assert.deepEqual(songPaths, [], 'the settled round must not sing a continuation into another draw');
      break;
    }
    if (draw % 4 === 0) {
      assert.equal(songPaths.length, 1, `draw ${draw} milestone must play a single continuation`);
      assert.match(songPaths[0], /^\/voice-data\/loto-voice-hatnoitiep-[23]\.mp3$/);
      milestoneDraws.add(draw);
    } else {
      assert.ok(songPaths.length >= 1 && songPaths.length <= 3 && songPaths.every(song => song === maygira),
        `draw ${draw} must play maygira between one and three times`);
    }

    const { request, end } = verifyComposeHandoff({ draw, numberClip: clip, continuations, media });
    const preRoll = preRolls[index];
    assert.ok(preRoll.spinning && preRoll.ms >= request.ms && preRoll.ms < end.ms,
      `draw ${draw} must spin the cage during the continuation`);
    assert.ok(new Set(preRoll.digits.filter(digit => /^\d{2}$/.test(digit))).size >= 2,
      `draw ${draw} must scramble the LED during the continuation`);
    const interval = rolls[index + 1].ms - end.ms;
    assert.ok(interval >= 0 && interval < 3000, `draw ${draw + 1} must start without a nine-second delay`);
    intervals.push(interval);
  }

  return {
    outcome: 'passed',
    players: starting.players,
    tickets: settled.tickets,
    playersByTicketCount: settled.playersByTicketCount,
    draws: settled.draws,
    prize: settled.prize,
    paid: settled.paid,
    winnerCount: finish.winnerCount,
    maxHandoffMs: Math.max(...intervals),
    milestones: [4, 8, 12].map(draw => ({
      draw,
      status: milestoneDraws.has(draw) ? 'verified' : (draw === numbers.length ? 'round-ended' : 'not-reached'),
    })),
  };
}

async function writeComposeSummary(summary) {
  const directory = path.resolve(__dirname, '../../test-results');
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'compose-console-round.json'), JSON.stringify(summary, null, 2) + '\n');
  } catch {
    console.error('Could not write test-results/compose-console-round.json');
  }
}

module.exports = { waitForReportStage, verifyComposeGreetings, verifyComposeHandoff, verifyComposeRound, writeComposeSummary };
