import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Download,
  Loader2,
  Mic,
  Pause,
  Play,
  Send,
  ShieldAlert,
  Square,
  Upload,
  Volume2,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';
import { PRESET_PERSONAS } from '../data/presets';
import type { SavedPersonaRecord } from '../lib/firebase';
import type { ChatMessage, PersonaProfile, PresetPersona, VoiceName } from '../types/persona';
import {
  downloadBase64Media,
  downloadMediaFromUrl,
  extractVideoPosterFrame,
  fileToBase64,
} from '../utils/media';

interface PersonaCompareViewProps {
  activeStagePersona: PersonaProfile | null;
  savedPersonas: SavedPersonaRecord[];
}

interface CompareSlotState {
  profile: PersonaProfile;
  sourceKey: string;
  messages: ChatMessage[];
  isAnalyzing: boolean;
  isGeneratingReply: boolean;
  isSynthesizingSpeech: boolean;
  isSpeaking: boolean;
  speechEnergy: number;
  rmsDb: string;
  bands: number[];
  activeSpeechText: string;
  activeAudioBase64: string | null;
  activeAudioMimeType: string;
  error: string | null;
}

const BAND_COUNT = 18;

const COMPARISON_PROMPTS = [
  'How would you tell if a video clip of someone speaking is authentic or AI-synthesized?',
  'Explain your core specialty to a curious student using one concrete analogy.',
  'What visual or acoustic details in your own scene reveal how this simulation works?',
];

