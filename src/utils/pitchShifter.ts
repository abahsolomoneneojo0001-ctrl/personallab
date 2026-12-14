export interface PitchShifterChain {
  input: GainNode;
  output: GainNode;
  setPitchSemitones: (semitones: number) => void;
  dispose: () => void;
}

/**
 * Real-time dual-tap modulated delay pitch shifter using pure Web Audio nodes.
 * Uses a 4-channel phase-locked LFO buffer (`sin^2` Hann windows offset by 180 deg)
 * so delay wraparound transitions occur strictly at zero gain with constant total power.
 */
export function createPitchShifterChain(ctx: AudioContext): PitchShifterChain {
  const windowDuration = 0.08; // 80ms overlap-add window suited for human speech
  const minDelayOffset = 0.005;
  const bufferSamples = 4096;

  const input = ctx.createGain();
  const output = ctx.createGain();
  const dryGain = ctx.createGain();
  const wetGain = ctx.createGain();

  dryGain.gain.value = 1;
  wetGain.gain.value = 0;

  input.connect(dryGain);
  dryGain.connect(output);

  const delayA = ctx.createDelay(windowDuration + 0.05);
  const delayB = ctx.createDelay(windowDuration + 0.05);
  const tapGainA = ctx.createGain();
  const tapGainB = ctx.createGain();
  tapGainA.gain.value = 0;
  tapGainB.gain.value = 0;

  input.connect(delayA);
  input.connect(delayB);
  delayA.connect(tapGainA);
  delayB.connect(tapGainB);
  tapGainA.connect(wetGain);
  tapGainB.connect(wetGain);
  wetGain.connect(output);

  // Build single 4-channel phase-locked LFO buffer
  const lfoBuffer = ctx.createBuffer(4, bufferSamples, ctx.sampleRate);
  const chPhaseA = lfoBuffer.getChannelData(0);
  const chWinA = lfoBuffer.getChannelData(1);
  const chPhaseB = lfoBuffer.getChannelData(2);
  const chWinB = lfoBuffer.getChannelData(3);

  for (let i = 0; i < bufferSamples; i++) {
    const phiA = i / bufferSamples;
    const phiB = (phiA + 0.5) % 1;
    chPhaseA[i] = phiA;
    chPhaseB[i] = phiB;
    const sA = Math.sin(Math.PI * phiA);
    const sB = Math.sin(Math.PI * phiB);
    chWinA[i] = sA * sA;
    chWinB[i] = sB * sB;
  }

  const lfoSource = ctx.createBufferSource();
  lfoSource.buffer = lfoBuffer;
  lfoSource.loop = true;

  const splitter = ctx.createChannelSplitter(4);
  const delayScaleA = ctx.createGain();
  const delayScaleB = ctx.createGain();

  lfoSource.connect(splitter);
  splitter.connect(delayScaleA, 0);
  delayScaleA.connect(delayA.delayTime);
  splitter.connect(tapGainA.gain, 1);

  splitter.connect(delayScaleB, 2);
  delayScaleB.connect(delayB.delayTime);
  splitter.connect(tapGainB.gain, 3);

  lfoSource.start(0);

  const setPitchSemitones = (semitones: number) => {
    const now = ctx.currentTime;
    const clamped = Math.max(-12, Math.min(12, semitones));

    if (Math.abs(clamped) < 0.05) {
      dryGain.gain.setTargetAtTime(1, now, 0.015);
      wetGain.gain.setTargetAtTime(0, now, 0.015);
      lfoSource.playbackRate.setValueAtTime(0, now);
      return;
    }

    const pitchRatio = Math.pow(2, clamped / 12);
    const lfoFreqHz = Math.abs(1 - pitchRatio) / windowDuration;
    const cycleRate = lfoFreqHz * (bufferSamples / ctx.sampleRate);

    if (pitchRatio < 1) {
      delayA.delayTime.setValueAtTime(minDelayOffset, now);
      delayB.delayTime.setValueAtTime(minDelayOffset, now);
      delayScaleA.gain.setValueAtTime(windowDuration, now);
      delayScaleB.gain.setValueAtTime(windowDuration, now);
    } else {
      delayA.delayTime.setValueAtTime(windowDuration + minDelayOffset, now);
      delayB.delayTime.setValueAtTime(windowDuration + minDelayOffset, now);
      delayScaleA.gain.setValueAtTime(-windowDuration, now);
      delayScaleB.gain.setValueAtTime(-windowDuration, now);
    }

    lfoSource.playbackRate.setValueAtTime(cycleRate, now);
    dryGain.gain.setTargetAtTime(0, now, 0.015);
    wetGain.gain.setTargetAtTime(1, now, 0.015);
  };

  const dispose = () => {
    try {
      lfoSource.stop();
    } catch {
      // Already stopped
    }
    lfoSource.disconnect();
    splitter.disconnect();
    delayScaleA.disconnect();
    delayScaleB.disconnect();
    delayA.disconnect();
    delayB.disconnect();
    tapGainA.disconnect();
    tapGainB.disconnect();
    dryGain.disconnect();
    wetGain.disconnect();
    input.disconnect();
    output.disconnect();
  };

  return { input, output, setPitchSemitones, dispose };
}
