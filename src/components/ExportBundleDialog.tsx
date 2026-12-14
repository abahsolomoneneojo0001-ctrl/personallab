import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  FileAudio,
  FileText,
  Image as ImageIcon,
  Loader2,
  MessageSquareText,
  ShieldCheck,
  X,
} from 'lucide-react';
import { DETECTION_SIGNALS } from '../data/forensicSignals';
import type { ChatMessage, PersonaProfile } from '../types/persona';
import {
  buildConversationMarkdown,
  buildForensicReportMarkdown,
  buildSimulationExportZip,
  collectSynthesizedAudioClips,
  formatBytes,
  getPlannedManifestEntries,
  type BundleExportOptions,
  type ExportReportFormat,
} from '../utils/exportBundle';
import { downloadBlob } from '../utils/media';

interface ExportBundleDialogProps {
  open: boolean;
  profile: PersonaProfile;
  messages: ChatMessage[];
  activeAudioBase64: string | null;
  activeAudioMimeType: string;
  activeSpeechText: string;
  checkedSignals: Record<string, boolean>;
  onClose: () => void;
}

type PreviewTab = 'files' | 'transcript' | 'forensics';

export function ExportBundleDialog({
  open,
  profile,
  messages,
  activeAudioBase64,
  activeAudioMimeType,
  activeSpeechText,
  checkedSignals,
  onClose,
}: ExportBundleDialogProps) {
  const availableClips = useMemo(
    () =>
      collectSynthesizedAudioClips(
        profile,
        messages,
        activeAudioBase64,
        activeAudioMimeType,
        activeSpeechText
      ),
    [profile, messages, activeAudioBase64, activeAudioMimeType, activeSpeechText]
  );

  const [includeConversation, setIncludeConversation] = useState(true);
  const [includeAudio, setIncludeAudio] = useState(true);
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([]);
  const [includeForensicReport, setIncludeForensicReport] = useState(true);
  const [includePortraitMedia, setIncludePortraitMedia] = useState(true);
  const [includeManifest, setIncludeManifest] = useState(true);
  const [reportFormat, setReportFormat] = useState<ExportReportFormat>('both');
  const [previewTab, setPreviewTab] = useState<PreviewTab>('files');

  const [isBuildingZip, setIsBuildingZip] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [lastDownloadedFile, setLastDownloadedFile] = useState<string | null>(null);

  // Sync available audio clips whenever dialog opens or clips list grows
  useEffect(() => {
    if (open) {
      setSelectedClipIds(availableClips.map((c) => c.id));
      setExportError(null);
      setLastDownloadedFile(null);
    }
  }, [open, availableClips]);

  // Close on Escape key
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !isBuildingZip) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isBuildingZip, onClose]);

  const exportOptions: BundleExportOptions = useMemo(
    () => ({
      profile,
      messages,
      activeAudioBase64,
      activeAudioMimeType,
      activeSpeechText,
      checkedSignals,
      includeConversation,
      includeAudio: includeAudio && availableClips.length > 0,
      selectedClipIds,
      includeForensicReport,
      includePortraitMedia,
      includeManifest,
      reportFormat,
    }),
    [
      profile,
      messages,
      activeAudioBase64,
      activeAudioMimeType,
      activeSpeechText,
      checkedSignals,
      includeConversation,
      includeAudio,
      availableClips.length,
      selectedClipIds,
      includeForensicReport,
      includePortraitMedia,
      includeManifest,
      reportFormat,
    ]
  );

  const manifestEntries = useMemo(
    () => getPlannedManifestEntries(exportOptions),
    [exportOptions]
  );

  const estimatedTotalBytes = useMemo(
    () => manifestEntries.reduce((sum, entry) => sum + entry.approxBytes, 0),
    [manifestEntries]
  );

  const transcriptPreview = useMemo(() => {
    const clipMap = new Map(
      availableClips
        .filter((c) => selectedClipIds.includes(c.id))
        .map((c) => [c.id, c])
    );
    return buildConversationMarkdown(profile, messages, clipMap);
  }, [profile, messages, availableClips, selectedClipIds]);

  const forensicPreview = useMemo(
    () => buildForensicReportMarkdown(profile, checkedSignals, new Date().toISOString()),
    [profile, checkedSignals]
  );

  if (!open) return null;

  const verifiedSignalCount = DETECTION_SIGNALS.filter((s) =>
    Boolean(checkedSignals[s.id])
  ).length;

  const toggleClip = (id: string) => {
    setSelectedClipIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleDownloadBundle = async () => {
    if (manifestEntries.length === 0 || isBuildingZip) return;
    setIsBuildingZip(true);
    setExportError(null);
    setLastDownloadedFile(null);

    try {
      const result = await buildSimulationExportZip(exportOptions);
      downloadBlob(result.blob, result.filename);
      setLastDownloadedFile(`${result.filename} (${result.fileCount} files)`);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to assemble ZIP export.');
    } finally {
      setIsBuildingZip(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-bundle-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBuildingZip) onClose();
      }}
    >
      <div className="bg-white rounded-xl border border-slate-200 max-w-4xl w-full max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50/70">
          <div className="min-w-0">
            <h2
              id="export-bundle-title"
              className="font-display text-lg font-semibold text-slate-900 truncate"
            >
              Export Simulation Bundle
            </h2>
            <p className="text-xs text-slate-500 font-mono tabular-nums truncate">
              {profile.displayName} · {manifestEntries.length} files queued · ~
              {formatBytes(estimatedTotalBytes)}
            </p>
          </div>
          <button
            type="button"
            disabled={isBuildingZip}
            onClick={onClose}
            aria-label="Close export dialog"
            className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-600 cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Package Contents Selection */}
          <div className="lg:col-span-7 space-y-5">
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-700">
                Included Artifacts
              </h3>

              {/* Conversation History */}
              <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 hover:bg-slate-50/70 transition-colors cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeConversation}
                  onChange={(e) => setIncludeConversation(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 accent-sky-600 cursor-pointer"
                />
                <MessageSquareText
                  className="w-4 h-4 text-sky-700 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900">
                      Conversation History
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-500">
                      {messages.length} {messages.length === 1 ? 'turn' : 'turns'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Timestamped dialogue turns with AI simulation attribution and clip links.
                  </p>
                </div>
              </label>

              {/* Synthesized Audio Clips */}
              <div className="p-3.5 rounded-lg border border-slate-200 space-y-3">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeAudio && availableClips.length > 0}
                    disabled={availableClips.length === 0}
                    onChange={(e) => setIncludeAudio(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 accent-sky-600 cursor-pointer disabled:opacity-40"
                  />
                  <FileAudio
                    className="w-4 h-4 text-sky-700 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-900">
                        Synthesized Audio Clips
                      </span>
                      <span className="text-xs font-mono tabular-nums text-slate-500">
                        {availableClips.length === 0
                          ? '0 clips cached'
                          : `${selectedClipIds.length}/${availableClips.length} selected`}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {availableClips.length > 0
                        ? 'Individual 24 kHz neural speech audio files packaged in /audio/.'
                        : 'No audio clips synthesized yet — click Play Reply on persona messages to capture clips.'}
                    </p>
                  </div>
                </label>

                {availableClips.length > 0 && includeAudio && (
                  <div className="pt-2.5 border-t border-slate-100 space-y-2 pl-7">
                    {availableClips.length > 1 && (
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span>Select individual clips</span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setSelectedClipIds(availableClips.map((c) => c.id))}
                            className="text-sky-700 hover:text-sky-800 font-medium cursor-pointer"
                          >
                            Select All
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedClipIds([])}
                            className="text-slate-600 hover:text-slate-900 font-medium cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="max-h-32 overflow-y-auto space-y-1.5 pr-1">
                      {availableClips.map((clip) => {
                        const checked = selectedClipIds.includes(clip.id);
                        return (
                          <label
                            key={clip.id}
                            className="flex items-center justify-between gap-2 text-xs py-1 px-2 rounded hover:bg-slate-50 cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleClip(clip.id)}
                                className="rounded border-slate-300 accent-sky-600 shrink-0 cursor-pointer"
                              />
                              <span className="font-mono text-slate-500 shrink-0">
                                {clip.indexLabel}
                              </span>
                              <span className="text-slate-700 truncate">{clip.textExcerpt}</span>
                            </span>
                            <span className="font-mono tabular-nums text-slate-500 shrink-0">
                              {formatBytes(clip.byteLength)}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Forensic Analysis Report */}
              <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 hover:bg-slate-50/70 transition-colors cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeForensicReport}
                  onChange={(e) => setIncludeForensicReport(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 accent-sky-600 cursor-pointer"
                />
                <ShieldCheck
                  className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900">
                      Forensic Analysis Report
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-500">
                      {profile.forensicNotes.length} notes · {verifiedSignalCount}/
                      {DETECTION_SIGNALS.length} verified
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Visual lighting/framing observations, voice direction prompt, and deepfake literacy checklist status.
                  </p>
                </div>
              </label>

              {/* Portrait Reference & Manifest */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 hover:bg-slate-50/70 transition-colors cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includePortraitMedia}
                    onChange={(e) => setIncludePortraitMedia(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 accent-sky-600 cursor-pointer"
                  />
                  <ImageIcon
                    className="w-4 h-4 text-slate-600 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900">Source Portrait</div>
                    <p className="text-xs text-slate-500">Include reference image</p>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 hover:bg-slate-50/70 transition-colors cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeManifest}
                    onChange={(e) => setIncludeManifest(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 accent-sky-600 cursor-pointer"
                  />
                  <FileText
                    className="w-4 h-4 text-slate-600 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900">Bundle Manifest</div>
                    <p className="text-xs text-slate-500">Include README.txt</p>
                  </div>
                </label>
              </div>
            </div>

            {/* Report Format Selector */}
            <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-slate-800">Document Format</div>
                <p className="text-xs text-slate-500">
                  Applies to transcript and forensic report files
                </p>
              </div>

              <div className="inline-flex items-center p-1 rounded-lg bg-slate-100">
                {[
                  { id: 'both' as const, label: 'Markdown + JSON' },
                  { id: 'markdown' as const, label: 'Markdown' },
                  { id: 'json' as const, label: 'JSON' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setReportFormat(opt.id)}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      reportFormat === opt.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right Column: Live Package Inspection */}
          <div className="lg:col-span-5 flex flex-col border border-slate-200 rounded-lg overflow-hidden bg-slate-50/60 min-h-[340px]">
            <div className="p-2 border-b border-slate-200 bg-white flex items-center gap-1">
              {[
                { id: 'files' as const, label: `Contents (${manifestEntries.length})` },
                { id: 'forensics' as const, label: 'Forensic Report' },
                { id: 'transcript' as const, label: 'Transcript' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPreviewTab(tab.id)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    previewTab === tab.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex-1 p-4 overflow-y-auto max-h-[360px]">
              {previewTab === 'files' && (
                <div className="space-y-2">
                  {manifestEntries.length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center">
                      Select at least one artifact on the left to build a ZIP package.
                    </p>
                  ) : (
                    manifestEntries.map((entry) => (
                      <div
                        key={entry.path}
                        className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-slate-200/70 last:border-b-0"
                      >
                        <span className="font-mono text-slate-800 truncate">{entry.path}</span>
                        <span className="font-mono tabular-nums text-slate-500 shrink-0">
                          ~{formatBytes(entry.approxBytes)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}

              {previewTab === 'forensics' && (
                <pre className="text-xs font-mono text-slate-700 whitespace-pre-wrap leading-relaxed">
                  {forensicPreview}
                </pre>
              )}

              {previewTab === 'transcript' && (
                <pre className="text-xs font-mono text-slate-700 whitespace-pre-wrap leading-relaxed">
                  {transcriptPreview}
                </pre>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs min-w-0">
            {exportError ? (
              <span className="text-red-600 font-medium">{exportError}</span>
            ) : lastDownloadedFile ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Downloaded {lastDownloadedFile}
              </span>
            ) : (
              <span className="text-slate-500">
                All files are packaged locally into a compressed ZIP archive.
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={isBuildingZip}
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              Close
            </button>
            <button
              type="button"
              disabled={manifestEntries.length === 0 || isBuildingZip}
              onClick={() => void handleDownloadBundle()}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isBuildingZip ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  Packaging ZIP...
                </>
              ) : (
                <>
                  <Archive className="w-4 h-4" aria-hidden="true" />
                  Download ZIP Bundle
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
