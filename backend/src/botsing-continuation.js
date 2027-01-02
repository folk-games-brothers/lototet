const continuationTimeoutMs = 65000;
const botSingRevealTimeoutMs = 220000;
const maygira = 'loto-voice-maygira.mp3';
const continuation = n => `loto-voice-hatnoitiep-${n}.mp3`;
const voiceUrl = file => `/voice-data/${file}`;

function maygiraPlaylist(hasFile, random) {
  return hasFile(maygira) ? Array(1 + Math.floor(random() * 3)).fill(voiceUrl(maygira)) : [];
}

function openingPlaylist(hasFile) {
  return [continuation(0), continuation(1), maygira].filter(hasFile).map(voiceUrl);
}

function continuationPlaylist(drawNumber, hasFile, random = Math.random) {
  if (drawNumber > 0 && drawNumber % 4 === 0) {
    const available = [continuation(2), continuation(3)].filter(hasFile);
    if (available.length) return [voiceUrl(available[Math.floor(random() * available.length)])];
  }
  return maygiraPlaylist(hasFile, random);
}

module.exports = { continuationTimeoutMs, botSingRevealTimeoutMs, openingPlaylist, continuationPlaylist };
