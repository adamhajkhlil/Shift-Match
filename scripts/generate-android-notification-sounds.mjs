import fs from 'node:fs';
import path from 'node:path';

const output = path.resolve('android/app/src/main/res/raw');
fs.mkdirSync(output, { recursive: true });

function writeTone(filename, segments) {
  const sampleRate = 44100;
  const samples = segments.reduce((sum, segment) => sum + Math.round(segment.duration * sampleRate), 0);
  const dataBytes = samples * 2;
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + dataBytes, 4); wav.write('WAVE', 8);
  wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22); wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(dataBytes, 40);
  let cursor = 0;
  for (const segment of segments) {
    const count = Math.round(segment.duration * sampleRate);
    for (let i = 0; i < count; i++, cursor++) {
      const t = i / sampleRate;
      const fadeIn = Math.min(1, t / 0.012);
      const fadeOut = Math.min(1, (segment.duration - t) / 0.09);
      const envelope = Math.max(0, Math.min(fadeIn, fadeOut));
      const fundamental = Math.sin(2 * Math.PI * segment.frequency * t);
      const overtone = 0.18 * Math.sin(2 * Math.PI * segment.frequency * 2 * t);
      const sample = Math.max(-1, Math.min(1, (fundamental + overtone) * envelope * 0.22));
      wav.writeInt16LE(Math.round(sample * 32767), 44 + cursor * 2);
    }
  }
  fs.writeFileSync(path.join(output, filename), wav);
}
writeTone('shiftmatch_chime.wav', [
  { frequency: 880, duration: 0.12 },
  { frequency: 1174.66, duration: 0.18 },
]);
writeTone('shiftmatch_soft.wav', [
  { frequency: 660, duration: 0.24 },
]);
console.log('Generated ShiftMatch chime and soft notification sounds.');
