import { useRef, useState } from 'react';
import { Video, Image as ImageIcon, Download, Loader2, AlertCircle, Sparkles } from 'lucide-react';
import type { PersonaProfile } from '../types/persona';
import { downloadMediaFromUrl, fileToBase64, urlToBase64 } from '../utils/media';

interface VideoStudioProps {
  activePersona: PersonaProfile | null;
}

export function VideoStudio({ activePersona }: VideoStudioProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<'text-to-video' | 'image-to-video'>('image-to-video');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [duration, setDuration] = useState<'5s' | '8s' | '10s'>('5s');
  const [prompt, setPrompt] = useState(
    'Subtle natural studio camera push-in as soft window sunlight shifts gently across the workshop desk, calm documentary atmosphere.'
  );
  const [sourceImage, setSourceImage] = useState<{
    dataUrl: string;
    base64: string;
    mimeType: string;
    label: string;
  } | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [videoSrc, setVideoSrc] = useState<string | null>(null);

  const handlePhotoSelect = async (file: File) => {
    setErrorMsg(null);
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please select an image file (JPG, PNG, or WEBP) to animate.');
      return;
    }
    try {
      const encoded = await fileToBase64(file);
      setSourceImage({
        dataUrl: encoded.dataUrl,
        base64: encoded.base64,
        mimeType: encoded.mimeType,
        label: file.name,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to read image.');
    }
  };

  const loadActivePersonaImage = async () => {
    if (!activePersona) return;
    setErrorMsg(null);
    try {
      if (activePersona.portraitSrc.startsWith('data:')) {
        const base64 = activePersona.portraitSrc.slice(activePersona.portraitSrc.indexOf(',') + 1);
        setSourceImage({
          dataUrl: activePersona.portraitSrc,
          base64,
          mimeType: 'image/jpeg',
          label: activePersona.displayName,
        });
      } else {
        const loaded = await urlToBase64(activePersona.portraitSrc);
        setSourceImage({
          dataUrl: activePersona.portraitSrc,
          base64: loaded.base64,
          mimeType: loaded.mimeType,
          label: activePersona.displayName,
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load persona portrait.');
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!prompt.trim()) {
      setErrorMsg('Please enter a motion or scene description.');
      return;
    }
    if (mode === 'image-to-video' && !sourceImage) {
      setErrorMsg('Upload a starting image or load the active persona portrait first.');
      return;
    }

    setIsGenerating(true);
    try {
      const res = await fetch('/api/video/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: prompt.trim(),
          aspectRatio,
          duration,
          imageBase64: mode === 'image-to-video' ? sourceImage?.base64 : undefined,
          imageMimeType: mode === 'image-to-video' ? sourceImage?.mimeType : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Video generation failed.');
      }

      if (data.videoBase64) {
        setVideoSrc(`data:${data.mimeType || 'video/mp4'};base64,${data.videoBase64}`);
      } else if (data.videoUri) {
        setVideoSrc(data.videoUri);
      } else {
        throw new Error('No playable video returned.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not generate video.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="space-y-8">
      <section className="space-y-2 max-w-3xl">
        <p className="text-sm font-medium text-sky-700">Omni Flash · Text &amp; Image-to-Video</p>
        <h1 className="font-display text-3xl font-semibold text-slate-900">
          Animate Photos &amp; Generate Educational Video Clips
        </h1>
        <p className="text-sm text-slate-600 leading-relaxed">
          Generate <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">16:9</code> landscape or <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">9:16</code> portrait videos from text prompts or starting photographs using <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">gemini-omni-1.2-flash</code> via the Interactions API.
        </p>
      </section>

      {errorMsg && (
        <div role="alert" className="flex items-start gap-3 p-4 rounded-xl bg-red-50 border border-red-200 text-red-900 text-sm">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>{errorMsg}</div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <form onSubmit={handleGenerate} className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-6 space-y-5">
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setMode('image-to-video')}
              className={`py-2 px-3 text-xs font-medium rounded-md cursor-pointer ${
                mode === 'image-to-video' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Animate Photo
            </button>
            <button
              type="button"
              onClick={() => setMode('text-to-video')}
              className={`py-2 px-3 text-xs font-medium rounded-md cursor-pointer ${
                mode === 'text-to-video' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Text to Video
            </button>
          </div>

          {mode === 'image-to-video' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700">Starting Frame Image</span>
                {activePersona && (
                  <button
                    type="button"
                    onClick={() => void loadActivePersonaImage()}
                    className="text-xs font-medium text-sky-700 hover:text-sky-800 cursor-pointer"
                  >
                    Use {activePersona.displayName}
                  </button>
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handlePhotoSelect(file);
                }}
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full rounded-lg border-2 border-dashed border-slate-300 hover:border-slate-400 p-4 text-center flex flex-col items-center justify-center gap-2 cursor-pointer"
              >
                {sourceImage ? (
                  <>
                    <img
                      src={sourceImage.dataUrl}
                      alt={sourceImage.label}
                      referrerPolicy="no-referrer"
                      className="h-32 w-auto rounded object-cover"
                    />
                    <span className="text-xs text-slate-600">{sourceImage.label} · Click to replace</span>
                  </>
                ) : (
                  <>
                    <ImageIcon className="w-5 h-5 text-slate-400" aria-hidden="true" />
                    <span className="text-xs text-slate-600">Select starting photo (PNG, JPG, WEBP)</span>
                  </>
                )}
              </button>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="video-prompt" className="block text-xs font-medium text-slate-700">
              {mode === 'image-to-video' ? 'Motion & Camera Prompt' : 'Scene Description'}
            </label>
            <textarea
              id="video-prompt"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <span className="block text-xs font-medium text-slate-700 mb-1">Aspect Ratio</span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                {(['16:9', '9:16'] as const).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setAspectRatio(ratio)}
                    className={`py-1.5 text-xs font-mono rounded-md cursor-pointer ${
                      aspectRatio === ratio ? 'bg-white text-slate-900 shadow-xs font-medium' : 'text-slate-600'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="video-duration" className="block text-xs font-medium text-slate-700 mb-1">
                Duration
              </label>
              <select
                id="video-duration"
                value={duration}
                onChange={(e) => setDuration(e.target.value as '5s' | '8s' | '10s')}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono text-slate-900"
              >
                <option value="5s">5s</option>
                <option value="8s">8s</option>
                <option value="10s">10s</option>
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={isGenerating}
            className="w-full py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                Generating Video (may take ~1–2 min)...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" aria-hidden="true" />
                {mode === 'image-to-video' ? 'Animate Photo to Video' : 'Generate Video'}
              </>
            )}
          </button>

          <p className="text-xs text-slate-500">
            Requires a billing-enabled API key in Settings &gt; Secrets for <code className="font-mono">gemini-omni-1.2-flash</code>.
          </p>
        </form>

        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-6 flex flex-col justify-between min-h-[420px]">
          <div className="flex items-center justify-between pb-4 border-b border-slate-200">
            <h2 className="font-display text-lg font-semibold text-slate-900">Generated Video Output</h2>
            {videoSrc && (
              <button
                type="button"
                disabled={isDownloading}
                onClick={async () => {
                  setIsDownloading(true);
                  try {
                    await downloadMediaFromUrl(
                      videoSrc,
                      `personalab-${aspectRatio === '9:16' ? 'portrait' : 'landscape'}`,
                      'mp4'
                    );
                  } finally {
                    setIsDownloading(false);
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isDownloading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Download Video
              </button>
            )}
          </div>

          <div className="flex-1 flex items-center justify-center py-6">
            {videoSrc ? (
              <video
                src={videoSrc}
                controls
                autoPlay
                loop
                playsInline
                className={`rounded-lg bg-slate-950 border border-slate-200 ${
                  aspectRatio === '9:16' ? 'max-h-[440px] aspect-[9/16]' : 'w-full aspect-video'
                }`}
              />
            ) : (
              <div className="text-center max-w-sm space-y-2 text-slate-500">
                <Video className="w-8 h-8 mx-auto text-slate-400" aria-hidden="true" />
                <p className="text-sm font-medium text-slate-700">No video generated yet</p>
                <p className="text-xs leading-relaxed">
                  Choose Animate Photo or Text to Video, pick 16:9 or 9:16, and run Omni Flash video generation.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
