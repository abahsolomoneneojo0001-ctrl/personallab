import { useEffect, useRef, useState } from 'react';
import { Activity, RotateCcw } from 'lucide-react';

export type VisualizerMode = 'spectrum' | 'mirror' | 'curve';
export type AcousticBandFocus = 'full' | 'fundamental' | 'formants' | 'sibilance';

interface FrequencySpectrumVisualizerProps {
  bins: Uint8Array | null;
  isActive: boolean;
  energy: number;
  rmsDb: string;
  sampleRate: number;
  bandFocus: AcousticBandFocus;
  onBandFocusChange: (band: AcousticBandFocus) => void;
}

const BAR_COUNT = 32;

const BAND_LABELS: Array<{ id: AcousticBandFocus; label: string; range: string }> = [
  { id: 'full', label: 'Full Range', range: '20 Hz – 12 kHz' },
  { id: 'fundamental', label: 'Fundamentals', range: '< 350 Hz' },
  { id: 'formants', label: 'Formants', range: '350 Hz – 3 kHz' },
  { id: 'sibilance', label: 'Air & Edge', range: '> 3 kHz' },
];

function binIndexToFreqRange(barIdx: number, barCount: number, sampleRate: number): [number, number] {
  const maxFreq = Math.min(sampleRate / 2, 11000);
  const minFreq = 60;
  // Slightly logarithmic distribution to emphasize speech fundamentals & formants
  const t0 = barIdx / barCount;
  const t1 = (barIdx + 1) / barCount;
  const f0 = Math.round(minFreq * Math.pow(maxFreq / minFreq, t0));
  const f1 = Math.round(minFreq * Math.pow(maxFreq / minFreq, t1));
  return [f0, f1];
}

function classifyFrequency(hz: number): AcousticBandFocus {
  if (hz < 350) return 'fundamental';
  if (hz <= 3000) return 'formants';
  return 'sibilance';
}

