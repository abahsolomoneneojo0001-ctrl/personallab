import JSZip from 'jszip';
import { DETECTION_SIGNALS } from '../data/forensicSignals';
import type { ChatMessage, PersonaProfile } from '../types/persona';
import { slugifyFilename } from './media';

export type ExportReportFormat = 'both' | 'markdown' | 'json';

export interface AudioClipDescriptor {
  id: string;
  indexLabel: string;
  filename: string;
  mimeType: string;
  base64: string;
  textExcerpt: string;
  timestamp: string;
  byteLength: number;
}

export interface BundleExportOptions {
  profile: PersonaProfile;
  messages: ChatMessage[];
  activeAudioBase64: string | null;
  activeAudioMimeType: string;
  activeSpeechText: string;
  checkedSignals: Record<string, boolean>;
  includeConversation: boolean;
  includeAudio: boolean;
  selectedClipIds: string[];
  includeForensicReport: boolean;
  includePortraitMedia: boolean;
  includeManifest: boolean;
  reportFormat: ExportReportFormat;
  stageNotes?: {
    isPreset?: boolean;
  };
}

export interface ExportManifestEntry {
  path: string;
  category: 'manifest' | 'conversation' | 'audio' | 'forensics' | 'media';
  approxBytes: number;
}

function extensionForAudioMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('mp4') || lower.includes('aac')) return 'm4a';
  if (lower.includes('webm')) return 'webm';
  return 'wav';
}

function extensionForImageMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  return 'jpg';
}

