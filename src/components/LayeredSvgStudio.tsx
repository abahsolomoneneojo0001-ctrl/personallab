import { useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  Layers,
  Eye,
  EyeOff,
  ArrowUp,
  ArrowDown,
  Download,
  Loader2,
  AlertCircle,
  Save,
  Check,
} from 'lucide-react';
import type { PersonaProfile } from '../types/persona';
import { urlToBase64 } from '../utils/media';

interface LayeredSvgStudioProps {
  activePersona: PersonaProfile | null;
  isSignedIn: boolean;
  onSaveSvgProject: (title: string, prompt: string, svgMarkup: string) => Promise<void>;
}

interface SvgLayerItem {
  id: string;
  label: string;
  visible: boolean;
  fill: string;
  stroke: string;
}

interface SvgTextItem {
  index: number;
  value: string;
}

export function LayeredSvgStudio({
  activePersona,
  isSignedIn,
  onSaveSvgProject,
}: LayeredSvgStudioProps) {
  const [prompt, setPrompt] = useState(
    'Educational cutaway diagram of a vintage telegraph brass relay and electromagnetic coil with clean labeled callouts'
  );
  const [usePersonaRef, setUsePersonaRef] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rawSanitizedSvg, setRawSanitizedSvg] = useState<string>('');
  const [layers, setLayers] = useState<SvgLayerItem[]>([]);
  const [texts, setTexts] = useState<SvgTextItem[]>([]);
  const [layerOrder, setLayerOrder] = useState<string[]>([]);
  const [savedNotice, setSavedNotice] = useState(false);

  const parseSvgStructure = (cleanSvg: string) => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(cleanSvg, 'image/svg+xml');
    const svgEl = doc.querySelector('svg');
    if (!svgEl) return;

    const groupEls = Array.from(svgEl.children).filter((el) => el.tagName.toLowerCase() === 'g');
    const nextLayers: SvgLayerItem[] = groupEls.map((g, idx) => {
      const id = g.getAttribute('id') || `layer-${idx + 1}`;
      g.setAttribute('id', id);
      const firstShape = g.querySelector('path, rect, circle, ellipse, polygon');
      const fill = g.getAttribute('fill') || firstShape?.getAttribute('fill') || '#0284c7';
      const stroke = g.getAttribute('stroke') || firstShape?.getAttribute('stroke') || '#0f172a';
      return {
        id,
        label: g.getAttribute('aria-label') || id,
        visible: g.getAttribute('display') !== 'none',
        fill: /^#[0-9a-fA-F]{3,8}$/.test(fill) ? fill : '#0284c7',
        stroke: /^#[0-9a-fA-F]{3,8}$/.test(stroke) ? stroke : '#0f172a',
      };
    });

    const textEls = Array.from(svgEl.querySelectorAll('text'));
    const nextTexts: SvgTextItem[] = textEls.map((t, index) => ({
      index,
      value: t.textContent || '',
    }));

    setRawSanitizedSvg(new XMLSerializer().serializeToString(svgEl));
    setLayers(nextLayers);
    setLayerOrder(nextLayers.map((l) => l.id));
    setTexts(nextTexts);
  };

  const editedSvgMarkup = useMemo(() => {
    if (!rawSanitizedSvg) return '';
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawSanitizedSvg, 'image/svg+xml');
    const svgEl = doc.querySelector('svg');
    if (!svgEl) return rawSanitizedSvg;

    svgEl.setAttribute('width', '100%');
    svgEl.setAttribute('height', '100%');

    // Reorder <g> layers
    const layerMap = new Map<string, Element>();
    Array.from(svgEl.children)
      .filter((el) => el.tagName.toLowerCase() === 'g')
      .forEach((el) => {
        const id = el.getAttribute('id');
        if (id) layerMap.set(id, el);
      });

    for (const id of layerOrder) {
      const el = layerMap.get(id);
      if (el) {
        svgEl.appendChild(el);
      }
    }

    // Apply visibility and colors
    for (const layer of layers) {
      const el = layerMap.get(layer.id);
      if (!el) continue;
      el.setAttribute('display', layer.visible ? 'inline' : 'none');
      el.setAttribute('data-custom-fill', layer.fill);
      const shapes = el.querySelectorAll('path, rect, circle, ellipse, polygon');
      shapes.forEach((shape) => {
        if (shape.getAttribute('fill') && shape.getAttribute('fill') !== 'none') {
          shape.setAttribute('fill', layer.fill);
        }
        if (shape.getAttribute('stroke') && shape.getAttribute('stroke') !== 'none') {
          shape.setAttribute('stroke', layer.stroke);
        }
      });
    }

    // Apply live text edits
    const textEls = Array.from(svgEl.querySelectorAll('text'));
    texts.forEach((t) => {
      if (textEls[t.index]) {
        textEls[t.index].textContent = t.value;
      }
    });

    const serialized = new XMLSerializer().serializeToString(svgEl);
    return DOMPurify.sanitize(serialized, { USE_PROFILES: { svg: true } });
  }, [rawSanitizedSvg, layers, layerOrder, texts]);

  useEffect(() => {
    setSavedNotice(false);
  }, [editedSvgMarkup]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || isGenerating) return;

    setIsGenerating(true);
    setErrorMsg(null);

    try {
      let imageBase64: string | undefined;
      let imageMimeType: string | undefined;

      if (usePersonaRef && activePersona?.portraitSrc) {
        if (activePersona.portraitSrc.startsWith('data:')) {
          imageBase64 = activePersona.portraitSrc;
          imageMimeType = 'image/jpeg';
        } else {
          const loaded = await urlToBase64(activePersona.portraitSrc);
          imageBase64 = loaded.base64;
          imageMimeType = loaded.mimeType;
        }
      }

      const res = await fetch('/api/svg-layers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: prompt.trim(),
          imageBase64,
          imageMimeType,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Layered SVG generation failed.');
      }

      const sanitized = DOMPurify.sanitize(String(data.svg || ''), {
        USE_PROFILES: { svg: true },
      });
      parseSvgStructure(sanitized);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate layered SVG.');
    } finally {
      setIsGenerating(false);
    }
  };

  const moveLayer = (id: string, dir: -1 | 1) => {
    setLayerOrder((prev) => {
      const idx = prev.indexOf(id);
      const nextIdx = idx + dir;
      if (idx === -1 || nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const downloadSvg = () => {
    if (!editedSvgMarkup) return;
    const blob = new Blob([editedSvgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'personalab-layered-graphic.svg';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSave = async () => {
    if (!editedSvgMarkup) return;
    try {
      await onSaveSvgProject(prompt.slice(0, 80) || 'Layered Graphic', prompt, editedSvgMarkup);
      setSavedNotice(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save SVG project.');
    }
  };

  return (
    <div className="space-y-8">
      <section className="space-y-2 max-w-3xl">
        <p className="text-sm font-medium text-sky-700">Nano Banana 3 · Editable Vector Layers</p>
        <h1 className="font-display text-3xl font-semibold text-slate-900">
          Generate &amp; Edit Layered Educational Diagrams
        </h1>
        <p className="text-sm text-slate-600 leading-relaxed">
          Generate sanitized <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">image/svg+xml</code> diagrams with <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">gemini-nano-banana-3</code>, toggle and reorder <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">&lt;g&gt;</code> layers, edit label text live, restyle colors, and export clean <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">.svg</code> files.
        </p>
      </section>

      {errorMsg && (
        <div role="alert" className="flex items-start gap-3 p-4 rounded-xl bg-red-50 border border-red-200 text-red-900 text-sm">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>{errorMsg}</div>
        </div>
      )}

      <form onSubmit={handleGenerate} className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="svg-prompt" className="block text-sm font-medium text-slate-800">
            Vector Illustration Prompt
          </label>
          <textarea
            id="svg-prompt"
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          {activePersona ? (
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={usePersonaRef}
                onChange={(e) => setUsePersonaRef(e.target.checked)}
                className="rounded border-slate-300 text-sky-600"
              />
              Use active persona portrait ({activePersona.displayName}) as visual reference
            </label>
          ) : (
            <span className="text-xs text-slate-500">
              Requires a billing-enabled API key in Settings &gt; Secrets for Nano Banana 3.
            </span>
          )}

          <button
            type="submit"
            disabled={isGenerating || !prompt.trim()}
            className="px-4 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                Generating Layers...
              </>
            ) : (
              <>
                <Layers className="w-4 h-4" aria-hidden="true" />
                Generate Layered SVG
              </>
            )}
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-6 flex flex-col justify-between min-h-[420px]">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200">
            <h2 className="font-display text-lg font-semibold text-slate-900">SVG Stage Preview</h2>
            <div className="flex items-center gap-2">
              {isSignedIn && editedSvgMarkup && (
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {savedNotice ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Save className="w-3.5 h-3.5" />}
                  {savedNotice ? 'Saved' : 'Save to Cloud'}
                </button>
              )}
              <button
                type="button"
                disabled={!editedSvgMarkup}
                onClick={downloadSvg}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Export .svg
              </button>
            </div>
          </div>

          <div className="flex-1 flex items-center justify-center py-6">
            {editedSvgMarkup ? (
              <div
                className="w-full max-w-[540px] aspect-square border border-slate-100 rounded-lg bg-slate-50/50 p-4 flex items-center justify-center overflow-hidden"
                dangerouslySetInnerHTML={{ __html: editedSvgMarkup }}
              />
            ) : (
              <div className="text-center max-w-sm space-y-2 text-slate-500">
                <Layers className="w-8 h-8 mx-auto text-slate-400" aria-hidden="true" />
                <p className="text-sm font-medium text-slate-700">No SVG layers loaded yet</p>
                <p className="text-xs leading-relaxed">
                  Enter a diagram prompt above and generate an editable vector illustration. Every returned SVG is sanitized via DOMPurify before mounting.
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-6 space-y-6">
          <div className="space-y-3">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Layer Stack ({layerOrder.length})
            </h2>
            {layerOrder.length === 0 ? (
              <p className="text-xs text-slate-500">Generated &lt;g&gt; layers will appear here for toggling, reordering, and recoloring.</p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {layerOrder.map((id, idx) => {
                  const layer = layers.find((l) => l.id === id);
                  if (!layer) return null;
                  return (
                    <div
                      key={id}
                      className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={() =>
                            setLayers((prev) =>
                              prev.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l))
                            )
                          }
                          aria-label={`Toggle ${layer.label}`}
                          className="p-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          {layer.visible ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4 text-slate-400" />}
                        </button>
                        <span className="text-xs font-medium text-slate-900 truncate">{layer.label}</span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          type="color"
                          title="Layer Fill"
                          value={layer.fill}
                          onChange={(e) =>
                            setLayers((prev) =>
                              prev.map((l) => (l.id === id ? { ...l, fill: e.target.value } : l))
                            )
                          }
                          className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                        />
                        <input
                          type="color"
                          title="Layer Stroke"
                          value={layer.stroke}
                          onChange={(e) =>
                            setLayers((prev) =>
                              prev.map((l) => (l.id === id ? { ...l, stroke: e.target.value } : l))
                            )
                          }
                          className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                        />
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveLayer(id, -1)}
                          aria-label="Move layer up"
                          className="p-1 rounded hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === layerOrder.length - 1}
                          onClick={() => moveLayer(id, 1)}
                          aria-label="Move layer down"
                          className="p-1 rounded hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-3 pt-4 border-t border-slate-200">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Editable &lt;text&gt; Labels ({texts.length})
            </h3>
            {texts.length === 0 ? (
              <p className="text-xs text-slate-500">Any SVG &lt;text&gt; elements will be editable live here.</p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {texts.map((t) => (
                  <input
                    key={t.index}
                    type="text"
                    value={t.value}
                    onChange={(e) =>
                      setTexts((prev) =>
                        prev.map((item) =>
                          item.index === t.index ? { ...item, value: e.target.value } : item
                        )
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
