import { useRef, useState } from 'react';
import { Upload, Film, Image as ImageIcon, ShieldCheck, ArrowRight, Loader2, AlertCircle } from 'lucide-react';
import type { PresetPersona, VoiceName } from '../types/persona';
import { PRESET_PERSONAS } from '../data/presets';
import { extractVideoPosterFrame, fileToBase64 } from '../utils/media';

interface UploadSetupPanelProps {
  isAnalyzing: boolean;
  errorMessage: string | null;
  onAnalyzeUpload: (payload: {
    mediaBase64: string;
    mimeType: string;
    portraitSrc: string;
    sourceMediaType: 'image' | 'video';
    sourceVideoSrc?: string;
    contextNotes: string;
    preferredVoice: VoiceName | '';
  }) => Promise<void>;
  onSelectPreset: (preset: PresetPersona) => Promise<void>;
}

const VOICE_OPTIONS: Array<{ value: VoiceName | ''; label: string; tone: string }> = [
  { value: '', label: 'Auto-match from visual cues', tone: 'Recommended' },
  { value: 'Kore', label: 'Kore', tone: 'Clear, composed alto' },
  { value: 'Puck', label: 'Puck', tone: 'Bright, energetic tenor' },
  { value: 'Charon', label: 'Charon', tone: 'Measured, authoritative baritone' },
  { value: 'Fenrir', label: 'Fenrir', tone: 'Warm, grounded storyteller' },
  { value: 'Zephyr', label: 'Zephyr', tone: 'Calm, articulate soprano' },
];

