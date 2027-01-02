const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: sleep } = require('node:timers/promises');
const path = require('node:path');
const { continuationTimeoutMs, botSingRevealTimeoutMs } = require('../src/botsing-continuation');
const { maxTicketsPerPlayer, ticketCountForPlayer, ticketPlan } = require('./sandbox-ticket-plan');

function report(stage, detail = {}) {
  process.send({ stage, at: Date.now(), ...detail });
}

function playerBatches(players) {
  const batches = [];
  for (let first = 1; first <= players;) {
    // First five solo; next six in pairs; remaining players in groups of three.
    const size = Math.min(first <= 5 ? 1 : first <= 11 ? 2 : 3, players - first + 1);
    batches.push(Array.from({ length: size }, (_, offset) => first + offset));
    first += size;
  }
  return batches;
}

async function preparePlayers(players, runPlayer, publish = report) {
  let ready = 0;
  for (const [index, batch] of playerBatches(players).entries()) {
    const detail = { batch: index + 1, size: batch.length, firstPlayer: batch[0], players };
    publish('batch-start', { ...detail, ready });
    await Promise.all(batch.map(runPlayer));
    ready += batch.length;
    publish('batch-ready', { ...detail, ready });
  }
}

async function verifyGreetingOverlap({ players, admin, event, connectPlayer, joinPlayer }) {
  const first = [1, 2];
  const second = Array.from({ length: Math.min(3, players - 2) }, (_, i) => i + 3);
  const ids = [...first, ...second];
  const clients = new Map(await Promise.all(ids.map(async id => [id, await connectPlayer()])));
  const trace = [];
  const listen = greeting => {
    trace.push(greeting);
    report(`greeting-${greeting.phase}`, { players: greeting.players });
  };
  const matches = (greeting, phase, group) => greeting.phase === phase && greeting.players.length === group.length
    && group.every(id => greeting.players.includes(id));
  function waitFor(phase, group) {
    const predicate = greeting => matches(greeting, phase, group);
    return trace.find(predicate) ?? event(admin, 'sandbox:greeting', predicate, 45000);
  }
  admin.on('sandbox:greeting', listen);
  try {
    report('greeting-overlap-start', { first, second });
    await Promise.all(first.map(id => joinPlayer(clients.get(id), id)));
    await waitFor('playing', first);
    // The second group is already connected: trigger real joins immediately,
    // not after the first group buys and locks tickets.
    await Promise.all(second.map(id => joinPlayer(clients.get(id), id)));
    assert.ok(!trace.some(greeting => matches(greeting, 'ended', first)), 'Second group must join during the first greeting');
    await waitFor('ended', second);
    assert.equal(trace.length, 4);
    for (const [i, [phase, group]] of [['playing', first], ['ended', first], ['playing', second], ['ended', second]].entries()) {
      assert.ok(matches(trace[i], phase, group), `Unexpected greeting playback order at phase ${i + 1}`);
    }
    report('greeting-overlap-verified', { first, second });
    return clients;
  } finally {
    admin.off('sandbox:greeting', listen);
  }
}

async function verify(url, players, config, draws, deposit) {
  // Reading state flushes pending ticket writes. Read the actual SQLite ledger
  // separately, including the wallet credits, not just the displayed pool.
  const state = await (await fetch(`${url}/api/state`)).json();
  const db = new DatabaseSync(path.join(process.env.DATA_DIR, 'loto.db'), { readOnly: true });
  try {
    const game = JSON.parse(db.prepare("SELECT payload_json FROM app_documents WHERE doc_key='game_state'").get().payload_json);
    const accounts = db.prepare('SELECT payload_json FROM finance_accounts').all().map(r => JSON.parse(r.payload_json));
    const tickets = game.tickets.filter(t => t.owner);
    const { totalTickets, playersByTicketCount } = ticketPlan(players);
    const prize = config.betPerTicket * totalTickets;
    assert.deepEqual(game.config, config);
    assert.equal(state.prize, prize);
    assert.equal(state.playerCount, players);
    assert.equal(accounts.length, players);
    assert.equal(tickets.length, totalTickets);
    assert.equal(new Set(tickets.map(t => t.code)).size, tickets.length);
    assert.deepEqual(game.drawn, draws);
    assert.deepEqual(state.drawn, draws);
    assert.equal(new Set(draws).size, draws.length);
    const finished = draws.length > 0;
    if (finished) {
      assert.ok(game.settled && game.winners.length >= (config.maxWinners || 1));
      assert.deepEqual(game.winners, state.winners);
    }
    const share = finished ? Math.floor(prize / game.winners.length / 1000) * 1000 : 0;
    let paid = 0;
    for (let i = 1; i <= players; i++) {
      const account = accounts.find(a => a.name === `Load${i}`);
      assert.ok(account, `Missing wallet Load${i}`);
      const owned = tickets.filter(t => t.owner === `load-${i}` && t.locked && t.name === account.name);
      const count = ticketCountForPlayer(i);
      const bet = config.betPerTicket * count;
      assert.equal(owned.length, count, `Locked tickets for Load${i}`);
      const wins = game.winners.filter(w => w.playerId === `load-${i}`);
      assert.ok(wins.every(w => owned.some(t => t.code === w.code)));
      assert.equal(account.deposited, (deposit ?? bet) - (finished ? bet : 0), `Deposit for Load${i}`);
      assert.equal(account.winnings, share * wins.length);
      paid += account.winnings;
    }
    assert.equal(paid, share * game.winners.length);
    return { tickets: tickets.length, playersByTicketCount, prize, paid, draws: draws.length };
  } finally {
    db.close();
  }
}

