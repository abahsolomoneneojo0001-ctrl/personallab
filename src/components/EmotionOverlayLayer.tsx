import { getEmotionPreset, type EmotionOverlayId } from '../utils/emotionOverlays';

interface EmotionOverlayLayerProps {
  emotion: EmotionOverlayId;
  intensityPercent: number;
  energy: number;
  showVectors: boolean;
}

export function EmotionOverlayLayer({
  emotion,
  intensityPercent,
  energy,
  showVectors,
}: EmotionOverlayLayerProps) {
  if (emotion === 'neutral' || intensityPercent <= 0) {
    return null;
  }

  const preset = getEmotionPreset(emotion);
  const strength = Math.max(0, Math.min(1, intensityPercent / 100));
  const [r, g, b] = preset.rimColorRgba;
  const rimAlpha = Math.min(0.45, preset.rimAlpha * strength * (1 + energy * 0.25));
  const vignetteAlpha = Math.min(0.45, preset.vignetteAlpha * strength);
  const vectorOpacity = Math.min(0.85, 0.35 + strength * 0.45);
  const liftOffset = energy * 6 * strength;
  const apertureRadius = 8 + energy * 10 * strength;

  const radialOverlay =
    emotion === 'skepticism'
      ? `radial-gradient(circle at 36% 32%, transparent 32%, rgba(${r}, ${g}, ${b}, ${rimAlpha.toFixed(3)}) 78%, rgba(2, 6, 23, ${vignetteAlpha.toFixed(3)}) 100%)`
      : `radial-gradient(circle at 50% 34%, rgba(${r}, ${g}, ${b}, ${(rimAlpha * 0.32).toFixed(3)}) 0%, transparent 46%, rgba(${r}, ${g}, ${b}, ${rimAlpha.toFixed(3)}) 84%, rgba(2, 6, 23, ${vignetteAlpha.toFixed(3)}) 100%)`;

  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      {/* Optical atmospheric tint & rim vignette */}
      <div
        className="absolute inset-0 transition-opacity duration-200"
        style={{ backgroundImage: radialOverlay }}
      />

      {/* Synthetic expression landmark cue vectors */}
      {showVectors && (
        <svg
          viewBox="0 0 400 250"
          preserveAspectRatio="xMidYMid slice"
          className="absolute inset-0 w-full h-full"
          style={{ opacity: vectorOpacity }}
        >
          {/* Upper framing corner brackets calibrated toward portrait face region */}
          <g stroke={preset.accentHex} strokeWidth="1.2" fill="none" strokeOpacity="0.6">
            <path d="M 118 42 L 118 28 L 134 28" />
            <path d="M 282 42 L 282 28 L 266 28" />
            <path d="M 118 176 L 118 190 L 134 190" />
            <path d="M 282 176 L 282 190 L 266 190" />
          </g>

          {/* Emotion-specific facial expression inflection guides */}
          {emotion === 'joy' && (
            <g stroke={preset.accentHex} fill="none" strokeLinecap="round">
              {/* Lifted soft brow arcs */}
              <path
                d={`M 152 ${76 - liftOffset * 0.4} Q 170 ${66 - liftOffset * 0.6} 188 ${74 - liftOffset * 0.3}`}
                strokeWidth="1.6"
              />
              <path
                d={`M 212 ${74 - liftOffset * 0.3} Q 230 ${66 - liftOffset * 0.6} 248 ${76 - liftOffset * 0.4}`}
                strokeWidth="1.6"
              />
              {/* Cheek lift / upbeat smile curve */}
              <path
                d={`M 172 ${134 - liftOffset * 0.2} Q 200 ${152 + energy * 8} 228 ${134 - liftOffset * 0.2}`}
                strokeWidth="1.8"
              />
            </g>
          )}

          {emotion === 'surprise' && (
            <g stroke={preset.accentHex} fill="none" strokeLinecap="round">
              {/* High raised eyebrow arches */}
              <path
                d={`M 150 ${72 - liftOffset * 0.8} Q 170 ${54 - liftOffset} 190 ${70 - liftOffset * 0.7}`}
                strokeWidth="1.7"
              />
              <path
                d={`M 210 ${70 - liftOffset * 0.7} Q 230 ${54 - liftOffset} 250 ${72 - liftOffset * 0.8}`}
                strokeWidth="1.7"
              />
              {/* Expanded ocular aperture markers */}
              <circle cx="172" cy="90" r={6 + energy * 3} strokeWidth="1.2" strokeDasharray="3 2" />
              <circle cx="228" cy="90" r={6 + energy * 3} strokeWidth="1.2" strokeDasharray="3 2" />
              {/* Open vowel resonance ring */}
              <ellipse cx="200" cy="142" rx={8 + energy * 4} ry={apertureRadius * 0.75} strokeWidth="1.5" />
            </g>
          )}

          {emotion === 'skepticism' && (
            <g stroke={preset.accentHex} fill="none" strokeLinecap="round">
              {/* Asymmetric brow vector: left raised, right lowered & angled */}
              <path
                d={`M 152 ${73 - liftOffset * 0.5} Q 170 ${62 - liftOffset * 0.6} 189 72`}
                strokeWidth="1.7"
              />
              <path d="M 211 78 L 248 73" strokeWidth="1.8" />
              {/* Lateral glance vector & compressed neutral mouth line */}
              <line x1="164" y1="92" x2="182" y2="92" strokeWidth="1.4" />
              <line x1="220" y1="92" x2="238" y2="92" strokeWidth="1.4" />
              <path
                d={`M 180 140 Q 202 ${138 - energy * 3} 222 135`}
                strokeWidth="1.6"
              />
            </g>
          )}

          {emotion === 'empathy' && (
            <g stroke={preset.accentHex} fill="none" strokeLinecap="round">
              {/* Gentle sympathetic brow slope */}
              <path
                d={`M 152 78 Q 170 ${70 - liftOffset * 0.3} 188 73`}
                strokeWidth="1.6"
              />
              <path
                d={`M 212 73 Q 230 ${70 - liftOffset * 0.3} 248 78`}
                strokeWidth="1.6"
              />
              {/* Soft attentive eye crescents & warm cadence arc */}
              <path d="M 164 93 Q 174 88 184 93" strokeWidth="1.3" />
              <path d="M 216 93 Q 226 88 236 93" strokeWidth="1.3" />
              <path
                d={`M 178 139 Q 200 ${146 + energy * 4} 222 139`}
                strokeWidth="1.5"
              />
            </g>
          )}

          {emotion === 'urgency' && (
            <g stroke={preset.accentHex} fill="none" strokeLinecap="round">
              {/* Focused angled brow chevrons */}
              <path d={`M 150 72 L 188 ${80 + liftOffset * 0.25}`} strokeWidth="1.9" />
              <path d={`M 250 72 L 212 ${80 + liftOffset * 0.25}`} strokeWidth="1.9" />
              {/* Center focus crosshair */}
              <line x1="200" y1="68" x2="200" y2="82" strokeWidth="1.1" strokeOpacity="0.65" />
              {/* Emphatic jaw/mouth cadence bar */}
              <rect
                x="182"
                y={136 - energy * 2}
                width="36"
                height={Math.max(4, 5 + energy * 12)}
                rx="3"
                strokeWidth="1.5"
              />
            </g>
          )}
        </svg>
      )}

      {/* Unboxed quiet top-left expression telemetry readout */}
      <div className="absolute top-3.5 left-4 font-mono text-xs text-slate-100/90 tabular-nums drop-shadow">
        Filter · {preset.label} · {intensityPercent}%
      </div>
    </div>
  );
}
