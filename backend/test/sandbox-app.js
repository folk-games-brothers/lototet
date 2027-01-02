// Only the parent console can start this app. Never import the live entrypoint:
// it enables autostart on all interfaces.
if (!process.send || !process.env.DATA_DIR || process.env.LOTO_SERVER_AUTOSTART) {
  throw new Error('Expected isolated console child');
}
process.on('disconnect', () => process.exit(1));
const { io, server } = require('../src/server');
let tv;
io.on('connection', socket => {
  // Browser traffic is marked by the console proxy; bots connect directly.
  if (socket.handshake.headers['x-console-tv'] !== '1') return;
  socket.use(([name], next) => {
    if (name === 'tv:register' && !tv) return next();
    if (tv === socket && ['draw:physics-result', 'draw:landed', 'bot:speaking',
      'botSing:continuation-start', 'botSing:continuation-done', 'sandbox:greeting'].includes(name)) return next();
    socket.disconnect(true);
  });
  socket.once('tv:register', () => {
    tv = socket;
    io.to('admins').emit('sandbox:registered');
  });
  socket.on('draw:landed', ({ number, gameId } = {}) => {
    io.to('admins').emit('sandbox:landed', { number, gameId, at: Date.now() });
  });
  socket.on('sandbox:greeting', payload => {
    const { phase, players } = payload || {};
    if (!['playing', 'ended'].includes(phase) || !Array.isArray(players) ||
        players.length < 1 || players.length > 50 || new Set(players).size !== players.length ||
        !players.every(id => Number.isInteger(id) && id >= 1 && id <= 50)) return;
    io.to('admins').emit('sandbox:greeting', { phase, players });
  });
  socket.once('disconnect', () => {
    if (tv === socket) io.to('admins').emit('sandbox:lost');
  });
});
server.listen(0, '127.0.0.1', () => process.send({ port: server.address().port }));
