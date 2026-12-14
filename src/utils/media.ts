export async function fileToBase64(file: File): Promise<{ base64: string; dataUrl: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      resolve({
        base64,
        dataUrl,
        mimeType: file.type || 'image/jpeg',
      });
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

export function slugifyFilename(input: string, fallback = 'personalab'): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

function extensionForMime(mimeType: string, fallbackExt: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('mp4')) return 'mp4';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('quicktime') || lower.includes('mov')) return 'mov';
  return fallbackExt;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadBase64Media(
  base64OrDataUrl: string,
  mimeType: string,
  filenameBase: string,
  fallbackExt = 'wav'
): void {
  const commaIdx = base64OrDataUrl.indexOf(',');
  const rawBase64 = commaIdx !== -1 ? base64OrDataUrl.slice(commaIdx + 1) : base64OrDataUrl;
  const byteChars = atob(rawBase64);
  const bytes = new Uint8Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) {
    bytes[i] = byteChars.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  const ext = extensionForMime(mimeType, fallbackExt);
  downloadBlob(blob, `${slugifyFilename(filenameBase)}.${ext}`);
}

export async function downloadMediaFromUrl(
  url: string,
  filenameBase: string,
  fallbackExt = 'mp4'
): Promise<void> {
  if (url.startsWith('data:')) {
    const mimeMatch = /^data:([^;,]+)/i.exec(url);
    const mimeType = mimeMatch ? mimeMatch[1] : `video/${fallbackExt}`;
    downloadBase64Media(url, mimeType, filenameBase, fallbackExt);
    return;
  }

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Download fetch failed.');
    const blob = await res.blob();
    const ext = extensionForMime(blob.type || '', fallbackExt);
    downloadBlob(blob, `${slugifyFilename(filenameBase)}.${ext}`);
  } catch {
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slugifyFilename(filenameBase)}.${fallbackExt}`;
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}

export function encodePcm16BytesToWavBlob(pcmChunks: Uint8Array[], sampleRate = 24000): Blob {
  let totalBytes = 0;
  for (const chunk of pcmChunks) {
    totalBytes += chunk.byteLength;
  }

  const buffer = new ArrayBuffer(44 + totalBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + totalBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Audio format = PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate = sampleRate * channels * bytesPerSample
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, totalBytes, true);

  const out = new Uint8Array(buffer, 44);
  let offset = 0;
  for (const chunk of pcmChunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export async function urlToBase64(url: string): Promise<{ base64: string; mimeType: string }> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error('Could not load preset portrait image.');
  }
  const blob = await res.blob();
  const mimeType = blob.type || 'image/jpeg';
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      resolve({ base64, mimeType });
    };
    reader.onerror = () => reject(new Error('Could not encode preset portrait.'));
    reader.readAsDataURL(blob);
  });
}

export async function extractVideoPosterFrame(
  file: File
): Promise<{ frameBase64: string; frameDataUrl: string; videoObjectUrl: string }> {
  const videoObjectUrl = URL.createObjectURL(file);

  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = videoObjectUrl;

    const cleanup = () => {
      video.removeAttribute('src');
      video.load();
    };

    video.onloadedmetadata = () => {
      const targetTime = Number.isFinite(video.duration) && video.duration > 0.6 ? 0.4 : 0;
      video.currentTime = targetTime;
    };

    video.onseeked = () => {
      try {
        const width = video.videoWidth || 720;
        const height = video.videoHeight || 960;
        const maxDim = 960;
        const scale = Math.min(1, maxDim / Math.max(width, height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Unable to initialize canvas for video frame capture.');
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const frameDataUrl = canvas.toDataURL('image/jpeg', 0.88);
        const frameBase64 = frameDataUrl.slice(frameDataUrl.indexOf(',') + 1);
        cleanup();
        resolve({ frameBase64, frameDataUrl, videoObjectUrl });
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    video.onerror = () => {
      cleanup();
      reject(new Error('Could not decode the uploaded video file. Please try MP4 or WebM.'));
    };
  });
}
