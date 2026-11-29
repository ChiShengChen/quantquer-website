import { writeFileSync } from 'node:fs';

const rate = 48_000;
const beat = 60 / 108;
const tau = 2 * Math.PI;
const score = [
  { root: 38, chord: [50, 57, 60, 65, 76], melody: [74, 69, 76, 77, 69, 72, 76, 81] },
  { root: 34, chord: [46, 53, 57, 62, 65], melody: [77, 72, 74, 81, 77, 74, 72, 69] },
  { root: 41, chord: [53, 60, 65, 67, 69], melody: [77, 72, 79, 81, 79, 76, 72, 77] },
  { root: 36, chord: [48, 55, 62, 64, 67], melody: [76, 79, 74, 84, 79, 76, 74, 72] },
  { root: 38, chord: [50, 57, 60, 65, 76], melody: [77, 76, 72, 69, 74] },
];

const frequency = note => 440 * 2 ** ((note - 69) / 12);
const ramp = value => Math.max(0, Math.min(1, value));

function stereoMix(length) {
  const left = new Float32Array(length);
  const right = new Float32Array(length);

  function play(start, duration, level, pan, sample) {
    const offset = Math.round(start * rate);
    const end = Math.min(length, offset + Math.round(duration * rate));
    const angle = (pan + 1) * Math.PI / 4;
    const leftGain = Math.cos(angle) * level;
    const rightGain = Math.sin(angle) * level;
    for (let frame = offset; frame < end; frame++) {
      const wave = sample((frame - offset) / rate);
      left[frame] += wave * leftGain;
      right[frame] += wave * rightGain;
    }
  }
  return { left, right, play };
}

function playPad(play, start, seconds, chord) {
  const duration = seconds + .65;
  for (const [index, note] of chord.entries()) {
    const phaseRate = tau * frequency(note);
    const pan = (index - 2) * .25;
    play(start, duration, .09, pan, time => {
      const envelope = ramp(time / .64) * ramp((duration - time) / .96);
      const phase = phaseRate * time;
      const slowSweep = .09 * Math.sin(tau * .29 * time + index);
      return envelope * (Math.sin(phase + slowSweep) + .14 * Math.sin(phase * 2 + slowSweep));
    });
  }
}

function playMelody(play, start, seconds, melody, section) {
  const closing = section === score.length - 1;
  const offsets = closing ? [.18, .88, 1.52, 2.12, 2.84] : [.18, .62, 1.06, 1.45, 1.86, 2.29, 2.83, 3.22];
  const phrase = 3.75;
  for (let cycle = 0; cycle < seconds; cycle += phrase) {
    for (const [index, note] of melody.entries()) {
      const offset = cycle + offsets[index];
      if (offset + .35 >= seconds) break;
      const phaseRate = tau * frequency(note);
      const pan = index % 2 === 0 ? -.29 : .24;
      const pluck = time => {
        const phase = phaseRate * time;
        const envelope = ramp(time / .014) * Math.exp(-4.3 * time) * ramp((1.28 - time) / .2);
        return envelope * (Math.sin(phase) + .2 * Math.exp(-4 * time) * Math.sin(phase * 2) + .045 * Math.sin(phase * 3));
      };
      play(start + offset, 1.28, .102, pan, pluck);
      play(start + offset + .23, 1.28, .024, -pan, pluck);
    }
    if (closing) break;
  }
}

function playPulse(play, start, seconds, root, section) {
  for (let step = 0; step * beat < seconds - .2; step++) {
    const onset = start + step * beat;
    if (step % 2 === 0) {
      const phaseRate = tau * frequency(root);
      play(onset, .62, .14, 0, time =>
        ramp(time / .035) * Math.exp(-3.8 * time) * ramp((.62 - time) / .13) *
        (Math.sin(phaseRate * time) + .11 * Math.sin(phaseRate * 2 * time)));
    }
    if (section === 1 || section === 2 || section === 3) {
      if (step % 2 === 0 || (section === 1 && step % 4 === 3)) {
        play(onset, .24, .17, 0, time =>
          ramp(time / .008) * Math.exp(-17 * time) * ramp((.24 - time) / .035) *
          Math.sin(tau * (49 * time + 2.8 * (1 - Math.exp(-25 * time)))));
      }
      let seed = (section * 1009 + step * 131 + 1) >>> 0;
      let previous = 0;
      if ((step + .52) * beat < seconds - .15) {
        play(onset + beat * .52, .12, .03, step % 2 === 0 ? -.44 : .42, time => {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          const white = seed / 2147483648 - 1;
          const bright = white - previous;
          previous = white;
          return bright * ramp(time / .004) * Math.exp(-39 * time);
        });
      }
    }
  }
}

function wav(left, right) {
  const length = left.length;
  let peak = 0;
  let power = 0;
  for (let frame = 0; frame < length; frame++) {
    const time = frame / rate;
    const end = (length - 1 - frame) / rate;
    const fade = ramp(time / .18) * ramp(end / 2.25);
    left[frame] *= fade;
    right[frame] *= fade;
    peak = Math.max(peak, Math.abs(left[frame]), Math.abs(right[frame]));
    power += left[frame] ** 2 + right[frame] ** 2;
  }
  const gain = Math.min(.76 / peak, .1 / Math.sqrt(power / (2 * length)));
  const data = Buffer.alloc(44 + 4 * length);
  data.write('RIFF', 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(length * 4, 40);
  for (let frame = 0; frame < length; frame++) {
    const offset = 44 + frame * 4;
    data.writeInt16LE(Math.round(left[frame] * gain * 32767), offset);
    data.writeInt16LE(Math.round(right[frame] * gain * 32767), offset + 2);
  }
  return data;
}

export function writeShowreelMusic(path, durations) {
  const length = durations.reduce((total, seconds) => total + seconds, 0);
  const { left, right, play } = stereoMix(Math.round(length * rate));
  let start = 0;
  for (const [index, seconds] of durations.entries()) {
    const { root, chord, melody } = score[index % score.length];
    playPad(play, start, seconds, chord);
    playMelody(play, start, seconds, melody, index % score.length);
    playPulse(play, start, seconds, root, index % score.length);
    start += seconds;
  }
  writeFileSync(path, wav(left, right));
}