export function FrequencySpectrumVisualizer({
  bins,
  isActive,
  energy,
  rmsDb,
  sampleRate,
  bandFocus,
  onBandFocusChange,
}: FrequencySpectrumVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const peakHoldRef = useRef<Float32Array>(new Float32Array(BAR_COUNT));
  const smoothLevelsRef = useRef<Float32Array>(new Float32Array(BAR_COUNT));

  const [mode, setMode] = useState<VisualizerMode>('spectrum');
  const [peakHoldEnabled, setPeakHoldEnabled] = useState(true);
  const [hoveredBar, setHoveredBar] = useState<number | null>(null);
  const [peakHz, setPeakHz] = useState<number>(0);

  const modeRef = useRef(mode);
  modeRef.current = mode;
  const peakEnabledRef = useRef(peakHoldEnabled);
  peakEnabledRef.current = peakHoldEnabled;
  const hoveredRef = useRef(hoveredBar);
  hoveredRef.current = hoveredBar;
  const bandFocusRef = useRef(bandFocus);
  bandFocusRef.current = bandFocus;
  const binsRef = useRef(bins);
  binsRef.current = bins;
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const energyRef = useRef(energy);
  energyRef.current = energy;
  const sampleRateRef = useRef(sampleRate);
  sampleRateRef.current = sampleRate;

  const resetPeaks = () => {
    peakHoldRef.current.fill(0);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let rafId = 0;

    const draw = (now: number) => {
      const parent = canvas.parentElement;
      const cssW = parent ? parent.clientWidth : 600;
      const cssH = 112;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);

      // Background
      ctx.fillStyle = '#070d19';
      ctx.fillRect(0, 0, cssW, cssH);

      // Subtle dB horizontal gridlines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
      ctx.lineWidth = 1;
      for (const frac of [0.25, 0.5, 0.75]) {
        const y = Math.round(cssH * frac) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(cssW, y);
        ctx.stroke();
      }

      const liveBins = binsRef.current;
      const active = isActiveRef.current;
      const liveEnergy = energyRef.current;
      const sr = sampleRateRef.current || 48000;
      const nyquist = sr / 2;
      const focus = bandFocusRef.current;

      const padX = 10;
      const usableW = Math.max(100, cssW - padX * 2);
      const stepW = usableW / BAR_COUNT;
      const barW = Math.max(3, stepW - 3);

      let maxVal = 0;
      let maxBarIdx = 0;

      // Update smoothed spectrum levels & peak hold
      for (let i = 0; i < BAR_COUNT; i++) {
        const [f0, f1] = binIndexToFreqRange(i, BAR_COUNT, sr);
        const midHz = (f0 + f1) * 0.5;
        let target = 0.03;

        if (active && liveBins && liveBins.length > 0) {
          const binStart = Math.max(0, Math.floor((f0 / nyquist) * liveBins.length));
          const binEnd = Math.min(liveBins.length - 1, Math.max(binStart, Math.ceil((f1 / nyquist) * liveBins.length)));
          let sum = 0;
          for (let b = binStart; b <= binEnd; b++) {
            sum += liveBins[b];
          }
          const avg = sum / Math.max(1, binEnd - binStart + 1) / 255;
          target = Math.min(1, avg * (1 + liveEnergy * 0.45));
        } else if (active && liveEnergy > 0.01) {
          // Live Audio energy-driven harmonic envelope when Web Audio stream isn't element-bound
          const t = now * 0.008;
          const formant1 = Math.exp(-Math.pow((i - 8) / 5.5, 2));
          const formant2 = 0.72 * Math.exp(-Math.pow((i - 17) / 6.5, 2));
          const wave = 0.65 + 0.35 * Math.sin(t + i * 0.55);
          target = Math.min(1, liveEnergy * (0.25 + formant1 + formant2) * wave * 1.15);
        }

        const prev = smoothLevelsRef.current[i];
        const next = target > prev ? prev + (target - prev) * 0.48 : prev + (target - prev) * 0.18;
        smoothLevelsRef.current[i] = next;

        if (next > maxVal) {
          maxVal = next;
          maxBarIdx = i;
        }

        if (peakEnabledRef.current) {
          if (next >= peakHoldRef.current[i]) {
            peakHoldRef.current[i] = next;
          } else {
            peakHoldRef.current[i] = Math.max(0, peakHoldRef.current[i] - 0.005);
          }
        } else {
          peakHoldRef.current[i] = 0;
        }

        // Highlight inactive band attenuation when focused
        const barBand = classifyFrequency(midHz);
        const inFocus = focus === 'full' || focus === barBand;
        if (inFocus && focus !== 'full') {
          ctx.fillStyle = 'rgba(14, 165, 233, 0.06)';
          ctx.fillRect(padX + i * stepW, 0, stepW, cssH);
        }
      }

      if (active && maxVal > 0.06) {
        const [f0, f1] = binIndexToFreqRange(maxBarIdx, BAR_COUNT, sr);
        const nextPeak = Math.round((f0 + f1) * 0.5);
        setPeakHz((prev) => (Math.abs(prev - nextPeak) > 25 ? nextPeak : prev));
      } else if (!active) {
        setPeakHz(0);
      }

      // Vertical band boundary markers (350 Hz & 3 kHz)
      for (let i = 1; i < BAR_COUNT; i++) {
        const [f0] = binIndexToFreqRange(i, BAR_COUNT, sr);
        const [prevF0] = binIndexToFreqRange(i - 1, BAR_COUNT, sr);
        if ((prevF0 < 350 && f0 >= 350) || (prevF0 < 3000 && f0 >= 3000)) {
          const mx = Math.round(padX + i * stepW) + 0.5;
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(mx, 0);
          ctx.lineTo(mx, cssH);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      const drawMode = modeRef.current;
      const hoverIdx = hoveredRef.current;

      if (drawMode === 'curve') {
        const grad = ctx.createLinearGradient(0, 8, 0, cssH);
        grad.addColorStop(0, `rgba(56, 189, 248, ${0.42 + liveEnergy * 0.3})`);
        grad.addColorStop(1, 'rgba(14, 165, 233, 0.02)');

        ctx.beginPath();
        ctx.moveTo(padX, cssH - 8);
        for (let i = 0; i < BAR_COUNT; i++) {
          const x = padX + i * stepW + barW * 0.5;
          const lvl = smoothLevelsRef.current[i];
          const y = cssH - 10 - lvl * (cssH - 22);
          if (i === 0) {
            ctx.lineTo(x, y);
          } else {
            const prevX = padX + (i - 1) * stepW + barW * 0.5;
            const prevY = cssH - 10 - smoothLevelsRef.current[i - 1] * (cssH - 22);
            const cx = (prevX + x) * 0.5;
            ctx.quadraticCurveTo(prevX, prevY, cx, (prevY + y) * 0.5);
          }
        }
        const lastX = padX + (BAR_COUNT - 1) * stepW + barW * 0.5;
        ctx.lineTo(lastX, cssH - 8);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.beginPath();
        for (let i = 0; i < BAR_COUNT; i++) {
          const x = padX + i * stepW + barW * 0.5;
          const y = cssH - 10 - smoothLevelsRef.current[i] * (cssH - 22);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = liveEnergy > 0.55 ? '#fbbf24' : '#38bdf8';
        ctx.lineWidth = 2;
        ctx.stroke();

        if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < BAR_COUNT) {
          const hx = padX + hoverIdx * stepW + barW * 0.5;
          const hy = cssH - 10 - smoothLevelsRef.current[hoverIdx] * (cssH - 22);
          ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(hx, 4);
          ctx.lineTo(hx, cssH - 4);
          ctx.stroke();

          ctx.fillStyle = '#f8fafc';
          ctx.beginPath();
          ctx.arc(hx, hy, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        for (let i = 0; i < BAR_COUNT; i++) {
          const [f0, f1] = binIndexToFreqRange(i, BAR_COUNT, sr);
          const barBand = classifyFrequency((f0 + f1) * 0.5);
          const inFocus = focus === 'full' || focus === barBand;
          const lvl = smoothLevelsRef.current[i];
          const x = padX + i * stepW;
          const isHover = hoverIdx === i;

          const baseAlpha = inFocus ? 0.92 : 0.28;
          const barColor = isHover
            ? '#f8fafc'
            : lvl > 0.72
              ? `rgba(245, 158, 11, ${baseAlpha})`
              : lvl > 0.35
                ? `rgba(56, 189, 248, ${baseAlpha})`
                : `rgba(14, 165, 233, ${Math.max(0.25, baseAlpha * 0.78)})`;

          if (drawMode === 'mirror') {
            const halfMax = (cssH - 18) * 0.5;
            const h = Math.max(2, lvl * halfMax);
            const midY = cssH * 0.5;
            ctx.fillStyle = barColor;
            ctx.fillRect(x, midY - h, barW, h * 2);
          } else {
            const barH = Math.max(3, lvl * (cssH - 20));
            const y = cssH - 8 - barH;
            ctx.fillStyle = barColor;
            ctx.fillRect(x, y, barW, barH);

            if (peakEnabledRef.current && peakHoldRef.current[i] > 0.04) {
              const peakY = cssH - 8 - peakHoldRef.current[i] * (cssH - 20);
              ctx.fillStyle = isHover ? '#ffffff' : 'rgba(226, 232, 240, 0.85)';
              ctx.fillRect(x, Math.max(4, peakY - 2), barW, 2);
            }
          }
        }
      }

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const getBarFromPointer = (clientX: number): number | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const padX = 10;
    const usableW = Math.max(100, rect.width - padX * 2);
    const relX = clientX - rect.left - padX;
    if (relX < 0 || relX > usableW) return null;
    return Math.min(BAR_COUNT - 1, Math.max(0, Math.floor((relX / usableW) * BAR_COUNT)));
  };

  const hoveredInfo = (() => {
    if (hoveredBar === null) return null;
    const [f0, f1] = binIndexToFreqRange(hoveredBar, BAR_COUNT, sampleRate || 48000);
    const mid = (f0 + f1) * 0.5;
    const band = classifyFrequency(mid);
    const pct = Math.round(smoothLevelsRef.current[hoveredBar] * 100);
    const bandName =
      band === 'fundamental' ? 'Fundamental' : band === 'formants' ? 'Formant' : 'Sibilance';
    return { f0, f1, band, bandName, pct };
  })();

  return (
    <div className="bg-slate-950 border-t border-slate-800 px-5 py-3.5 text-slate-200 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-slate-300">
          <Activity className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
          <span className="font-sans font-medium text-slate-100">Frequency Spectrum</span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span>Energy {Math.round(energy * 100)}%</span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span>RMS {rmsDb} dB</span>
          {peakHz > 0 && (
            <>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className="text-sky-300">Peak {peakHz} Hz</span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-900 border border-slate-800">
            {(
              [
                { id: 'spectrum', label: 'Bars' },
                { id: 'mirror', label: 'Mirror' },
                { id: 'curve', label: 'Curve' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setMode(item.id)}
                className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === item.id
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setPeakHoldEnabled((v) => !v)}
            className={`px-2.5 py-1 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              peakHoldEnabled
                ? 'bg-slate-800 border-slate-700 text-sky-300'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            Peak Hold {peakHoldEnabled ? 'On' : 'Off'}
          </button>

          {peakHoldEnabled && (
            <button
              type="button"
              onClick={resetPeaks}
              title="Reset peak markers"
              aria-label="Reset spectrum peak markers"
              className="p-1.5 rounded-md bg-slate-900 border border-slate-800 text-slate-400 hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="relative rounded-lg overflow-hidden bg-[#070d19]">
        <canvas
          ref={canvasRef}
          onMouseMove={(e) => setHoveredBar(getBarFromPointer(e.clientX))}
          onMouseLeave={() => setHoveredBar(null)}
          onClick={(e) => {
            const idx = getBarFromPointer(e.clientX);
            if (idx === null) return;
            const [f0, f1] = binIndexToFreqRange(idx, BAR_COUNT, sampleRate || 48000);
            const band = classifyFrequency((f0 + f1) * 0.5);
            onBandFocusChange(bandFocus === band ? 'full' : band);
          }}
          aria-label="Interactive real-time voice frequency spectrum visualizer. Click any frequency band to isolate it."
          className="w-full h-28 block cursor-crosshair"
        />

        <div className="px-2.5 py-1.5 bg-slate-900/90 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            {BAND_LABELS.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => onBandFocusChange(b.id)}
                className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  bandFocus === b.id
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>

          <div className="font-mono tabular-nums text-slate-400 truncate">
            {hoveredInfo
              ? `${hoveredInfo.f0}–${hoveredInfo.f1} Hz · ${hoveredInfo.bandName} · ${hoveredInfo.pct}%`
              : 'Hover to inspect Hz · Click band to solo acoustic range'}
          </div>
        </div>
      </div>
    </div>
  );
}