function clockTime(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function presetToInitialProfile(preset: PresetPersona): PersonaProfile {
  return {
    id: `preset-${preset.id}`,
    displayName: preset.displayName,
    roleTitle: preset.roleTitle,
    eraOrSetting: preset.eraOrSetting,
    visualCues: {
      expression: 'Composed educational presenter looking toward the viewer',
      lightingDirection: 'Balanced natural directional studio illumination',
      wardrobeAndProps: preset.eraOrSetting,
      framingSummary: 'Medium editorial portrait framing',
    },
    speakingStyle: preset.contextNotes,
    recommendedVoice: preset.recommendedVoice,
    voiceStylePrompt: 'Clear, engaging educational speaker',
    greetingLine: `Hello — I am ${preset.displayName}, ${preset.roleTitle} in the ${preset.eraOrSetting}. Ask me anything to compare perspectives side by side.`,
    suggestedQuestions: COMPARISON_PROMPTS,
    forensicNotes: [
      {
        title: 'Portrait Lighting',
        observation: 'Consistent catchlights and shadow falloff anchor the depicted setting.',
      },
    ],
    portraitSrc: preset.portraitSrc,
    sourceMediaType: 'image',
    isPreset: true,
  };
}

function savedToInitialProfile(record: SavedPersonaRecord): PersonaProfile {
  const matchedPreset = PRESET_PERSONAS.find((p) => p.portraitSrc === record.portraitRef);
  const portraitSrc =
    record.portraitRef && record.portraitRef !== 'uploaded-portrait-local'
      ? record.portraitRef
      : matchedPreset?.portraitSrc || PRESET_PERSONAS[0].portraitSrc;

  return {
    id: `saved-${record.id}`,
    displayName: record.displayName,
    roleTitle: record.roleTitle,
    eraOrSetting: record.eraOrSetting,
    visualCues: {
      expression: 'Loaded from saved Firestore persona profile',
      lightingDirection: 'Studio portrait framing',
      wardrobeAndProps: record.eraOrSetting,
      framingSummary: 'Saved educational profile',
    },
    speakingStyle: record.speakingStyle,
    recommendedVoice: record.recommendedVoice,
    voiceStylePrompt: record.voiceStylePrompt,
    greetingLine: record.greetingLine,
    suggestedQuestions: COMPARISON_PROMPTS,
    forensicNotes: [],
    portraitSrc,
    sourceMediaType: 'image',
    isPreset: Boolean(matchedPreset),
  };
}

function createInitialSlot(profile: PersonaProfile, sourceKey: string): CompareSlotState {
  return {
    profile,
    sourceKey,
    messages: [
      {
        id: crypto.randomUUID(),
        role: 'persona',
        text: profile.greetingLine,
        timestamp: clockTime(),
      },
    ],
    isAnalyzing: false,
    isGeneratingReply: false,
    isSynthesizingSpeech: false,
    isSpeaking: false,
    speechEnergy: 0,
    rmsDb: '-60.0',
    bands: new Array(BAND_COUNT).fill(6),
    activeSpeechText: profile.greetingLine,
    activeAudioBase64: null,
    activeAudioMimeType: 'audio/wav',
    error: null,
  };
}

interface PaneAudioController {
  audioEl: HTMLAudioElement | null;
  ctx: AudioContext | null;
  analyser: AnalyserNode | null;
  source: MediaElementAudioSourceNode | null;
  objectUrl: string | null;
  rafId: number | null;
}

export function PersonaCompareView({
  activeStagePersona,
  savedPersonas,
}: PersonaCompareViewProps) {
  const initialA = activeStagePersona
    ? createInitialSlot(activeStagePersona, 'active-stage')
    : createInitialSlot(presetToInitialProfile(PRESET_PERSONAS[0]), `preset:${PRESET_PERSONAS[0].id}`);

  const defaultPresetB =
    activeStagePersona && activeStagePersona.displayName === PRESET_PERSONAS[1].displayName
      ? PRESET_PERSONAS[0]
      : PRESET_PERSONAS[1];
  const initialB = createInitialSlot(
    presetToInitialProfile(defaultPresetB),
    `preset:${defaultPresetB.id}`
  );

  const [slots, setSlots] = useState<{ a: CompareSlotState; b: CompareSlotState }>({
    a: initialA,
    b: initialB,
  });
  const slotsRef = useRef(slots);
  slotsRef.current = slots;

  const [sharedPrompt, setSharedPrompt] = useState('');
  const [directPromptA, setDirectPromptA] = useState('');
  const [directPromptB, setDirectPromptB] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const fileInputARef = useRef<HTMLInputElement>(null);
  const fileInputBRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micChunksRef = useRef<Blob[]>([]);

  const audioControllersRef = useRef<{ a: PaneAudioController; b: PaneAudioController }>({
    a: { audioEl: null, ctx: null, analyser: null, source: null, objectUrl: null, rafId: null },
    b: { audioEl: null, ctx: null, analyser: null, source: null, objectUrl: null, rafId: null },
  });

  const stopAudioMeter = (slotId: 'a' | 'b') => {
    const ctrl = audioControllersRef.current[slotId];
    if (ctrl.rafId !== null) {
      cancelAnimationFrame(ctrl.rafId);
      ctrl.rafId = null;
    }
  };

  const pauseSlotAudio = (slotId: 'a' | 'b') => {
    const ctrl = audioControllersRef.current[slotId];
    stopAudioMeter(slotId);
    if (ctrl.audioEl && !ctrl.audioEl.paused) {
      ctrl.audioEl.pause();
    }
    setSlots((prev) => ({
      ...prev,
      [slotId]: {
        ...prev[slotId],
        isSpeaking: false,
        speechEnergy: 0,
        rmsDb: '-60.0',
        bands: new Array(BAND_COUNT).fill(6),
      },
    }));
  };

  useEffect(() => {
    return () => {
      (['a', 'b'] as const).forEach((slotId) => {
        stopAudioMeter(slotId);
        const ctrl = audioControllersRef.current[slotId];
        if (ctrl.objectUrl) URL.revokeObjectURL(ctrl.objectUrl);
        if (ctrl.ctx && ctrl.ctx.state !== 'closed') {
          void ctrl.ctx.close();
        }
      });
    };
  }, []);

  const playBase64AudioForSlot = async (
    slotId: 'a' | 'b',
    audioBase64: string,
    mimeType: string,
    spokenText: string
  ) => {
    // Pause the opposite persona so their voices don't overlap
    pauseSlotAudio(slotId === 'a' ? 'b' : 'a');

    const ctrl = audioControllersRef.current[slotId];
    const audioEl = ctrl.audioEl;
    if (!audioEl) return;

    stopAudioMeter(slotId);
    if (ctrl.objectUrl) {
      URL.revokeObjectURL(ctrl.objectUrl);
      ctrl.objectUrl = null;
    }

    const byteChars = atob(audioBase64);
    const bytes = new Uint8Array(byteChars.length);
    for (let i = 0; i < byteChars.length; i++) {
      bytes[i] = byteChars.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
    const url = URL.createObjectURL(blob);
    ctrl.objectUrl = url;
    audioEl.src = url;

    setSlots((prev) => ({
      ...prev,
      [slotId]: {
        ...prev[slotId],
        activeSpeechText: spokenText,
        activeAudioBase64: audioBase64,
        activeAudioMimeType: mimeType || 'audio/wav',
      },
    }));

    const startLoop = () => {
      try {
        if (!ctrl.ctx) {
          const Ctx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          ctrl.ctx = new Ctx();
        }
        if (ctrl.ctx.state === 'suspended') {
          void ctrl.ctx.resume();
        }
        if (!ctrl.source) {
          ctrl.source = ctrl.ctx.createMediaElementSource(audioEl);
          ctrl.analyser = ctrl.ctx.createAnalyser();
          ctrl.analyser.fftSize = 128;
          ctrl.analyser.smoothingTimeConstant = 0.72;
          ctrl.source.connect(ctrl.analyser);
          ctrl.analyser.connect(ctrl.ctx.destination);
        }

        const analyser = ctrl.analyser!;
        const freqData = new Uint8Array(analyser.frequencyBinCount);

        const tick = () => {
          if (!audioEl || audioEl.paused || audioEl.ended) {
            pauseSlotAudio(slotId);
            return;
          }

          analyser.getByteFrequencyData(freqData);
          let sum = 0;
          const nextBands: number[] = [];
          const usable = Math.min(freqData.length, BAND_COUNT * 2);
          for (let i = 0; i < BAND_COUNT; i++) {
            const idx = Math.min(freqData.length - 1, Math.floor((i / BAND_COUNT) * usable));
            const val = freqData[idx] || 0;
            sum += val;
            nextBands.push(Math.max(6, Math.round((val / 255) * 100)));
          }
          const avg = sum / BAND_COUNT / 255;
          const scaledEnergy = Math.min(1, avg * 2.1);
          const db = scaledEnergy > 0.002 ? (20 * Math.log10(scaledEnergy)).toFixed(1) : '-60.0';

          setSlots((prev) => ({
            ...prev,
            [slotId]: {
              ...prev[slotId],
              isSpeaking: true,
              speechEnergy: scaledEnergy,
              rmsDb: db,
              bands: nextBands,
            },
          }));
          ctrl.rafId = requestAnimationFrame(tick);
        };

        ctrl.rafId = requestAnimationFrame(tick);
      } catch {
        // Fallback when AudioContext is unavailable
        setSlots((prev) => ({
          ...prev,
          [slotId]: { ...prev[slotId], isSpeaking: true, speechEnergy: 0.4 },
        }));
      }
    };

    try {
      await audioEl.play();
      startLoop();
    } catch {
      pauseSlotAudio(slotId);
    }
  };

  const synthesizeForSlot = async (
    slotId: 'a' | 'b',
    text: string,
    voiceName: VoiceName,
    voiceStyle: string,
    messageId?: string
  ) => {
    setSlots((prev) => ({
      ...prev,
      [slotId]: { ...prev[slotId], isSynthesizingSpeech: true, error: null },
    }));

    try {
      const res = await fetch('/api/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voiceName, voiceStyle }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not synthesize voice audio.');
      }

      if (messageId) {
        setSlots((prev) => ({
          ...prev,
          [slotId]: {
            ...prev[slotId],
            messages: prev[slotId].messages.map((m) =>
              m.id === messageId
                ? { ...m, audioBase64: data.audioBase64, audioMimeType: data.mimeType || 'audio/wav' }
                : m
            ),
          },
        }));
      }

      await playBase64AudioForSlot(slotId, data.audioBase64, data.mimeType || 'audio/wav', text);
    } catch (err) {
      setSlots((prev) => ({
        ...prev,
        [slotId]: {
          ...prev[slotId],
          error: err instanceof Error ? err.message : 'Voice synthesis failed.',
        },
      }));
    } finally {
      setSlots((prev) => ({
        ...prev,
        [slotId]: { ...prev[slotId], isSynthesizingSpeech: false },
      }));
    }
  };

  const handleTogglePlaySlot = async (slotId: 'a' | 'b') => {
    const slot = slotsRef.current[slotId];
    const ctrl = audioControllersRef.current[slotId];

    if (slot.isSpeaking) {
      pauseSlotAudio(slotId);
      return;
    }

    if (slot.activeAudioBase64 && ctrl.audioEl && ctrl.audioEl.src) {
      pauseSlotAudio(slotId === 'a' ? 'b' : 'a');
      await playBase64AudioForSlot(
        slotId,
        slot.activeAudioBase64,
        slot.activeAudioMimeType,
        slot.activeSpeechText
      );
      return;
    }

    await synthesizeForSlot(
      slotId,
      slot.activeSpeechText || slot.profile.greetingLine,
      slot.profile.recommendedVoice,
      slot.profile.voiceStylePrompt
    );
  };

  const handleSlotSourceChange = (slotId: 'a' | 'b', value: string) => {
    pauseSlotAudio(slotId);

    if (value === 'active-stage' && activeStagePersona) {
      setSlots((prev) => ({
        ...prev,
        [slotId]: createInitialSlot(activeStagePersona, value),
      }));
      return;
    }

    if (value.startsWith('preset:')) {
      const id = value.slice('preset:'.length);
      const preset = PRESET_PERSONAS.find((p) => p.id === id);
      if (preset) {
        setSlots((prev) => ({
          ...prev,
          [slotId]: createInitialSlot(presetToInitialProfile(preset), value),
        }));
      }
      return;
    }

    if (value.startsWith('saved:')) {
      const id = value.slice('saved:'.length);
      const record = savedPersonas.find((s) => s.id === id);
      if (record) {
        setSlots((prev) => ({
          ...prev,
          [slotId]: createInitialSlot(savedToInitialProfile(record), value),
        }));
      }
    }
  };

  const handleSlotMediaUpload = async (slotId: 'a' | 'b', file: File) => {
    const isImage = file.type.startsWith('image/');
    const isVideo = file.type.startsWith('video/');
    if (!isImage && !isVideo) {
      setSlots((prev) => ({
        ...prev,
        [slotId]: {
          ...prev[slotId],
          error: 'Please select an image (JPG, PNG, WEBP) or short video (MP4, WEBM, MOV).',
        },
      }));
      return;
    }

    pauseSlotAudio(slotId);
    setSlots((prev) => ({
      ...prev,
      [slotId]: { ...prev[slotId], isAnalyzing: true, error: null },
    }));

    try {
      let mediaBase64 = '';
      let mimeType = file.type;
      let portraitSrc = '';
      let sourceVideoSrc: string | undefined;

      if (isImage) {
        const encoded = await fileToBase64(file);
        mediaBase64 = encoded.base64;
        mimeType = encoded.mimeType;
        portraitSrc = encoded.dataUrl;
      } else {
        const poster = await extractVideoPosterFrame(file);
        portraitSrc = poster.frameDataUrl;
        sourceVideoSrc = poster.videoObjectUrl;
        if (file.size <= 14 * 1024 * 1024) {
          const encoded = await fileToBase64(file);
          mediaBase64 = encoded.base64;
          mimeType = encoded.mimeType;
        } else {
          mediaBase64 = poster.frameBase64;
          mimeType = 'image/jpeg';
        }
      }

      const res = await fetch('/api/analyze-persona', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaBase64,
          mimeType,
          contextNotes: `Uploaded custom subject for side-by-side comparison (${file.name}).`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not analyze uploaded media.');
      }

      const raw = data.profile;
      const customProfile: PersonaProfile = {
        id: crypto.randomUUID(),
        displayName: raw.displayName,
        roleTitle: raw.roleTitle,
        eraOrSetting: raw.eraOrSetting,
        visualCues: raw.visualCues,
        speakingStyle: raw.speakingStyle,
        recommendedVoice: raw.recommendedVoice,
        voiceStylePrompt: raw.voiceStylePrompt,
        greetingLine: raw.greetingLine,
        suggestedQuestions: Array.isArray(raw.suggestedQuestions) ? raw.suggestedQuestions.slice(0, 3) : [],
        forensicNotes: Array.isArray(raw.forensicNotes) ? raw.forensicNotes.slice(0, 3) : [],
        portraitSrc,
        sourceMediaType: isVideo ? 'video' : 'image',
        sourceVideoSrc,
        isPreset: false,
      };

      setSlots((prev) => ({
        ...prev,
        [slotId]: createInitialSlot(customProfile, 'custom-upload'),
      }));
    } catch (err) {
      setSlots((prev) => ({
        ...prev,
        [slotId]: {
          ...prev[slotId],
          isAnalyzing: false,
          error: err instanceof Error ? err.message : 'Media upload analysis failed.',
        },
      }));
    }
  };

  const askSlot = async (slotId: 'a' | 'b', promptText: string) => {
    const clean = promptText.trim();
    if (!clean) return;

    const currentSlot = slotsRef.current[slotId];
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      text: clean,
      timestamp: clockTime(),
    };
    const nextHistory = [...currentSlot.messages, userMsg];

    setSlots((prev) => ({
      ...prev,
      [slotId]: {
        ...prev[slotId],
        messages: nextHistory,
        isGeneratingReply: true,
        error: null,
      },
    }));

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personaProfile: currentSlot.profile,
          history: nextHistory,
          userMessage: clean,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not generate response.');
      }

      const replyMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'persona',
        text: data.reply,
        timestamp: clockTime(),
      };

      setSlots((prev) => ({
        ...prev,
        [slotId]: {
          ...prev[slotId],
          messages: [...prev[slotId].messages, replyMsg],
          activeSpeechText: data.reply,
          activeAudioBase64: null,
          isGeneratingReply: false,
        },
      }));
    } catch (err) {
      setSlots((prev) => ({
        ...prev,
        [slotId]: {
          ...prev[slotId],
          isGeneratingReply: false,
          error: err instanceof Error ? err.message : 'Conversation error.',
        },
      }));
    }
  };

  const handleBroadcastSend = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean) return;
    setGlobalError(null);
    setSharedPrompt('');
    await Promise.allSettled([askSlot('a', clean), askSlot('b', clean)]);
  };

  const handleSwapSides = () => {
    pauseSlotAudio('a');
    pauseSlotAudio('b');
    setSlots((prev) => ({
      a: { ...prev.b, isSpeaking: false, speechEnergy: 0 },
      b: { ...prev.a, isSpeaking: false, speechEnergy: 0 },
    }));
  };

  const toggleMicForBroadcast = async () => {
    setGlobalError(null);
    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      micChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) micChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(micChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size === 0) return;

        setIsTranscribing(true);
        try {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
            reader.readAsDataURL(blob);
          });
          const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
          const res = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64: base64, mimeType: blob.type || 'audio/webm' }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Transcription failed.');
          if (data.transcript) setSharedPrompt(data.transcript);
        } catch (err) {
          setGlobalError(err instanceof Error ? err.message : 'Unable to transcribe audio.');
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setGlobalError('Microphone access was denied or unavailable.');
    }
  };

  const renderPane = (slotId: 'a' | 'b') => {
    const slot = slots[slotId];
    const profile = slot.profile;
    const directValue = slotId === 'a' ? directPromptA : directPromptB;
    const setDirectValue = slotId === 'a' ? setDirectPromptA : setDirectPromptB;
    const fileInputRef = slotId === 'a' ? fileInputARef : fileInputBRef;

    const activeScale = 1 + slot.speechEnergy * 0.025;
    const activeTranslateY = -slot.speechEnergy * 4;
    const activeTilt = Math.sin(slot.speechEnergy * Math.PI * 2) * 0.9;

    return (
      <section
        aria-label={`Persona ${slotId.toUpperCase()} comparison pane`}
        className="bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col"
      >
        {/* Pane Header & Persona Switcher */}
        <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50/70 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-mono text-slate-500">
              Subject {slotId.toUpperCase()} · Voice: {profile.recommendedVoice}
            </div>
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-900 text-white text-[11px] font-medium whitespace-nowrap shrink-0">
              <ShieldAlert className="w-3 h-3 text-sky-400" aria-hidden="true" />
              AI Simulation
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              aria-label={`Select Persona ${slotId.toUpperCase()}`}
              value={slot.sourceKey}
              disabled={slot.isAnalyzing}
              onChange={(e) => handleSlotSourceChange(slotId, e.target.value)}
              className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 focus:border-sky-600 focus:outline-none"
            >
              {activeStagePersona && (
                <option value="active-stage">
                  Current Stage: {activeStagePersona.displayName}
                </option>
              )}
              {PRESET_PERSONAS.map((p) => (
                <option key={p.id} value={`preset:${p.id}`}>
                  {p.displayName} — {p.roleTitle}
                </option>
              ))}
              {savedPersonas.map((s) => (
                <option key={s.id} value={`saved:${s.id}`}>
                  Cloud: {s.displayName} — {s.roleTitle}
                </option>
              ))}
              {slot.sourceKey === 'custom-upload' && (
                <option value="custom-upload">Uploaded: {profile.displayName}</option>
              )}
            </select>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleSlotMediaUpload(slotId, file);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              disabled={slot.isAnalyzing}
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {slot.isAnalyzing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" aria-hidden="true" />
              ) : (
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              Upload
            </button>
          </div>
        </div>

        {/* Compact Portrait Stage */}
        <div className="relative bg-slate-900 aspect-[16/9] overflow-hidden flex items-center justify-center">
          <div
            className="w-full h-full transition-transform duration-75 ease-out will-change-transform"
            style={{
              transform: `scale(${activeScale.toFixed(4)}) translateY(${activeTranslateY.toFixed(2)}px) rotate(${activeTilt.toFixed(2)}deg)`,
            }}
          >
            {profile.sourceMediaType === 'video' && profile.sourceVideoSrc ? (
              <video
                src={profile.sourceVideoSrc}
                poster={profile.portraitSrc}
                muted
                loop
                autoPlay
                playsInline
                className="w-full h-full object-cover object-top"
              />
            ) : (
              <img
                src={profile.portraitSrc}
                alt={`${profile.displayName} side-by-side simulation stage`}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover object-top"
              />
            )}
          </div>

          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-slate-950/90 via-slate-950/50 to-transparent"
            aria-hidden="true"
          />

          <div className="absolute inset-x-0 bottom-0 p-4 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-display text-base font-semibold text-white truncate">
                  {profile.displayName}
                </div>
                <div className="text-xs text-slate-300 truncate">
                  {profile.roleTitle} · {profile.eraOrSetting}
                </div>
              </div>

              <div className="flex items-end gap-0.5 h-4 shrink-0" aria-hidden="true">
                {slot.bands.map((pct, idx) => (
                  <span
                    key={idx}
                    className="w-1 rounded-xs bg-sky-400/90 transition-transform duration-75 origin-bottom"
                    style={{
                      height: '16px',
                      transform: `scaleY(${Math.max(0.18, (pct / 100) * (slot.isSpeaking ? 1 : 0.22)).toFixed(2)})`,
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Voice Action Strip */}
        <div className="px-4 py-2.5 bg-slate-950 text-slate-200 border-t border-slate-800 flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={slot.isSynthesizingSpeech || slot.isAnalyzing}
            onClick={() => void handleTogglePlaySlot(slotId)}
            className="px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-700 disabled:bg-slate-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {slot.isSynthesizingSpeech ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                Synthesizing
              </>
            ) : slot.isSpeaking ? (
              <>
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                Pause Voice
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                Speak Latest
              </>
            )}
          </button>

          <div className="text-xs font-mono tabular-nums text-slate-400 truncate">
            {slot.isSpeaking ? `RMS ${slot.rmsDb} dB` : `${slot.messages.length} turns · ${profile.recommendedVoice}`}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {slot.activeAudioBase64 && (
              <button
                type="button"
                onClick={() =>
                  downloadBase64Media(
                    slot.activeAudioBase64!,
                    slot.activeAudioMimeType || 'audio/wav',
                    `${profile.displayName}-voice`,
                    'wav'
                  )
                }
                title="Download synthesized voice audio"
                aria-label={`Download audio for ${profile.displayName}`}
                className="px-2 py-1.5 rounded-md bg-slate-900 border border-slate-800 text-slate-300 hover:text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3" aria-hidden="true" />
                Audio
              </button>
            )}

            {profile.sourceMediaType === 'video' && profile.sourceVideoSrc && (
              <button
                type="button"
                onClick={() =>
                  void downloadMediaFromUrl(
                    profile.sourceVideoSrc!,
                    `${profile.displayName}-video`,
                    'mp4'
                  )
                }
                title="Download uploaded video"
                aria-label={`Download video for ${profile.displayName}`}
                className="px-2 py-1.5 rounded-md bg-slate-900 border border-slate-800 text-slate-300 hover:text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3" aria-hidden="true" />
                Video
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                pauseSlotAudio(slotId);
                setSlots((prev) => ({
                  ...prev,
                  [slotId]: createInitialSlot(profile, slot.sourceKey),
                }));
              }}
              title="Reset conversation thread"
              aria-label={`Reset ${profile.displayName} thread`}
              className="p-1.5 rounded-md bg-slate-900 border border-slate-800 text-slate-400 hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <audio
          ref={(el) => {
            audioControllersRef.current[slotId].audioEl = el;
          }}
          onEnded={() => pauseSlotAudio(slotId)}
          onPause={() => pauseSlotAudio(slotId)}
          className="hidden"
        />

        {slot.error && (
          <div className="mx-4 mt-3 p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{slot.error}</span>
          </div>
        )}

        {/* Independent Conversation Stream */}
        <div className="flex-1 p-4 space-y-3 overflow-y-auto h-[290px] bg-slate-50/40">
          {slot.messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col gap-1 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <span>{msg.role === 'user' ? 'You' : profile.displayName}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{msg.timestamp}</span>
              </div>
              <div
                className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-sky-600 text-white'
                    : 'bg-white border border-slate-200 text-slate-800'
                }`}
              >
                <p>{msg.text}</p>
                {msg.role === 'persona' && (
                  <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center justify-end gap-3">
                    {msg.audioBase64 && (
                      <button
                        type="button"
                        onClick={() =>
                          downloadBase64Media(
                            msg.audioBase64!,
                            msg.audioMimeType || 'audio/wav',
                            `${profile.displayName}-reply`,
                            'wav'
                          )
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        Download
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={slot.isSynthesizingSpeech}
                      onClick={() => {
                        if (msg.audioBase64) {
                          void playBase64AudioForSlot(
                            slotId,
                            msg.audioBase64,
                            msg.audioMimeType || 'audio/wav',
                            msg.text
                          );
                        } else {
                          void synthesizeForSlot(
                            slotId,
                            msg.text,
                            profile.recommendedVoice,
                            profile.voiceStylePrompt,
                            msg.id
                          );
                        }
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:text-sky-800 disabled:opacity-50 cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                      {msg.audioBase64 ? 'Play Audio' : 'Speak Reply'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}

          {slot.isGeneratingReply && (
            <div className="flex items-center gap-2 text-xs text-slate-500 py-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" aria-hidden="true" />
              <span>{profile.displayName} is replying...</span>
            </div>
          )}
        </div>

        {/* Direct Single-Persona Follow-up */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const text = directValue.trim();
            if (!text || slot.isGeneratingReply) return;
            setDirectValue('');
            void askSlot(slotId, text);
          }}
          className="p-3 border-t border-slate-200 bg-white flex items-center gap-2"
        >
          <input
            type="text"
            value={directValue}
            onChange={(e) => setDirectValue(e.target.value)}
            disabled={slot.isGeneratingReply}
            placeholder={`Direct prompt to ${profile.displayName} only...`}
            className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!directValue.trim() || slot.isGeneratingReply}
            aria-label={`Send message to ${profile.displayName}`}
            className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 text-xs font-medium text-slate-700 inline-flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            Ask {slotId.toUpperCase()}
          </button>
        </form>
      </section>
    );
  };

  const anyBusy = slots.a.isGeneratingReply || slots.b.isGeneratingReply;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <p className="text-sm font-medium text-sky-700">
            Split-Screen Persona Studio · Parallel Dialogue
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 text-balance">
            Side-by-Side Persona Comparison
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Compare how two distinct AI personas interpret the same prompt, contrast vocal registers, and inspect independent audio reactivity in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <span className="text-xs font-mono text-slate-500">
            {slots.a.profile.recommendedVoice} vs {slots.b.profile.recommendedVoice}
          </span>
          <button
            type="button"
            onClick={handleSwapSides}
            className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeftRight className="w-3.5 h-3.5 text-sky-700" aria-hidden="true" />
            Swap Sides
          </button>
        </div>
      </div>

      {/* Unified Broadcast Composer */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleBroadcastSend(sharedPrompt);
          }}
          className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
        >
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => void toggleMicForBroadcast()}
              disabled={isTranscribing || anyBusy}
              title={isRecording ? 'Stop recording' : 'Record voice question for both'}
              aria-label={isRecording ? 'Stop recording voice question' : 'Record voice question'}
              className={`p-2.5 rounded-lg border transition-colors shrink-0 cursor-pointer ${
                isRecording
                  ? 'bg-red-600 border-red-600 text-white hover:bg-red-700'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {isTranscribing ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : isRecording ? (
                <Square className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Mic className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            <input
              type="text"
              value={sharedPrompt}
              onChange={(e) => setSharedPrompt(e.target.value)}
              disabled={isRecording}
              placeholder={
                isRecording
                  ? 'Listening... Click stop when finished'
                  : isTranscribing
                    ? 'Transcribing voice prompt...'
                    : `Ask both ${slots.a.profile.displayName} and ${slots.b.profile.displayName} simultaneously...`
              }
              className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
            />
          </div>

          <button
            type="submit"
            disabled={!sharedPrompt.trim() || anyBusy || isRecording}
            className="px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {anyBusy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                Sending to Both...
              </>
            ) : (
              <>
                <Send className="w-4 h-4" aria-hidden="true" />
                Ask Both Personas
              </>
            )}
          </button>
        </form>

        {globalError && <p className="text-xs text-red-600">{globalError}</p>}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-xs font-medium text-slate-500">Quick prompts:</span>
          {COMPARISON_PROMPTS.map((q, idx) => (
            <button
              key={idx}
              type="button"
              disabled={anyBusy}
              onClick={() => void handleBroadcastSend(q)}
              className="text-left text-xs text-slate-700 hover:text-sky-700 bg-slate-50 hover:bg-sky-50 border border-slate-200 hover:border-sky-300 rounded-lg px-2.5 py-1.5 transition-colors truncate max-w-xs sm:max-w-sm cursor-pointer disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>
      </div>

      {/* 50/50 Split-Screen Dual Panes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {renderPane('a')}
        {renderPane('b')}
      </div>
    </div>
  );
}
