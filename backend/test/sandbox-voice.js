const fs = require('node:fs');
const path = require('node:path');
const { numberToVietnamese } = require('../../frontend/js/announcer');

const maxWavBytes = 2 * 1024 * 1024;

class VoiceResponseError extends Error {
  constructor(reason, upstreamStatus) {
    super(reason);
    this.reason = reason;
    this.upstreamStatus = upstreamStatus;
  }
}

function configureVoice(dir, url) {
  if (!dir || !url) return null;
  try {
    const root = fs.realpathSync(dir);
    if (!fs.statSync(root).isDirectory()) return null;
    const tts = new URL(url);
    const local = tts.hostname === '127.0.0.1' && !!tts.port;
    const inCluster = tts.hostname === 'tts' && tts.port === '5001';
    if ((!local && !inCluster) || tts.protocol !== 'http:' || tts.username || tts.password ||
        tts.pathname !== '/' || tts.search || tts.hash) return null;
    return { root, tts };
  } catch {
    return null;
  }
}

function resolveVoiceFile(root, pathname) {
  try {
    const file = decodeURIComponent(pathname);
    if (!/^\/(?:loto-voice1\.(?:mp3|wav|m4a|ogg)|loto-voice-(?:maygira|hatnoitiep-[0-3])\.mp3|loto-(?:0?[1-9]|[1-8]\d|90)\/[^./\\][^/\\\x00]*\.(?:mp3|wav|m4a|ogg))$/i.test(file)) return null;
    const clip = path.join(root, file);
    return fs.realpathSync(clip) === clip && fs.statSync(clip).isFile() ? clip : null;
  } catch {
    return null;
  }
}

function greetingSpeech(names) {
  const clean = names.map(name => String(name ?? '').normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N} -]/gu, '').trim().slice(0, 24));
  if (clean.length > 3 || clean.some(name => !name)) {
    return `Dê Lửa chào ${numberToVietnamese(clean.length)} bạn vừa vào phòng!`;
  }
  const group = clean.length === 1 ? clean[0] : `${clean.slice(0, -1).join(', ')} và ${clean.at(-1)}`;
  return `Dê Lửa chào ${group}! Chúc mọi người chơi vui vẻ.`;
}

async function synthesize(tts, text, signal) {
  const upstream = new URL('/tts', tts);
  upstream.searchParams.set('text', text);
  const response = await fetch(upstream, { signal, redirect: 'error' });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new VoiceResponseError('upstream-http', response.status);
  }
  if (!response.body) throw new VoiceResponseError('empty-body', response.status);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxWavBytes) throw new VoiceResponseError('wav-too-large', response.status);
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const wave = Buffer.concat(chunks, size);
  if (size <= 44 || wave.toString('ascii', 0, 4) !== 'RIFF' || wave.toString('ascii', 8, 12) !== 'WAVE') {
    throw new VoiceResponseError('invalid-wav', response.status);
  }
  return wave;
}

module.exports = { configureVoice, resolveVoiceFile, greetingSpeech, synthesize, VoiceResponseError };