function observe(admin, config, botSing) {
  return new Promise((resolve, reject) => {
    const draws = [];
    let rolling, result, landed, finished, timer;
    function expect(name, ms) {
      clearTimeout(timer);
      timer = setTimeout(() => reject(new Error(`Timeout ${name}`)), ms);
    }
    function complete() {
      if (finished && landed) {
        clearTimeout(timer);
        resolve(draws);
      }
    }
    admin.on('draw:rolling', payload => {
      const at = Date.now();
      if (payload.mode !== 'physics' || (rolling && (!landed || (!botSing && at - landed < config.autoRollSeconds * 1000 - 100)))) {
        return reject(new Error('Unexpected draw or early restart'));
      }
      if (!!payload.botSing?.enabled !== botSing) return reject(new Error('Unexpected BotSing mode'));
      report('rolling', { draw: draws.length + 1, sinceLandingMs: landed ? at - landed : null,
        plannedNumber: payload.botSing?.number, hasNumberClip: !!payload.botSing?.numberUrl });
      rolling = payload;
      result = landed = null;
      expect('draw:result', botSing ? botSingRevealTimeoutMs + 5000 : 45000);
    });
    admin.on('draw:result', ({ number }) => {
      if (!rolling || result || draws.includes(number)) return reject(new Error('Unexpected or duplicate draw'));
      if (botSing && number !== rolling.botSing.number) return reject(new Error('Result differs from BotSing plan'));
      result = number;
      draws.push(number);
      report('result', { number });
      expect('draw:landed', 15000);
    });
    admin.on('sandbox:landed', ({ number, gameId, at }) => {
      if (!result || landed || number !== result || gameId !== rolling.gameId) return reject(new Error('Unexpected landing'));
      landed = at;
      report('landed', { number, at });
      expect('next draw', config.autoRollSeconds * 1000 + 15000 + (rolling.botSing?.autoHandoff ? continuationTimeoutMs : 0));
      complete();
    });
    for (const name of ['game:limit-reached', 'game:finished']) {
      admin.on(name, () => { finished = true; complete(); });
    }
    expect('draw:rolling', 15000);
    admin.emit('auto:start');
  });
}

module.exports = async function realtime({ admin, event, connect, url, players, botSing = false }) {
  const configured = event(admin, 'settings:saved',
    s => s.config.maxTicketsPerPlayer === maxTicketsPerPlayer);
  admin.emit('settings:update', { maxTicketsPerPlayer });
  await configured;
  const { config } = await (await fetch(`${url}/api/state`)).json();
  const pace = () => sleep(1000 + Math.floor(Math.random() * 2001));
  function fatal(name) {
    report('failed', { reason: name });
    process.exit(1);
  }
  for (const name of ['disconnect', 'sandbox:lost', 'draw:error', 'draw:cancel']) {
    admin.on(name, () => fatal(name));
  }
  const physics = event(admin, 'botSing:state', s => s.enabled === botSing);
  admin.emit('botSing:state', { enabled: botSing });
  await physics;
  const registered = event(admin, 'sandbox:registered', undefined, 180000);
  report('waiting-tv', { rollSeconds: config.rollSeconds, autoRollSeconds: config.autoRollSeconds });
  await registered;
  report('tv-ready');
  async function connectPlayer() {
    const client = await connect(url);
    for (const name of ['disconnect', 'player:rejected', 'ticket:error']) client.on(name, () => fatal(name));
    return client;
  }
  async function joinPlayer(client, i) {
    const playerId = `load-${i}`;
    const name = `Load${i}`;
    const joining = event(admin, 'host:state', state => state.players.some(p => p.playerId === playerId));
    client.emit('player:rename', { playerId, name });
    await joining;
    report('joined', { player: i, name });
  }
  const prejoined = botSing && players >= 4
    ? await verifyGreetingOverlap({ players, admin, event, connectPlayer, joinPlayer })
    : new Map();
  await preparePlayers(players, async i => {
    const client = prejoined.get(i) ?? await connectPlayer();
    if (!prejoined.has(i)) await joinPlayer(client, i);
    const playerId = `load-${i}`;
    const name = `Load${i}`;
    const ticketCount = ticketCountForPlayer(i);
    await pace();
    const amount = config.betPerTicket * ticketCount;
    const funded = event(client, 'wallet:summary', w => w.deposited === amount);
    admin.emit('admin:wallet-deposit', { playerId, amount });
    await funded;
    report('funded', { player: i, amount });
    await pace();
    const assigned = event(client, 'ticket:assigned');
    client.emit('player:join', { playerId, name, ticketCount });
    const initial = await assigned;
    assert.equal(initial.tickets.length, ticketCount);
    report('assigned', { player: i, ticketCount });
    await pace();
    const selected = event(client, 'ticket:assigned', t => t.code !== initial.code);
    client.emit('ticket:change', { playerId, code: initial.code });
    const selection = await selected;
    assert.equal(selection.tickets.length, ticketCount);
    report('selected', { player: i, ticketCount });
    await pace();
    const locked = event(client, 'ticket:locked');
    client.emit('ticket:lock', { playerId });
    assert.deepEqual((await locked).codes.sort(), selection.tickets.map(t => t.code).sort());
    report('locked', { player: i, ticketCount });
    await pace();
  });
  report('verified', await verify(url, players, config, []));
  const draws = await observe(admin, config, botSing);
  report('settled', await verify(url, players, config, draws));
};

module.exports.verify = verify;
module.exports.playerBatches = playerBatches;
module.exports.preparePlayers = preparePlayers;