export function UploadSetupPanel({
  isAnalyzing,
  errorMessage,
  onAnalyzeUpload,
  onSelectPreset,
}: UploadSetupPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const [contextNotes, setContextNotes] = useState('');
  const [preferredVoice, setPreferredVoice] = useState<VoiceName | ''>('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [stagedMedia, setStagedMedia] = useState<{
    mediaBase64: string;
    mimeType: string;
    portraitSrc: string;
    sourceMediaType: 'image' | 'video';
    sourceVideoSrc?: string;
    fileName: string;
    fileSizeLabel: string;
  } | null>(null);

  const handleFile = async (file: File) => {
    setLocalError(null);
    const isImage = file.type.startsWith('image/');
    const isVideo = file.type.startsWith('video/');

    if (!isImage && !isVideo) {
      setLocalError('Please choose a portrait image (JPG, PNG, WEBP) or short video clip (MP4, WEBM, MOV).');
      return;
    }

    if (file.size > 24 * 1024 * 1024) {
      setLocalError('Please upload a file smaller than 24 MB for browser analysis.');
      return;
    }

    try {
      const sizeLabel =
        file.size < 1024 * 1024
          ? `${Math.max(1, Math.round(file.size / 1024))} KB`
          : `${(file.size / (1024 * 1024)).toFixed(1)} MB`;

      if (isImage) {
        const { base64, dataUrl, mimeType } = await fileToBase64(file);
        setStagedMedia({
          mediaBase64: base64,
          mimeType,
          portraitSrc: dataUrl,
          sourceMediaType: 'image',
          fileName: file.name,
          fileSizeLabel: sizeLabel,
        });
      } else {
        const { frameBase64, frameDataUrl, videoObjectUrl } = await extractVideoPosterFrame(file);
        let uploadBase64 = frameBase64;
        let uploadMime = 'image/jpeg';

        if (file.size <= 14 * 1024 * 1024) {
          const encoded = await fileToBase64(file);
          uploadBase64 = encoded.base64;
          uploadMime = encoded.mimeType;
        }

        setStagedMedia({
          mediaBase64: uploadBase64,
          mimeType: uploadMime,
          portraitSrc: frameDataUrl,
          sourceMediaType: 'video',
          sourceVideoSrc: videoObjectUrl,
          fileName: file.name,
          fileSizeLabel: sizeLabel,
        });
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to process the selected media file.');
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!stagedMedia) {
      setLocalError('Upload a portrait photo or video clip first, or select an educational archetype below.');
      return;
    }
    if (!consentChecked) {
      setLocalError('Please confirm authorized educational or fictional use before starting the simulation.');
      return;
    }

    await onAnalyzeUpload({
      mediaBase64: stagedMedia.mediaBase64,
      mimeType: stagedMedia.mimeType,
      portraitSrc: stagedMedia.portraitSrc,
      sourceMediaType: stagedMedia.sourceMediaType,
      sourceVideoSrc: stagedMedia.sourceVideoSrc,
      contextNotes,
      preferredVoice,
    });
  };

  const activeError = localError || errorMessage;

  return (
    <div className="space-y-12">
      <section className="space-y-3 max-w-3xl">
        <p className="text-sm font-medium text-sky-700">Educational Synthetic Media Lab</p>
        <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 text-balance">
          Explore how AI builds and voices an interactive persona
        </h1>
        <p className="text-base text-slate-600 leading-relaxed">
          Upload an authorized portrait photo or video clip—or launch a curated historical archetype—to examine visual cue extraction, neural voice synthesis, and audio-driven facial animation with full simulation transparency.
        </p>
      </section>

      {activeError && (
        <div
          role="alert"
          className="flex items-start gap-3 p-4 rounded-xl bg-red-50 border border-red-200 text-red-900"
        >
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-sm leading-relaxed">{activeError}</div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-7 flex flex-col">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            aria-label="Upload portrait image or video clip"
            className={`flex-1 min-h-[360px] rounded-xl border-2 border-dashed p-6 flex flex-col items-center justify-center text-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 ${
              dragActive
                ? 'border-sky-600 bg-sky-50/70'
                : 'border-slate-300 bg-white hover:border-slate-400 hover:bg-slate-50/60'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  void handleFile(file);
                }
              }}
            />

            {stagedMedia ? (
              <div className="w-full h-full flex flex-col items-center justify-center gap-4">
                <div className="relative w-52 h-64 rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                  {stagedMedia.sourceMediaType === 'video' && stagedMedia.sourceVideoSrc ? (
                    <video
                      src={stagedMedia.sourceVideoSrc}
                      poster={stagedMedia.portraitSrc}
                      muted
                      loop
                      autoPlay
                      playsInline
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <img
                      src={stagedMedia.portraitSrc}
                      alt="Uploaded subject preview"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  )}
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-medium text-slate-900 truncate max-w-xs">{stagedMedia.fileName}</p>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {stagedMedia.sourceMediaType === 'video' ? 'Video Clip' : 'Portrait Image'} · {stagedMedia.fileSizeLabel} · Click to replace
                  </p>
                </div>
              </div>
            ) : (
              <div className="max-w-sm space-y-4">
                <div className="mx-auto w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700">
                  <Upload className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="space-y-1.5">
                  <p className="text-base font-medium text-slate-900">
                    Drop a portrait photo or short video clip
                  </p>
                  <p className="text-sm text-slate-500">
                    Supports JPG, PNG, WEBP, MP4, WEBM, and MOV up to 24 MB.
                  </p>
                </div>
                <div className="flex items-center justify-center gap-5 pt-2 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    Single Portrait
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1.5">
                    <Film className="w-3.5 h-3.5" aria-hidden="true" />
                    Motion Video Clip
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-6 flex flex-col justify-between gap-6">
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                01. Simulation Configuration
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                Provide educational framing and select how the synthesized speaker should sound.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="context-notes" className="block text-sm font-medium text-slate-800">
                Character or Lesson Context
              </label>
              <textarea
                id="context-notes"
                rows={3}
                value={contextNotes}
                onChange={(e) => setContextNotes(e.target.value)}
                placeholder="Example: 19th-century botanist explaining plant vascular transport, or a software instructor discussing cryptography."
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="voice-select" className="block text-sm font-medium text-slate-800">
                Vocal Register
              </label>
              <select
                id="voice-select"
                value={preferredVoice}
                onChange={(e) => setPreferredVoice(e.target.value as VoiceName | '')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
              >
                {VOICE_OPTIONS.map((v) => (
                  <option key={v.value || 'auto'} value={v.value}>
                    {v.label} — {v.tone}
                  </option>
                ))}
              </select>
            </div>

            <div className="rounded-lg bg-slate-50 border border-slate-200 p-4">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  <strong className="font-semibold text-slate-900 block mb-0.5">
                    Consent &amp; Educational Use Attestation
                  </strong>
                  I confirm I have permission to use this media (or it depicts a fictional/public educational subject), and I will keep the permanent AI Simulation disclosure intact.
                </span>
              </label>
            </div>
          </div>

          <button
            type="submit"
            disabled={isAnalyzing || !stagedMedia}
            className="w-full py-3 px-5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                Analyzing Media &amp; Building Persona...
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                Analyze &amp; Build Persona
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </form>

      <section className="space-y-5 pt-4 border-t border-slate-200">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-semibold text-slate-900">
              02. Or Launch an Educational Archetype
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              Test the full multimodal analysis, Gemini voice synthesis, and media-literacy lab immediately.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {PRESET_PERSONAS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              disabled={isAnalyzing}
              onClick={() => void onSelectPreset(preset)}
              className="group text-left bg-white rounded-xl border border-slate-200 hover:border-sky-500 overflow-hidden transition-colors flex flex-col cursor-pointer disabled:opacity-60 disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
            >
              <div className="aspect-[4/3] w-full bg-slate-100 overflow-hidden">
                {failedImages[preset.id] ? (
                  <div className="w-full h-full flex flex-col items-center justify-center bg-slate-100 text-slate-500 p-4 text-center">
                    <ImageIcon className="w-7 h-7 mb-2 text-slate-400" aria-hidden="true" />
                    <span className="text-sm font-medium text-slate-700">{preset.displayName}</span>
                  </div>
                ) : (
                  <img
                    src={preset.portraitSrc}
                    alt={`${preset.displayName} — ${preset.roleTitle}`}
                    referrerPolicy="no-referrer"
                    onError={() => setFailedImages((prev) => ({ ...prev, [preset.id]: true }))}
                    className="w-full h-full object-cover object-top group-hover:scale-[1.02] transition-transform duration-200"
                  />
                )}
              </div>
              <div className="p-5 flex-1 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="text-xs text-slate-500 truncate">
                    {preset.roleTitle} · Voice: {preset.recommendedVoice}
                  </div>
                  <h3 className="font-display text-lg font-semibold text-slate-900">
                    {preset.displayName}
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {preset.summary}
                  </p>
                </div>
                <div className="pt-2 text-sm font-medium text-sky-700 inline-flex items-center gap-1.5">
                  Launch Simulation
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
