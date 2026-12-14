import { useEffect, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Volume2, Loader2, ShieldAlert, Download, Film, Square, Eye, EyeOff } from 'lucide-react';
import type { PersonaProfile } from '../types/persona';
import { createPitchShifterChain, type PitchShifterChain } from '../utils/pitchShifter';
import {
  AUDIO_EFFECT_PRESETS,
  createAudioModulationChain,
  getAudioEffectPreset,
  type AudioEffectMode,
  type AudioModulationChain,
} from '../utils/audioModulation';
import { downloadBase64Media, downloadBlob, downloadMediaFromUrl, slugifyFilename } from '../utils/media';
import {
  EMOTION_PRESETS,
  computeEmotionFilterState,
  type EmotionOverlayId,
} from '../utils/emotionOverlays';
import { EmotionOverlayLayer } from './EmotionOverlayLayer';
import {
  FrequencySpectrumVisualizer,
  type AcousticBandFocus,
} from './FrequencySpectrumVisualizer';

interface AvatarStageProps {
  profile: PersonaProfile;
  activeSpeechText: string;
  activeAudioBase64: string | null;
  activeAudioMimeType: string;
  isSynthesizingSpeech: boolean;
  externalSpeaking?: boolean;
  externalEnergy?: number;
  onSpeakingStateChange: (isSpeaking: boolean, energy: number) => void;
  onReplayCurrent: () => void;
}

function applyBandFilter(
  filter: BiquadFilterNode,
  band: AcousticBandFocus,
  now: number
) {
  if (band === 'full') {
    filter.type = 'allpass';
    filter.frequency.setTargetAtTime(1000, now, 0.02);
    filter.Q.setTargetAtTime(0.7, now, 0.02);
  } else if (band === 'fundamental') {
    filter.type = 'lowpass';
    filter.frequency.setTargetAtTime(350, now, 0.02);
    filter.Q.setTargetAtTime(0.85, now, 0.02);
  } else if (band === 'formants') {
    filter.type = 'bandpass';
    filter.frequency.setTargetAtTime(1150, now, 0.02);
    filter.Q.setTargetAtTime(0.75, now, 0.02);
  } else {
    filter.type = 'highpass';
    filter.frequency.setTargetAtTime(3000, now, 0.02);
    filter.Q.setTargetAtTime(0.85, now, 0.02);
  }
}

