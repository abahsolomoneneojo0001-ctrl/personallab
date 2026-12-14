export type AudioEffectMode =
  | 'bypass'
  | 'radio'
  | 'stadium'
  | 'vocoder'
  | 'telephone'
  | 'megaphone';

export interface AudioEffectPreset {
  id: AudioEffectMode;
  label: string;
  description: string;
}

export const AUDIO_EFFECT_PRESETS: AudioEffectPreset[] = [
  {
    id: 'bypass',
    label: 'Studio Clean',
    description: 'Dry unmodified neural speech output',
  },
  {
    id: 'radio',
    label: 'Radio Broadcast',
    description: 'Compressed AM/FM broadcast band · warm saturation · presence lift',
  },
  {
    id: 'stadium',
    label: 'Stadium Reverb',
    description: '2.6s arena acoustic tail · early PA slapback reflections',
  },
  {
    id: 'vocoder',
    label: 'Robotic Vocoder',
    description: 'Synthetic carrier ring modulation · metallic comb resonance',
  },
  {
    id: 'telephone',
    label: 'Telephone',
    description: 'Narrow 450Hz–2.4kHz telecom passband · soft line compression',
  },
  {
    id: 'megaphone',
    label: 'Megaphone',
    description: 'Focused horn resonance at 1.25kHz · overdrive · short slapback',
  },
];

export function getAudioEffectPreset(mode: AudioEffectMode): AudioEffectPreset {
  return AUDIO_EFFECT_PRESETS.find((p) => p.id === mode) ?? AUDIO_EFFECT_PRESETS[0];
}

export interface AudioModulationChain {
  input: GainNode;
  output: GainNode;
  setEffect: (mode: AudioEffectMode, mixPercent: number) => void;
  dispose: () => void;
}

function createDistortionCurve(drive: number): Float32Array<ArrayBuffer> {
  const samples = 2048;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  const k = Math.max(0.1, drive);
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

function createStadiumImpulseResponse(ctx: AudioContext): AudioBuffer {
  const duration = 2.6;
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * duration);
  const impulse = ctx.createBuffer(2, length, sampleRate);

  const preDelaySamples = Math.floor(0.022 * sampleRate);
  const echo1Sample = Math.floor(0.068 * sampleRate);
  const echo2Sample = Math.floor(0.138 * sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let lpState = 0;
    for (let i = preDelaySamples; i < length; i++) {
      const t = (i - preDelaySamples) / length;
      const decay = Math.pow(1 - t, 3.1);
      const white = Math.random() * 2 - 1;
      // Gentle one-pole lowpass for warm stadium air absorption
      lpState = lpState * 0.68 + white * 0.32;
      data[i] = lpState * decay * 0.42;
    }

    // Distinct arena early PA slapback reflections
    const stereoOffset = ch === 0 ? 0 : Math.floor(0.007 * sampleRate);
    if (echo1Sample + stereoOffset < length) {
      data[echo1Sample + stereoOffset] += 0.48;
    }
    if (echo2Sample + stereoOffset < length) {
      data[echo2Sample + stereoOffset] += 0.28;
    }
  }

  return impulse;
}

/**
 * Pure Web Audio API real-time effect matrix supporting seamless switching
 * between Studio Clean, Radio Broadcast, Stadium Reverb, Robotic Vocoder,
 * Telephone, and PA Megaphone chains with adjustable wet/dry blend.
 */