export function base64ToUint8Array(base64OrDataUrl: string): Uint8Array {
  const commaIdx = base64OrDataUrl.indexOf(',');
  const rawBase64 = commaIdx !== -1 ? base64OrDataUrl.slice(commaIdx + 1) : base64OrDataUrl;
  const binary = atob(rawBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function estimateBase64Bytes(base64OrDataUrl: string): number {
  const commaIdx = base64OrDataUrl.indexOf(',');
  const raw = commaIdx !== -1 ? base64OrDataUrl.slice(commaIdx + 1) : base64OrDataUrl;
  const padding = raw.endsWith('==') ? 2 : raw.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((raw.length * 3) / 4) - padding);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function collectSynthesizedAudioClips(
  profile: PersonaProfile,
  messages: ChatMessage[],
  activeAudioBase64: string | null,
  activeAudioMimeType: string,
  activeSpeechText: string
): AudioClipDescriptor[] {
  const clips: AudioClipDescriptor[] = [];
  const seenBase64Prefixes = new Set<string>();
  const slug = slugifyFilename(profile.displayName, 'persona');

  let clipNum = 1;
  for (const msg of messages) {
    if (!msg.audioBase64) continue;
    const mime = msg.audioMimeType || 'audio/wav';
    const ext = extensionForAudioMime(mime);
    const numStr = String(clipNum).padStart(2, '0');
    const roleTag = clipNum === 1 ? 'greeting' : 'reply';
    const filename = `audio/${numStr}-${slug}-${roleTag}.${ext}`;
    const excerpt = msg.text.length > 72 ? `${msg.text.slice(0, 72)}...` : msg.text;
    clips.push({
      id: msg.id,
      indexLabel: `${numStr}`,
      filename,
      mimeType: mime,
      base64: msg.audioBase64,
      textExcerpt: excerpt,
      timestamp: msg.timestamp,
      byteLength: estimateBase64Bytes(msg.audioBase64),
    });
    seenBase64Prefixes.add(msg.audioBase64.slice(0, 96));
    clipNum += 1;
  }

  if (activeAudioBase64 && !seenBase64Prefixes.has(activeAudioBase64.slice(0, 96))) {
    const ext = extensionForAudioMime(activeAudioMimeType || 'audio/wav');
    const numStr = String(clipNum).padStart(2, '0');
    clips.push({
      id: 'active-stage-audio',
      indexLabel: `${numStr}`,
      filename: `audio/${numStr}-${slug}-stage-active.${ext}`,
      mimeType: activeAudioMimeType || 'audio/wav',
      base64: activeAudioBase64,
      textExcerpt: activeSpeechText
        ? activeSpeechText.length > 72
          ? `${activeSpeechText.slice(0, 72)}...`
          : activeSpeechText
        : 'Current active stage audio buffer',
      timestamp: 'Current',
      byteLength: estimateBase64Bytes(activeAudioBase64),
    });
  }

  return clips;
}

export function buildConversationMarkdown(
  profile: PersonaProfile,
  messages: ChatMessage[],
  clipsByMessageId: Map<string, AudioClipDescriptor>
): string {
  const lines: string[] = [
    `# Conversation Transcript — ${profile.displayName}`,
    '',
    `- **Role / Archetype:** ${profile.roleTitle}`,
    `- **Era / Setting:** ${profile.eraOrSetting}`,
    `- **Synthesis Attribution:** AI Simulation · Educational Use`,
    `- **Voice Profile:** ${profile.recommendedVoice}`,
    `- **Total Turns:** ${messages.length}`,
    '',
    '---',
    '',
  ];

  messages.forEach((msg, index) => {
    const speaker = msg.role === 'user' ? 'User' : `${profile.displayName} (AI Simulation)`;
    const linkedClip = clipsByMessageId.get(msg.id);
    lines.push(`### ${index + 1}. ${speaker} · ${msg.timestamp}`);
    lines.push('');
    lines.push(msg.text);
    if (linkedClip) {
      lines.push('');
      lines.push(`> Linked Audio Clip: \`${linkedClip.filename}\` (${formatBytes(linkedClip.byteLength)})`);
    }
    lines.push('');
  });

  return lines.join('\n');
}

export function buildForensicReportMarkdown(
  profile: PersonaProfile,
  checkedSignals: Record<string, boolean>,
  exportedAtIso: string
): string {
  const verifiedCount = DETECTION_SIGNALS.filter((s) => Boolean(checkedSignals[s.id])).length;

  const lines: string[] = [
    `# Forensic & Media Literacy Report — ${profile.displayName}`,
    '',
    `- **Generated:** ${exportedAtIso}`,
    `- **Subject Label:** ${profile.displayName} (${profile.roleTitle})`,
    `- **Context / Setting:** ${profile.eraOrSetting}`,
    `- **Source Media Type:** ${profile.sourceMediaType === 'video' ? 'Uploaded Reference Video Frame' : profile.isPreset ? 'Curated Educational Archetype Portrait' : 'Uploaded Still Portrait'}`,
    `- **Neural Voice Target:** ${profile.recommendedVoice}`,
    `- **Checklist Verification Progress:** ${verifiedCount}/${DETECTION_SIGNALS.length} signals inspected`,
    '',
    '## 1. Visual Cue Extraction',
    '',
    `- **Facial Expression:** ${profile.visualCues.expression}`,
    `- **Lighting Direction:** ${profile.visualCues.lightingDirection}`,
    `- **Wardrobe & Props:** ${profile.visualCues.wardrobeAndProps}`,
    `- **Framing Summary:** ${profile.visualCues.framingSummary}`,
    '',
    '## 2. Persona Conditioning & Vocal Profile',
    '',
    `- **Speaking Style:** ${profile.speakingStyle}`,
    `- **Voice Direction Prompt:** ${profile.voiceStylePrompt}`,
    '',
    '## 3. Media-Specific Forensic Observations',
    '',
  ];

  profile.forensicNotes.forEach((note, idx) => {
    lines.push(`### 3.${idx + 1} ${note.title}`);
    lines.push('');
    lines.push(note.observation);
    lines.push('');
  });

  lines.push('## 4. Deepfake Literacy Checklist Status');
  lines.push('');
  DETECTION_SIGNALS.forEach((sig) => {
    const mark = checkedSignals[sig.id] ? 'x' : ' ';
    lines.push(`- [${mark}] **${sig.title}** — ${sig.detail}`);
  });
  lines.push('');
  lines.push('---');
  lines.push(
    'This report documents synthetic media pipeline states for educational media literacy and attribution transparency.'
  );

  return lines.join('\n');
}

export function getPlannedManifestEntries(options: BundleExportOptions): ExportManifestEntry[] {
  const entries: ExportManifestEntry[] = [];
  const clips = collectSynthesizedAudioClips(
    options.profile,
    options.messages,
    options.activeAudioBase64,
    options.activeAudioMimeType,
    options.activeSpeechText
  );
  const clipMap = new Map(clips.map((c) => [c.id, c]));

  if (options.includeManifest) {
    entries.push({ path: 'README.txt', category: 'manifest', approxBytes: 1200 });
  }

  if (options.includeConversation) {
    const mdBytes = buildConversationMarkdown(options.profile, options.messages, clipMap).length;
    if (options.reportFormat === 'both' || options.reportFormat === 'markdown') {
      entries.push({ path: 'conversation/transcript.md', category: 'conversation', approxBytes: mdBytes });
    }
    if (options.reportFormat === 'both' || options.reportFormat === 'json') {
      entries.push({
        path: 'conversation/transcript.json',
        category: 'conversation',
        approxBytes: Math.round(mdBytes * 1.15) + 120,
      });
    }
  }

  if (options.includeAudio) {
    const selectedSet = new Set(options.selectedClipIds);
    for (const clip of clips) {
      if (selectedSet.has(clip.id)) {
        entries.push({
          path: clip.filename,
          category: 'audio',
          approxBytes: clip.byteLength,
        });
      }
    }
  }

  if (options.includeForensicReport) {
    const forensicMd = buildForensicReportMarkdown(
      options.profile,
      options.checkedSignals,
      new Date().toISOString()
    );
    if (options.reportFormat === 'both' || options.reportFormat === 'markdown') {
      entries.push({
        path: 'forensics/forensic-report.md',
        category: 'forensics',
        approxBytes: forensicMd.length,
      });
    }
    if (options.reportFormat === 'both' || options.reportFormat === 'json') {
      entries.push({
        path: 'forensics/forensic-report.json',
        category: 'forensics',
        approxBytes: Math.round(forensicMd.length * 1.1) + 160,
      });
    }
  }

  if (options.includePortraitMedia && options.profile.portraitSrc) {
    const estPortrait = options.profile.portraitSrc.startsWith('data:')
      ? estimateBase64Bytes(options.profile.portraitSrc)
      : 45_000;
    entries.push({
      path: 'media/portrait.jpg',
      category: 'media',
      approxBytes: estPortrait,
    });
  }

  return entries;
}

export async function buildSimulationExportZip(
  options: BundleExportOptions
): Promise<{ blob: Blob; filename: string; fileCount: number }> {
  const zip = new JSZip();
  const exportedAt = new Date().toISOString();
  const slug = slugifyFilename(options.profile.displayName, 'persona');
  const dateTag = exportedAt.slice(0, 10);

  const allClips = collectSynthesizedAudioClips(
    options.profile,
    options.messages,
    options.activeAudioBase64,
    options.activeAudioMimeType,
    options.activeSpeechText
  );
  const selectedClipSet = new Set(options.selectedClipIds);
  const selectedClips = options.includeAudio
    ? allClips.filter((c) => selectedClipSet.has(c.id))
    : [];
  const clipByMsgId = new Map<string, AudioClipDescriptor>();
  for (const clip of selectedClips) {
    clipByMsgId.set(clip.id, clip);
  }

  const includedFiles: string[] = [];

  if (options.includeConversation) {
    if (options.reportFormat === 'both' || options.reportFormat === 'markdown') {
      const md = buildConversationMarkdown(options.profile, options.messages, clipByMsgId);
      zip.file('conversation/transcript.md', md);
      includedFiles.push('conversation/transcript.md');
    }

    if (options.reportFormat === 'both' || options.reportFormat === 'json') {
      const jsonPayload = {
        exportedAt,
        persona: {
          id: options.profile.id,
          displayName: options.profile.displayName,
          roleTitle: options.profile.roleTitle,
          eraOrSetting: options.profile.eraOrSetting,
          recommendedVoice: options.profile.recommendedVoice,
        },
        messages: options.messages.map((m, idx) => ({
          turn: idx + 1,
          id: m.id,
          role: m.role,
          speakerLabel: m.role === 'user' ? 'User' : `${options.profile.displayName} (AI Simulation)`,
          timestamp: m.timestamp,
          text: m.text,
          audioClipFile: clipByMsgId.get(m.id)?.filename ?? null,
        })),
      };
      zip.file('conversation/transcript.json', JSON.stringify(jsonPayload, null, 2));
      includedFiles.push('conversation/transcript.json');
    }
  }

  if (options.includeAudio && selectedClips.length > 0) {
    for (const clip of selectedClips) {
      const bytes = base64ToUint8Array(clip.base64);
      zip.file(clip.filename, bytes, { binary: true });
      includedFiles.push(clip.filename);
    }
  }

  if (options.includeForensicReport) {
    if (options.reportFormat === 'both' || options.reportFormat === 'markdown') {
      const reportMd = buildForensicReportMarkdown(
        options.profile,
        options.checkedSignals,
        exportedAt
      );
      zip.file('forensics/forensic-report.md', reportMd);
      includedFiles.push('forensics/forensic-report.md');
    }

    if (options.reportFormat === 'both' || options.reportFormat === 'json') {
      const verifiedSignals = DETECTION_SIGNALS.map((sig) => ({
        id: sig.id,
        title: sig.title,
        detail: sig.detail,
        inspected: Boolean(options.checkedSignals[sig.id]),
      }));

      const reportJson = {
        exportedAt,
        disclosure: 'AI Simulation · Educational Synthetic Media Literacy Bundle',
        subject: {
          displayName: options.profile.displayName,
          roleTitle: options.profile.roleTitle,
          eraOrSetting: options.profile.eraOrSetting,
          sourceMediaType: options.profile.sourceMediaType,
          isPresetArchetype: Boolean(options.profile.isPreset),
        },
        visualCues: options.profile.visualCues,
        vocalSynthesis: {
          recommendedVoice: options.profile.recommendedVoice,
          speakingStyle: options.profile.speakingStyle,
          voiceStylePrompt: options.profile.voiceStylePrompt,
        },
        forensicObservations: options.profile.forensicNotes,
        deepfakeLiteracyChecklist: {
          inspectedCount: verifiedSignals.filter((v) => v.inspected).length,
          totalCount: verifiedSignals.length,
          items: verifiedSignals,
        },
      };

      zip.file('forensics/forensic-report.json', JSON.stringify(reportJson, null, 2));
      includedFiles.push('forensics/forensic-report.json');
    }
  }

  if (options.includePortraitMedia && options.profile.portraitSrc) {
    try {
      const res = await fetch(options.profile.portraitSrc);
      if (res.ok) {
        const imgBlob = await res.blob();
        const ext = extensionForImageMime(imgBlob.type || 'image/jpeg');
        const arrayBuf = await imgBlob.arrayBuffer();
        const mediaPath = `media/portrait.${ext}`;
        zip.file(mediaPath, new Uint8Array(arrayBuf), { binary: true });
        includedFiles.push(mediaPath);
      }
    } catch {
      // Skip remote portrait if network/CORS prevents fetching cleanly
    }
  }

  if (options.includeManifest) {
    const manifestLines = [
      `PersonaLab — Educational Simulation & Forensic Export Bundle`,
      `==============================================================`,
      `Exported At:       ${exportedAt}`,
      `Persona Subject:   ${options.profile.displayName}`,
      `Role / Archetype:  ${options.profile.roleTitle}`,
      `Setting / Era:     ${options.profile.eraOrSetting}`,
      `Voice Profile:     ${options.profile.recommendedVoice}`,
      `Total Files:       ${includedFiles.length + 1}`,
      ``,
      `Attribution Notice:`,
      `All dialogue text and audio clips in this archive were synthetically`,
      `generated inside PersonaLab for educational media literacy study.`,
      ``,
      `Archive Contents:`,
      `  - README.txt`,
      ...includedFiles.map((f) => `  - ${f}`),
      ``,
    ];
    zip.file('README.txt', manifestLines.join('\n'));
    includedFiles.unshift('README.txt');
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    blob,
    filename: `${slug}-bundle-${dateTag}.zip`,
    fileCount: includedFiles.length,
  };
}
