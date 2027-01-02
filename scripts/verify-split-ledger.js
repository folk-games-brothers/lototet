#!/usr/bin/env node
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const context = 'k3d-loto-verify';
const call = (name, args) => execFileSync(name, args, { encoding: 'utf8' }).trim();
assert.equal(call('docker', ['port', 'k3d-loto-verify-serverlb', '31000/tcp']), '127.0.0.1:3000');
assert.equal(call('kubectl', ['--context', context, 'get', 'nodes', '-o', 'name']),
  'node/k3d-loto-verify-server-0');

// Execute read-only DB API calls inside the backend pod; never expose DB_TOKEN.
const code = `
const base=process.env.DB_SERVICE_URL, headers={authorization:'Bearer '+process.env.DB_TOKEN,'content-type':'application/json'};
async function read(operation){const r=await fetch(base+'/v1/'+operation,{method:'POST',headers,body:'[]'});if(!r.ok)throw Error(operation+' '+r.status);return (await r.json()).result;}
(async()=>{const [game,finances,history]=await Promise.all([read('loadGameState'),read('loadFinances'),read('loadHistory')]);
if(!game||!game.settled||!game.maxWinnersReached)throw Error('game not durably settled');
const tickets=game.tickets.filter(t=>t.owner&&t.locked), names=new Set(tickets.map(t=>t.name));
const accounts=Object.values(finances).filter(a=>names.has(a.name));
const winners=game.winners||[], prize=game.config.betPerTicket*tickets.length;
const paid=accounts.reduce((sum,a)=>sum+(Number(a.winnings)||0),0);
const record=history.find(h=>h.id===game.id);
if(tickets.length!==60||names.size!==20||accounts.length!==20||!winners.length||paid!==prize||!record||record.issued!==60||record.players!==20)throw Error('ledger reconciliation mismatch');
console.log(JSON.stringify({settled:true,players:names.size,lockedTickets:tickets.length,draws:game.drawn.length,winners:winners.length,prize,paid,historyRecord:true}));})().catch(e=>{console.error(e.message);process.exit(1);});`;
const output = call('kubectl', ['--context', context, '-n', 'loto', 'exec', 'deploy/loto-backend',
  '--', 'node', '-e', code]);
console.log(output);