export function AvatarStage({
  profile,
  activeSpeechText,
  activeAudioBase64,
  activeAudioMimeType,
  isSynthesizingSpeech,
  externalSpeaking = false,
  externalEnergy = 0,
  onSpeakingStateChange,
  onReplayCurrent,
}: AvatarStageProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [pitchSemitones, setPitchSemitones] = useState<number>(0);
  const [motionIntensity, setMotionIntensity] = useState<number>(75);
  const [bandFocus, setBandFocus] = useState<AcousticBandFocus>('full');
  const [audioEffect, setAudioEffect] = useState<AudioEffectMode>('bypass');
  const [effectMix, setEffectMix] = useState<number>(75);
  const [emotion, setEmotion] = useState<EmotionOverlayId>('neutral');
  const [emotionIntensity, setEmotionIntensity] = useState<number>(75);
  const [showEmotionVectors, setShowEmotionVectors] = useState<boolean>(true);
  const [energy, setEnergy] = useState<number>(0);
  const [rmsDb, setRmsDb] = useState<string>('-60.0');
  const [sampleRate, setSampleRate] = useState<number>(48000);
  const [imageError, setImageError] = useState(false);
  const [isExportingVideo, setIsExportingVideo] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const portraitImgRef = useRef<HTMLImageElement | null>(null);
  const sourceVideoRef = useRef<HTMLVideoElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const mediaStreamDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const pitchShifterRef = useRef<PitchShifterChain | null>(null);
  const modulationChainRef = useRef<AudioModulationChain | null>(null);
  const bandFilterRef = useRef<BiquadFilterNode | null>(null);
  const freqBinsRef = useRef<Uint8Array | null>(null);
  const videoRecorderRef = useRef<MediaRecorder | null>(null);
  const exportDrawRafRef = useRef<number | null>(null);

  const energyRef = useRef(energy);
  energyRef.current = energy;
  const motionIntensityRef = useRef(motionIntensity);
  motionIntensityRef.current = motionIntensity;
  const pitchSemitonesRef = useRef(pitchSemitones);
  pitchSemitonesRef.current = pitchSemitones;
  const bandFocusRef = useRef(bandFocus);
  bandFocusRef.current = bandFocus;
  const audioEffectRef = useRef(audioEffect);
  audioEffectRef.current = audioEffect;
  const effectMixRef = useRef(effectMix);
  effectMixRef.current = effectMix;
  const emotionRef = useRef(emotion);
  emotionRef.current = emotion;
  const emotionIntensityRef = useRef(emotionIntensity);
  emotionIntensityRef.current = emotionIntensity;
  const rafRef = useRef<number | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const onSpeakingRef = useRef(onSpeakingStateChange);
  onSpeakingRef.current = onSpeakingStateChange;

  const stopMeterLoop = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  useEffect(() => {
    setImageError(false);
  }, [profile.portraitSrc]);

  useEffect(() => {
    const audioEl = audioRef.current;
    if (!audioEl || !activeAudioBase64) {
      return;
    }

    stopMeterLoop();
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }

    const byteChars = atob(activeAudioBase64);
    const byteArray = new Uint8Array(byteChars.length);
    for (let i = 0; i < byteChars.length; i++) {
      byteArray[i] = byteChars.charCodeAt(i);
    }
    const blob = new Blob([byteArray], { type: activeAudioMimeType || 'audio/wav' });
    const url = URL.createObjectURL(blob);
    objectUrlRef.current = url;

    audioEl.src = url;
    audioEl.preservesPitch = true;
    audioEl.playbackRate = playbackSpeed;

    const startAnalysisLoop = () => {
      try {
        if (!audioCtxRef.current) {
          const Ctx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          audioCtxRef.current = new Ctx();
          setSampleRate(audioCtxRef.current.sampleRate);
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') {
          void ctx.resume();
        }
        if (!sourceNodeRef.current) {
          sourceNodeRef.current = ctx.createMediaElementSource(audioEl);
          pitchShifterRef.current = createPitchShifterChain(ctx);
          pitchShifterRef.current.setPitchSemitones(pitchSemitonesRef.current);

          modulationChainRef.current = createAudioModulationChain(ctx);
          modulationChainRef.current.setEffect(audioEffectRef.current, effectMixRef.current);

          bandFilterRef.current = ctx.createBiquadFilter();
          applyBandFilter(bandFilterRef.current, bandFocusRef.current, ctx.currentTime);

          analyserRef.current = ctx.createAnalyser();
          analyserRef.current.fftSize = 256;
          analyserRef.current.smoothingTimeConstant = 0.72;
          freqBinsRef.current = new Uint8Array(analyserRef.current.frequencyBinCount);
          mediaStreamDestRef.current = ctx.createMediaStreamDestination();

          sourceNodeRef.current.connect(pitchShifterRef.current.input);
          pitchShifterRef.current.output.connect(modulationChainRef.current.input);
          modulationChainRef.current.output.connect(bandFilterRef.current);
          bandFilterRef.current.connect(analyserRef.current);
          analyserRef.current.connect(ctx.destination);
          analyserRef.current.connect(mediaStreamDestRef.current);
        }

        const analyser = analyserRef.current!;
        if (!freqBinsRef.current || freqBinsRef.current.length !== analyser.frequencyBinCount) {
          freqBinsRef.current = new Uint8Array(analyser.frequencyBinCount);
        }
        const freqData = freqBinsRef.current;

        const tick = () => {
          if (!audioEl || audioEl.paused || audioEl.ended) {
            freqData.fill(0);
            setEnergy(0);
            setRmsDb('-60.0');
            onSpeakingRef.current(false, 0);
            return;
          }

          analyser.getByteFrequencyData(freqData as Uint8Array<ArrayBuffer>);
          let sum = 0;
          const usableBins = Math.min(freqData.length, 64);
          for (let i = 0; i < usableBins; i++) {
            sum += freqData[i] || 0;
          }
          const avg = sum / usableBins / 255;
          const scaledEnergy = Math.min(1, avg * 2.1);
          const db = scaledEnergy > 0.002 ? (20 * Math.log10(scaledEnergy)).toFixed(1) : '-60.0';

          setEnergy(scaledEnergy);
          setRmsDb(db);
          onSpeakingRef.current(true, scaledEnergy);
          rafRef.current = requestAnimationFrame(tick);
        };

        rafRef.current = requestAnimationFrame(tick);
      } catch {
        const fallbackTick = () => {
          if (!audioEl || audioEl.paused || audioEl.ended) {
            setEnergy(0);
            onSpeakingRef.current(false, 0);
            return;
          }
          const t = performance.now() / 120;
          const val = 0.35 + 0.3 * Math.abs(Math.sin(t));
          setEnergy(val);
          onSpeakingRef.current(true, val);
          rafRef.current = requestAnimationFrame(fallbackTick);
        };
        rafRef.current = requestAnimationFrame(fallbackTick);
      }
    };

    const playPromise = audioEl.play();
    if (playPromise !== undefined) {
      playPromise
        .then(() => {
          setIsPlaying(true);
          startAnalysisLoop();
        })
        .catch(() => {
          setIsPlaying(false);
        });
    }

    return () => {
      stopMeterLoop();
    };
  }, [activeAudioBase64, activeAudioMimeType]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.preservesPitch = true;
      audioRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed]);

  useEffect(() => {
    pitchShifterRef.current?.setPitchSemitones(pitchSemitones);
  }, [pitchSemitones]);

  useEffect(() => {
    modulationChainRef.current?.setEffect(audioEffect, effectMix);
  }, [audioEffect, effectMix]);

  useEffect(() => {
    if (bandFilterRef.current && audioCtxRef.current) {
      applyBandFilter(bandFilterRef.current, bandFocus, audioCtxRef.current.currentTime);
    }
  }, [bandFocus]);

  useEffect(() => {
    return () => {
      stopMeterLoop();
      if (exportDrawRafRef.current !== null) {
        cancelAnimationFrame(exportDrawRafRef.current);
      }
      if (videoRecorderRef.current && videoRecorderRef.current.state !== 'inactive') {
        videoRecorderRef.current.stop();
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      pitchShifterRef.current?.dispose();
      pitchShifterRef.current = null;
      modulationChainRef.current?.dispose();
      modulationChainRef.current = null;
      bandFilterRef.current?.disconnect();
      bandFilterRef.current = null;
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close();
      }
    };
  }, []);

  const togglePlayPause = async () => {
    const audioEl = audioRef.current;
    if (!audioEl || !activeAudioBase64) {
      onReplayCurrent();
      return;
    }
    if (audioEl.paused) {
      if (audioCtxRef.current?.state === 'suspended') {
        await audioCtxRef.current.resume();
      }
      await audioEl.play();
      setIsPlaying(true);
    } else {
      audioEl.pause();
      setIsPlaying(false);
      setEnergy(0);
      onSpeakingRef.current(false, 0);
    }
  };

  const stopVideoExport = () => {
    if (exportDrawRafRef.current !== null) {
      cancelAnimationFrame(exportDrawRafRef.current);
      exportDrawRafRef.current = null;
    }
    if (videoRecorderRef.current && videoRecorderRef.current.state !== 'inactive') {
      videoRecorderRef.current.stop();
    }
  };

  const handleExportStageVideo = async () => {
    setExportError(null);
    if (isExportingVideo) {
      stopVideoExport();
      return;
    }
    const audioEl = audioRef.current;
    if (!audioEl || !activeAudioBase64) {
      setExportError('Generate or play voice audio first before exporting stage video.');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setExportError('Video recording is not supported in this browser.');
      return;
    }

    try {
      const canvas = document.createElement('canvas');
      canvas.width = 960;
      canvas.height = 600;
      const ctx2d = canvas.getContext('2d');
      if (!ctx2d) {
        throw new Error('Could not initialize video export canvas.');
      }

      // Ensure Web Audio pipeline is active
      audioEl.currentTime = 0;
      await audioEl.play();
      setIsPlaying(true);

      const canvasStream = canvas.captureStream(30);
      const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
      if (mediaStreamDestRef.current) {
        tracks.push(...mediaStreamDestRef.current.stream.getAudioTracks());
      }
      const combinedStream = new MediaStream(tracks);

      const mimeCandidates = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
        'video/mp4',
      ];
      const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = chosenMime
        ? new MediaRecorder(combinedStream, { mimeType: chosenMime })
        : new MediaRecorder(combinedStream);

      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        if (exportDrawRafRef.current !== null) {
          cancelAnimationFrame(exportDrawRafRef.current);
          exportDrawRafRef.current = null;
        }
        setIsExportingVideo(false);
        if (chunks.length > 0) {
          const outMime = recorder.mimeType || chosenMime || 'video/webm';
          const ext = outMime.includes('mp4') ? 'mp4' : 'webm';
          const blob = new Blob(chunks, { type: outMime });
          downloadBlob(blob, `${slugifyFilename(profile.displayName)}-stage.${ext}`);
        }
      };

      videoRecorderRef.current = recorder;
      setIsExportingVideo(true);

      const renderFrame = () => {
        const w = canvas.width;
        const h = canvas.height;
        ctx2d.fillStyle = '#0f172a';
        ctx2d.fillRect(0, 0, w, h);

        const mediaSource =
          profile.sourceMediaType === 'video' && sourceVideoRef.current
            ? sourceVideoRef.current
            : portraitImgRef.current;

        const liveE = energyRef.current;
        const emotionState = computeEmotionFilterState(
          emotionRef.current,
          emotionIntensityRef.current,
          liveE
        );

        if (mediaSource) {
          const srcW =
            mediaSource instanceof HTMLVideoElement
              ? mediaSource.videoWidth || w
              : mediaSource.naturalWidth || w;
          const srcH =
            mediaSource instanceof HTMLVideoElement
              ? mediaSource.videoHeight || h
              : mediaSource.naturalHeight || h;

          const factor = motionIntensityRef.current / 100;
          const expressiveE = liveE * emotionState.energyGain;
          const scale = 1 + expressiveE * 0.028 * factor + emotionState.scaleBias;
          const ty = -expressiveE * 5 * factor + emotionState.translateYBias;
          const tiltRad =
            ((Math.sin(expressiveE * Math.PI * 2) * 1.1 * factor + emotionState.tiltBiasDeg) *
              Math.PI) /
            180;

          const coverScale = Math.max(w / srcW, h / srcH);
          const drawW = srcW * coverScale;
          const drawH = srcH * coverScale;

          ctx2d.save();
          ctx2d.filter = emotionState.cssFilter;
          ctx2d.translate(w / 2, h / 2 + ty);
          ctx2d.rotate(tiltRad);
          ctx2d.scale(scale, scale);
          ctx2d.drawImage(mediaSource, -drawW / 2, -h / 2, drawW, drawH);
          ctx2d.restore();
          ctx2d.filter = 'none';
        }

        // Subtle atmospheric rim gradient matching selected emotion overlay
        if (emotionState.strength > 0) {
          const [r, g, b] = emotionState.preset.rimColorRgba;
          const rimAlpha = Math.min(
            0.42,
            emotionState.preset.rimAlpha * emotionState.strength * (1 + liveE * 0.2)
          );
          const vigAlpha = Math.min(0.42, emotionState.preset.vignetteAlpha * emotionState.strength);
          const rimGrad = ctx2d.createRadialGradient(w * 0.5, h * 0.34, w * 0.14, w * 0.5, h * 0.45, w * 0.72);
          rimGrad.addColorStop(0, 'rgba(0,0,0,0)');
          rimGrad.addColorStop(0.62, `rgba(${r}, ${g}, ${b}, ${rimAlpha.toFixed(3)})`);
          rimGrad.addColorStop(1, `rgba(2, 6, 23, ${vigAlpha.toFixed(3)})`);
          ctx2d.fillStyle = rimGrad;
          ctx2d.fillRect(0, 0, w, h);
        }

        const grad = ctx2d.createLinearGradient(0, h - 220, 0, h);
        grad.addColorStop(0, 'rgba(2, 6, 23, 0)');
        grad.addColorStop(0.5, 'rgba(2, 6, 23, 0.58)');
        grad.addColorStop(1, 'rgba(2, 6, 23, 0.92)');
        ctx2d.fillStyle = grad;
        ctx2d.fillRect(0, h - 220, w, 220);

        // Disclosure tag
        ctx2d.fillStyle = 'rgba(15, 23, 42, 0.88)';
        ctx2d.fillRect(w - 248, 18, 228, 30);
        ctx2d.fillStyle = '#e2e8f0';
        ctx2d.font = '600 13px sans-serif';
        ctx2d.fillText('AI Simulation · Educational Use', w - 234, 38);

        if (emotionState.strength > 0) {
          ctx2d.fillStyle = 'rgba(241, 245, 249, 0.9)';
          ctx2d.font = '500 12px monospace';
          ctx2d.fillText(
            `Filter · ${emotionState.preset.label} · ${emotionIntensityRef.current}%`,
            24,
            34
          );
        }

        // Live spectrum bars along bottom
        const bins = freqBinsRef.current;
        if (bins) {
          const barCount = 24;
          for (let i = 0; i < barCount; i++) {
            const val = (bins[Math.min(bins.length - 1, i * 2)] || 0) / 255;
            const bh = Math.max(4, val * 44);
            ctx2d.fillStyle = val > 0.7 ? '#f59e0b' : '#38bdf8';
            ctx2d.fillRect(28 + i * 10, h - 26 - bh, 6, bh);
          }
        }

        // Caption overlay
        if (activeSpeechText) {
          ctx2d.fillStyle = '#ffffff';
          ctx2d.font = '500 20px sans-serif';
          const words = activeSpeechText.split(' ');
          const lines: string[] = [];
          let current = '';
          for (const word of words) {
            const test = current ? `${current} ${word}` : word;
            if (ctx2d.measureText(test).width > w - 340) {
              lines.push(current);
              current = word;
            } else {
              current = test;
            }
          }
          if (current) lines.push(current);
          lines.slice(0, 3).forEach((ln, idx) => {
            ctx2d.fillText(ln, 290, h - 74 + idx * 26);
          });
        }

        exportDrawRafRef.current = requestAnimationFrame(renderFrame);
      };

      recorder.start(250);
      exportDrawRafRef.current = requestAnimationFrame(renderFrame);
    } catch (err) {
      setIsExportingVideo(false);
      setExportError(err instanceof Error ? err.message : 'Unable to export stage video.');
    }
  };

  const effectiveSpeaking = isPlaying || externalSpeaking;
  const effectiveEnergy = isPlaying ? energy : externalSpeaking ? externalEnergy : 0;
  const effectiveRmsDb = isPlaying
    ? rmsDb
    : effectiveEnergy > 0.002
      ? (20 * Math.log10(effectiveEnergy)).toFixed(1)
      : '-60.0';

  const intensityFactor = motionIntensity / 100;
  const emotionTransform = computeEmotionFilterState(emotion, emotionIntensity, effectiveEnergy);
  const expressiveEnergy = effectiveEnergy * emotionTransform.energyGain;
  const activeScale = 1 + expressiveEnergy * 0.028 * intensityFactor + emotionTransform.scaleBias;
  const activeTranslateY = -expressiveEnergy * 5 * intensityFactor + emotionTransform.translateYBias;
  const activeTilt =
    Math.sin(expressiveEnergy * Math.PI * 2) * 1.1 * intensityFactor + emotionTransform.tiltBiasDeg;

  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col">
      <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50/70">
        <div className="min-w-0">
          <div className="text-xs text-slate-500 truncate">
            {profile.roleTitle} · Voice: {profile.recommendedVoice}
          </div>
          <h2 className="font-display text-lg font-semibold text-slate-900 truncate">
            {profile.displayName}
          </h2>
        </div>

        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-900 text-white text-xs font-medium whitespace-nowrap shrink-0">
          <ShieldAlert className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
          AI Simulation · Educational Use
        </div>
      </div>

      <div className="relative bg-slate-900 aspect-[4/3] sm:aspect-[16/10] overflow-hidden flex items-center justify-center">
        <div
          className="w-full h-full transition-[transform,filter] duration-150 ease-out will-change-transform"
          style={{
            transform: `scale(${activeScale.toFixed(4)}) translateY(${activeTranslateY.toFixed(2)}px) rotate(${activeTilt.toFixed(2)}deg)`,
            filter: emotionTransform.cssFilter,
          }}
        >
          {profile.sourceMediaType === 'video' && profile.sourceVideoSrc ? (
            <video
              ref={sourceVideoRef}
              src={profile.sourceVideoSrc}
              poster={profile.portraitSrc}
              muted
              loop
              autoPlay
              playsInline
              className="w-full h-full object-cover object-top"
            />
          ) : imageError ? (
            <div className="w-full h-full flex flex-col items-center justify-center bg-slate-800 text-slate-300 p-6">
              <span className="font-display text-xl font-semibold">{profile.displayName}</span>
              <span className="text-sm text-slate-400 mt-1">{profile.eraOrSetting}</span>
            </div>
          ) : (
            <img
              ref={portraitImgRef}
              src={profile.portraitSrc}
              alt={`${profile.displayName} portrait on simulation stage`}
              referrerPolicy="no-referrer"
              onError={() => setImageError(true)}
              className="w-full h-full object-cover object-top"
            />
          )}
        </div>

        <EmotionOverlayLayer
          emotion={emotion}
          intensityPercent={emotionIntensity}
          energy={effectiveEnergy}
          showVectors={showEmotionVectors}
        />

        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-slate-950/90 via-slate-950/50 to-transparent"
          aria-hidden="true"
        />

        <div className="absolute inset-x-0 bottom-0 p-5 flex flex-col gap-2">
          <div className="inline-flex items-center gap-2 text-xs font-mono text-slate-200 tabular-nums">
            <Volume2 className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            {isSynthesizingSpeech ? (
              <span>Synthesizing neural voice...</span>
            ) : isPlaying ? (
              <span>
                Speaking · {playbackSpeed.toFixed(2)}x ·{' '}
                {pitchSemitones > 0 ? `+${pitchSemitones}` : pitchSemitones} st
                {audioEffect !== 'bypass' ? ` · ${getAudioEffectPreset(audioEffect).label}` : ''}
              </span>
            ) : externalSpeaking ? (
              <span>Live Audio Active</span>
            ) : (
              <span>Stage Ready · Click Play or start Live Audio</span>
            )}
          </div>

          {activeSpeechText && (
            <p className="text-sm sm:text-base text-white leading-relaxed font-medium line-clamp-3">
              “{activeSpeechText}”
            </p>
          )}
        </div>
      </div>

      <FrequencySpectrumVisualizer
        bins={isPlaying ? freqBinsRef.current : null}
        isActive={effectiveSpeaking}
        energy={effectiveEnergy}
        rmsDb={effectiveRmsDb}
        sampleRate={sampleRate}
        bandFocus={bandFocus}
        onBandFocusChange={setBandFocus}
      />

      <audio
        ref={audioRef}
        onEnded={() => {
          setIsPlaying(false);
          setEnergy(0);
          setRmsDb('-60.0');
          freqBinsRef.current?.fill(0);
          onSpeakingRef.current(false, 0);
          stopVideoExport();
        }}
        onPause={() => {
          setIsPlaying(false);
          onSpeakingRef.current(false, 0);
        }}
        className="hidden"
      />

      <div className="p-5 bg-white border-t border-slate-200 space-y-4">
        {exportError && <p className="text-xs text-red-600">{exportError}</p>}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSynthesizingSpeech}
              onClick={() => void togglePlayPause()}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
            >
              {isSynthesizingSpeech ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  Synthesizing
                </>
              ) : isPlaying ? (
                <>
                  <Pause className="w-4 h-4" aria-hidden="true" />
                  Pause Voice
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" aria-hidden="true" />
                  Play Voice
                </>
              )}
            </button>

            <button
              type="button"
              disabled={isSynthesizingSpeech || !activeSpeechText}
              onClick={onReplayCurrent}
              className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Regenerate
            </button>

            <button
              type="button"
              disabled={!activeAudioBase64 || isSynthesizingSpeech}
              onClick={() => {
                if (!activeAudioBase64) return;
                downloadBase64Media(
                  activeAudioBase64,
                  activeAudioMimeType,
                  `${profile.displayName}-voice`,
                  'wav'
                );
              }}
              className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Download Audio
            </button>

            <button
              type="button"
              disabled={!activeAudioBase64 || isSynthesizingSpeech}
              onClick={() => void handleExportStageVideo()}
              className={`px-3 py-2 rounded-lg text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                isExportingVideo
                  ? 'bg-red-600 hover:bg-red-700 text-white'
                  : 'border border-slate-200 hover:bg-slate-50 text-slate-700'
              }`}
            >
              {isExportingVideo ? (
                <>
                  <Square className="w-3.5 h-3.5" aria-hidden="true" />
                  Stop Export
                </>
              ) : (
                <>
                  <Film className="w-3.5 h-3.5" aria-hidden="true" />
                  Export Video
                </>
              )}
            </button>

            {profile.sourceMediaType === 'video' && profile.sourceVideoSrc && (
              <button
                type="button"
                onClick={() =>
                  void downloadMediaFromUrl(
                    profile.sourceVideoSrc!,
                    `${profile.displayName}-source`,
                    'mp4'
                  )
                }
                className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Source Video
              </button>
            )}
          </div>

          {(playbackSpeed !== 1.0 ||
            pitchSemitones !== 0 ||
            bandFocus !== 'full' ||
            audioEffect !== 'bypass' ||
            emotion !== 'neutral') && (
            <button
              type="button"
              onClick={() => {
                setPlaybackSpeed(1.0);
                setPitchSemitones(0);
                setBandFocus('full');
                setAudioEffect('bypass');
                setEffectMix(75);
                setEmotion('neutral');
                setEmotionIntensity(75);
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 hover:text-slate-900 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              Reset Modifiers
            </button>
          )}
        </div>

        <div className="pt-3.5 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <label htmlFor="playback-speed" className="font-medium text-slate-600 whitespace-nowrap">
                Playback Speed
              </label>
              <span className="font-mono tabular-nums text-slate-900 font-medium">
                {playbackSpeed.toFixed(2)}x
              </span>
            </div>
            <input
              id="playback-speed"
              type="range"
              min={0.5}
              max={1.75}
              step={0.05}
              value={playbackSpeed}
              onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
              className="w-full accent-sky-600 cursor-pointer"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <label htmlFor="pitch-modifier" className="font-medium text-slate-600 whitespace-nowrap">
                Pitch Shift
              </label>
              <span className="font-mono tabular-nums text-slate-900 font-medium">
                {pitchSemitones > 0 ? `+${pitchSemitones}` : pitchSemitones} st
              </span>
            </div>
            <input
              id="pitch-modifier"
              type="range"
              min={-12}
              max={12}
              step={1}
              value={pitchSemitones}
              onChange={(e) => setPitchSemitones(Number(e.target.value))}
              className="w-full accent-sky-600 cursor-pointer"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <label htmlFor="motion-intensity" className="font-medium text-slate-600 whitespace-nowrap">
                Motion Intensity
              </label>
              <span className="font-mono tabular-nums text-slate-900 font-medium">
                {motionIntensity}%
              </span>
            </div>
            <input
              id="motion-intensity"
              type="range"
              min={0}
              max={100}
              step={5}
              value={motionIntensity}
              onChange={(e) => setMotionIntensity(Number(e.target.value))}
              className="w-full accent-sky-600 cursor-pointer"
            />
          </div>
        </div>

        <div className="pt-3.5 border-t border-slate-100 space-y-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-700">
              Voice Modulation Effect
            </div>
            <p className="text-xs text-slate-500 truncate">
              {getAudioEffectPreset(audioEffect).description}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Audio modulation effects"
            >
              {AUDIO_EFFECT_PRESETS.map((effect) => {
                const isSelected = audioEffect === effect.id;
                return (
                  <button
                    key={effect.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setAudioEffect(effect.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isSelected
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-100 hover:bg-slate-200/80 text-slate-700'
                    }`}
                  >
                    {effect.label}
                  </button>
                );
              })}
            </div>

            <div className="w-full sm:w-48 space-y-1 shrink-0">
              <div className="flex items-center justify-between gap-2 text-xs">
                <label htmlFor="effect-mix" className="font-medium text-slate-600 whitespace-nowrap">
                  Effect Mix
                </label>
                <span className="font-mono tabular-nums text-slate-900 font-medium">
                  {audioEffect === 'bypass' ? '0%' : `${effectMix}%`}
                </span>
              </div>
              <input
                id="effect-mix"
                type="range"
                min={0}
                max={100}
                step={5}
                disabled={audioEffect === 'bypass'}
                value={audioEffect === 'bypass' ? 0 : effectMix}
                onChange={(e) => setEffectMix(Number(e.target.value))}
                className="w-full accent-sky-600 cursor-pointer disabled:opacity-40"
              />
            </div>
          </div>
        </div>

        <div className="pt-3.5 border-t border-slate-100 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-700">
                Synthetic Emotion Filter
              </div>
              <p className="text-xs text-slate-500 truncate">
                {emotionTransform.preset.cueSummary}
              </p>
            </div>

            {emotion !== 'neutral' && (
              <button
                type="button"
                aria-pressed={showEmotionVectors}
                onClick={() => setShowEmotionVectors((v) => !v)}
                className="px-2.5 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-600 hover:text-slate-900 text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {showEmotionVectors ? (
                  <>
                    <Eye className="w-3.5 h-3.5 text-sky-600" aria-hidden="true" />
                    Cue Guides On
                  </>
                ) : (
                  <>
                    <EyeOff className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                    Cue Guides Off
                  </>
                )}
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Synthetic emotion filters"
            >
              {EMOTION_PRESETS.map((preset) => {
                const isSelected = emotion === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setEmotion(preset.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isSelected
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 hover:bg-slate-200/80 text-slate-700'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="w-full sm:w-48 space-y-1 shrink-0">
              <div className="flex items-center justify-between gap-2 text-xs">
                <label htmlFor="emotion-intensity" className="font-medium text-slate-600 whitespace-nowrap">
                  Filter Intensity
                </label>
                <span className="font-mono tabular-nums text-slate-900 font-medium">
                  {emotion === 'neutral' ? '0%' : `${emotionIntensity}%`}
                </span>
              </div>
              <input
                id="emotion-intensity"
                type="range"
                min={0}
                max={100}
                step={5}
                disabled={emotion === 'neutral'}
                value={emotion === 'neutral' ? 0 : emotionIntensity}
                onChange={(e) => setEmotionIntensity(Number(e.target.value))}
                className="w-full accent-sky-600 cursor-pointer disabled:opacity-40"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
