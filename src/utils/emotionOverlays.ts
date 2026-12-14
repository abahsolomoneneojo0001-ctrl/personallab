export type EmotionOverlayId =
  | 'neutral'
  | 'joy'
  | 'surprise'
  | 'skepticism'
  | 'empathy'
  | 'urgency';

export interface EmotionPreset {
  id: EmotionOverlayId;
  label: string;
  cueSummary: string;
  brightnessDelta: number;
  contrastDelta: number;
  saturateDelta: number;
  sepiaTarget: number;
  hueRotateDeg: number;
  scaleBias: number;
  translateYBias: number;
  tiltBiasDeg: number;
  energyGain: number;
  rimColorRgba: [number, number, number];
  rimAlpha: number;
  vignetteAlpha: number;
  accentHex: string;
}

export const EMOTION_PRESETS: EmotionPreset[] = [
  {
    id: 'neutral',
    label: 'Neutral',
    cueSummary: 'Unmodified baseline portrait framing',
    brightnessDelta: 0,
    contrastDelta: 0,
    saturateDelta: 0,
    sepiaTarget: 0,
    hueRotateDeg: 0,
    scaleBias: 0,
    translateYBias: 0,
    tiltBiasDeg: 0,
    energyGain: 1,
    rimColorRgba: [56, 189, 248],
    rimAlpha: 0,
    vignetteAlpha: 0,
    accentHex: '#94a3b8',
  },
  {
    id: 'joy',
    label: 'Joy',
    cueSummary: 'Warm radiant grade · buoyant lift · smile aperture cue',
    brightnessDelta: 0.08,
    contrastDelta: 0.05,
    saturateDelta: 0.26,
    sepiaTarget: 0.09,
    hueRotateDeg: -4,
    scaleBias: 0.018,
    translateYBias: -3.5,
    tiltBiasDeg: -0.9,
    energyGain: 1.25,
    rimColorRgba: [245, 158, 11],
    rimAlpha: 0.28,
    vignetteAlpha: 0.14,
    accentHex: '#f59e0b',
  },
  {
    id: 'surprise',
    label: 'Surprise',
    cueSummary: 'High clarity exposure · focal widen · raised brow arcs',
    brightnessDelta: 0.11,
    contrastDelta: 0.14,
    saturateDelta: 0.08,
    sepiaTarget: 0,
    hueRotateDeg: 4,
    scaleBias: 0.036,
    translateYBias: -5,
    tiltBiasDeg: 0.6,
    energyGain: 1.45,
    rimColorRgba: [56, 189, 248],
    rimAlpha: 0.3,
    vignetteAlpha: 0.18,
    accentHex: '#38bdf8',
  },
  {
    id: 'skepticism',
    label: 'Skepticism',
    cueSummary: 'Cool analytical contrast · asymmetric tilt · angled brow line',
    brightnessDelta: -0.05,
    contrastDelta: 0.18,
    saturateDelta: -0.22,
    sepiaTarget: 0,
    hueRotateDeg: -10,
    scaleBias: 0.01,
    translateYBias: 1.5,
    tiltBiasDeg: 2.5,
    energyGain: 0.9,
    rimColorRgba: [99, 102, 241],
    rimAlpha: 0.26,
    vignetteAlpha: 0.34,
    accentHex: '#818cf8',
  },
  {
    id: 'empathy',
    label: 'Empathy',
    cueSummary: 'Soft warm-rose tone · attentive lean · balanced gaze framing',
    brightnessDelta: 0.04,
    contrastDelta: -0.02,
    saturateDelta: 0.12,
    sepiaTarget: 0.12,
    hueRotateDeg: -6,
    scaleBias: 0.022,
    translateYBias: 2,
    tiltBiasDeg: -1.6,
    energyGain: 1.05,
    rimColorRgba: [244, 114, 182],
    rimAlpha: 0.24,
    vignetteAlpha: 0.18,
    accentHex: '#f472b6',
  },
  {
    id: 'urgency',
    label: 'Urgency',
    cueSummary: 'Dramatic contrast · tight center push · emphatic brow chevron',
    brightnessDelta: 0.02,
    contrastDelta: 0.24,
    saturateDelta: 0.2,
    sepiaTarget: 0.04,
    hueRotateDeg: -8,
    scaleBias: 0.03,
    translateYBias: -1.5,
    tiltBiasDeg: 1.2,
    energyGain: 1.5,
    rimColorRgba: [249, 115, 22],
    rimAlpha: 0.3,
    vignetteAlpha: 0.32,
    accentHex: '#fb923c',
  },
];

export function getEmotionPreset(id: EmotionOverlayId): EmotionPreset {
  return EMOTION_PRESETS.find((p) => p.id === id) ?? EMOTION_PRESETS[0];
}

export interface ComputedEmotionTransform {
  preset: EmotionPreset;
  strength: number;
  cssFilter: string;
  scaleBias: number;
  translateYBias: number;
  tiltBiasDeg: number;
  energyGain: number;
}

export function computeEmotionFilterState(
  emotionId: EmotionOverlayId,
  intensityPercent: number,
  speechEnergy: number
): ComputedEmotionTransform {
  const preset = getEmotionPreset(emotionId);
  const strength = emotionId === 'neutral' ? 0 : Math.max(0, Math.min(1, intensityPercent / 100));

  if (strength === 0) {
    return {
      preset,
      strength: 0,
      cssFilter: 'none',
      scaleBias: 0,
      translateYBias: 0,
      tiltBiasDeg: 0,
      energyGain: 1,
    };
  }

  // Subtle dynamic boost during speech modulation
  const dynamicBoost = 1 + speechEnergy * 0.22;
  const brightness = 1 + preset.brightnessDelta * strength;
  const contrast = 1 + preset.contrastDelta * strength;
  const saturate = 1 + preset.saturateDelta * strength;
  const sepia = Math.max(0, preset.sepiaTarget * strength);
  const hue = preset.hueRotateDeg * strength;

  const cssFilter = [
    `brightness(${brightness.toFixed(3)})`,
    `contrast(${contrast.toFixed(3)})`,
    `saturate(${saturate.toFixed(3)})`,
    ...(sepia > 0.005 ? [`sepia(${sepia.toFixed(3)})`] : []),
    ...(Math.abs(hue) > 0.2 ? [`hue-rotate(${hue.toFixed(1)}deg)`] : []),
  ].join(' ');

  return {
    preset,
    strength,
    cssFilter,
    scaleBias: preset.scaleBias * strength * dynamicBoost,
    translateYBias: preset.translateYBias * strength,
    tiltBiasDeg: preset.tiltBiasDeg * strength,
    energyGain: 1 + (preset.energyGain - 1) * strength,
  };
}