export function createAudioModulationChain(ctx: AudioContext): AudioModulationChain {
  const input = ctx.createGain();
  const output = ctx.createGain();

  const dryGain = ctx.createGain();
  const wetGain = ctx.createGain();
  dryGain.gain.value = 1;
  wetGain.gain.value = 0;

  input.connect(dryGain);
  dryGain.connect(output);
  wetGain.connect(output);

  // Branch 1: Radio / Telephone / Megaphone resonant bandpass + wave shaping
  const bandHighpass = ctx.createBiquadFilter();
  bandHighpass.type = 'highpass';
  bandHighpass.frequency.value = 340;
  bandHighpass.Q.value = 0.9;

  const bandPeak = ctx.createBiquadFilter();
  bandPeak.type = 'peaking';
  bandPeak.frequency.value = 1400;
  bandPeak.Q.value = 1.6;
  bandPeak.gain.value = 6;

  const bandLowpass = ctx.createBiquadFilter();
  bandLowpass.type = 'lowpass';
  bandLowpass.frequency.value = 3100;
  bandLowpass.Q.value = 0.85;

  const shaper = ctx.createWaveShaper();
  shaper.curve = createDistortionCurve(14);
  shaper.oversample = '2x';

  const bandTrimGain = ctx.createGain();
  bandTrimGain.gain.value = 0;

  const slapDelay = ctx.createDelay(0.15);
  slapDelay.delayTime.value = 0.036;
  const slapGain = ctx.createGain();
  slapGain.gain.value = 0;

  input.connect(bandHighpass);
  bandHighpass.connect(bandPeak);
  bandPeak.connect(shaper);
  shaper.connect(bandLowpass);
  bandLowpass.connect(bandTrimGain);
  bandLowpass.connect(slapDelay);
  slapDelay.connect(slapGain);
  slapGain.connect(wetGain);
  bandTrimGain.connect(wetGain);

  // Branch 2: Stadium Convolution Reverb
  const convolver = ctx.createConvolver();
  convolver.normalize = true;
  convolver.buffer = createStadiumImpulseResponse(ctx);

  const reverbPostTone = ctx.createBiquadFilter();
  reverbPostTone.type = 'lowpass';
  reverbPostTone.frequency.value = 4200;

  const stadiumTrimGain = ctx.createGain();
  stadiumTrimGain.gain.value = 0;

  input.connect(convolver);
  convolver.connect(reverbPostTone);
  reverbPostTone.connect(stadiumTrimGain);
  stadiumTrimGain.connect(wetGain);

  // Branch 3: Robotic Vocoder (ring-modulated carrier + metallic comb feedback)
  const vocoderHp = ctx.createBiquadFilter();
  vocoderHp.type = 'highpass';
  vocoderHp.frequency.value = 180;

  const vocoderRingGain = ctx.createGain();
  vocoderRingGain.gain.value = 0.45;

  const carrierOsc = ctx.createOscillator();
  carrierOsc.type = 'sawtooth';
  carrierOsc.frequency.value = 115;

  const carrierDepth = ctx.createGain();
  carrierDepth.gain.value = 0.72;
  carrierOsc.connect(carrierDepth);
  carrierDepth.connect(vocoderRingGain.gain);
  carrierOsc.start(0);

  const combDelay = ctx.createDelay(0.05);
  combDelay.delayTime.value = 0.011;
  const combFeedback = ctx.createGain();
  combFeedback.gain.value = 0.56;

  const vocoderTrimGain = ctx.createGain();
  vocoderTrimGain.gain.value = 0;

  input.connect(vocoderHp);
  vocoderHp.connect(vocoderRingGain);
  vocoderRingGain.connect(combDelay);
  combDelay.connect(combFeedback);
  combFeedback.connect(combDelay);

  vocoderRingGain.connect(vocoderTrimGain);
  combDelay.connect(vocoderTrimGain);
  vocoderTrimGain.connect(wetGain);

  const setEffect = (mode: AudioEffectMode, mixPercent: number) => {
    const now = ctx.currentTime;
    const wet = mode === 'bypass' ? 0 : Math.max(0, Math.min(1, mixPercent / 100));

    // Reset branch gains smoothly before enabling selected path
    bandTrimGain.gain.setTargetAtTime(0, now, 0.015);
    slapGain.gain.setTargetAtTime(0, now, 0.015);
    stadiumTrimGain.gain.setTargetAtTime(0, now, 0.015);
    vocoderTrimGain.gain.setTargetAtTime(0, now, 0.015);

    if (mode === 'bypass' || wet <= 0.005) {
      dryGain.gain.setTargetAtTime(1, now, 0.02);
      wetGain.gain.setTargetAtTime(0, now, 0.02);
      return;
    }

    if (mode === 'radio') {
      bandHighpass.frequency.setTargetAtTime(340, now, 0.02);
      bandPeak.frequency.setTargetAtTime(1550, now, 0.02);
      bandPeak.Q.setTargetAtTime(1.5, now, 0.02);
      bandPeak.gain.setTargetAtTime(6.5, now, 0.02);
      bandLowpass.frequency.setTargetAtTime(3200, now, 0.02);
      shaper.curve = createDistortionCurve(14);
      bandTrimGain.gain.setTargetAtTime(1.05, now, 0.02);
      dryGain.gain.setTargetAtTime(1 - wet, now, 0.02);
      wetGain.gain.setTargetAtTime(wet, now, 0.02);
    } else if (mode === 'telephone') {
      bandHighpass.frequency.setTargetAtTime(480, now, 0.02);
      bandPeak.frequency.setTargetAtTime(1150, now, 0.02);
      bandPeak.Q.setTargetAtTime(1.2, now, 0.02);
      bandPeak.gain.setTargetAtTime(4.5, now, 0.02);
      bandLowpass.frequency.setTargetAtTime(2350, now, 0.02);
      shaper.curve = createDistortionCurve(10);
      bandTrimGain.gain.setTargetAtTime(1.1, now, 0.02);
      dryGain.gain.setTargetAtTime(1 - wet, now, 0.02);
      wetGain.gain.setTargetAtTime(wet, now, 0.02);
    } else if (mode === 'megaphone') {
      bandHighpass.frequency.setTargetAtTime(520, now, 0.02);
      bandPeak.frequency.setTargetAtTime(1250, now, 0.02);
      bandPeak.Q.setTargetAtTime(2.6, now, 0.02);
      bandPeak.gain.setTargetAtTime(9, now, 0.02);
      bandLowpass.frequency.setTargetAtTime(2900, now, 0.02);
      shaper.curve = createDistortionCurve(32);
      bandTrimGain.gain.setTargetAtTime(0.85, now, 0.02);
      slapGain.gain.setTargetAtTime(0.28, now, 0.02);
      dryGain.gain.setTargetAtTime(1 - wet, now, 0.02);
      wetGain.gain.setTargetAtTime(wet, now, 0.02);
    } else if (mode === 'stadium') {
      // Keep direct voice strong alongside rich arena reverb reflections
      stadiumTrimGain.gain.setTargetAtTime(1.35, now, 0.02);
      dryGain.gain.setTargetAtTime(1 - wet * 0.35, now, 0.02);
      wetGain.gain.setTargetAtTime(wet, now, 0.02);
    } else if (mode === 'vocoder') {
      vocoderTrimGain.gain.setTargetAtTime(0.95, now, 0.02);
      dryGain.gain.setTargetAtTime(1 - wet * 0.88, now, 0.02);
      wetGain.gain.setTargetAtTime(wet, now, 0.02);
    }
  };

  const dispose = () => {
    try {
      carrierOsc.stop();
    } catch {
      // Already stopped
    }
    carrierOsc.disconnect();
    carrierDepth.disconnect();
    vocoderHp.disconnect();
    vocoderRingGain.disconnect();
    combDelay.disconnect();
    combFeedback.disconnect();
    vocoderTrimGain.disconnect();
    convolver.disconnect();
    reverbPostTone.disconnect();
    stadiumTrimGain.disconnect();
    bandHighpass.disconnect();
    bandPeak.disconnect();
    bandLowpass.disconnect();
    shaper.disconnect();
    bandTrimGain.disconnect();
    slapDelay.disconnect();
    slapGain.disconnect();
    dryGain.disconnect();
    wetGain.disconnect();
    input.disconnect();
    output.disconnect();
  };

  return { input, output, setEffect, dispose };
}
