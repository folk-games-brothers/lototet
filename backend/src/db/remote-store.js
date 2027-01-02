const { Worker, MessageChannel, receiveMessageOnPort, workerData, isMainThread } = require('node:worker_threads');

// Preserve the engine's synchronous commit-before-notify contract. A persistent
// worker owns the HTTP connection. Never retry an ambiguous write.
if (!isMainThread) {
  const { port, signal } = workerData;
  port.on('message', async ({ operation, args }) => {
    try {
      const response = await fetch(`${process.env.DB_SERVICE_URL}/v1/${operation}`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000),
        headers: { authorization: `Bearer ${process.env.DB_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify(args),
      });
      if (!response.ok) throw new Error('Database request failed');
      port.postMessage(await response.json());
    } catch {
      port.postMessage({ failed: true });
    } finally {
      Atomics.store(signal, 0, 1);
      Atomics.notify(signal, 0);
    }
  });
}

class RemoteStore {
  open() {
    const { port1, port2 } = new MessageChannel();
    this.port = port1;
    this.signal = new Int32Array(new SharedArrayBuffer(4));
    this.worker = new Worker(__filename, {
      workerData: { port: port2, signal: this.signal }, transferList: [port2],
      env: { DB_SERVICE_URL: process.env.DB_SERVICE_URL, DB_TOKEN: process.env.DB_TOKEN },
    });
  }

  request(operation, ...args) {
    Atomics.store(this.signal, 0, 0);
    this.port.postMessage({ operation, args });
    Atomics.wait(this.signal, 0, 0, 5000);
    const reply = receiveMessageOnPort(this.port)?.message;
    if (!reply || reply.failed) {
      // In-memory state may have diverged. Fail closed and reload from SQLite.
      console.error(`DB unavailable during ${operation}; refusing further mutations`);
      process.exit(1);
    }
    return reply.result;
  }
  loadGameState() { return this.request('loadGameState'); }
  loadFinances() { return this.request('loadFinances'); }
  loadHistory() { return this.request('loadHistory'); }
  saveGameState(game) { this.request('saveGameState', game); }
  saveFinances(finances) { this.request('saveFinances', finances); }
  saveRound(game, finances, history) { this.request('saveRound', game, finances, history); }
  pushHistory(entry) { this.request('pushHistory', entry); }
  clearHistory() { this.request('clearHistory'); }
}
module.exports = { RemoteStore };
