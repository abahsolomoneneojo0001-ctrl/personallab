import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Languages, Radio, Send, AlertCircle, Loader2, Download } from 'lucide-react';
import type { PersonaProfile } from '../types/persona';
import { float32ToPcm16Base64, Pcm24kPlayer } from '../utils/liveAudio';
import { downloadBlob, slugifyFilename } from '../utils/media';

interface LiveConversationPanelProps {
  profile: PersonaProfile;
  onLiveSpeakingChange?: (speaking: boolean, energy: number) => void;
}

interface TranscriptEntry {
  id: string;
  speaker: 'You' | 'Persona' | 'Source' | 'Translation';
  text: string;
}

const TARGET_LANGUAGES = [
  { code: 'es', label: 'Spanish (es)' },
  { code: 'fr', label: 'French (fr)' },
  { code: 'de', label: 'German (de)' },
  { code: 'ja', label: 'Japanese (ja)' },
  { code: 'zh', label: 'Mandarin Chinese (zh)' },
  { code: 'pt', label: 'Portuguese (pt)' },
  { code: 'ar', label: 'Arabic (ar)' },
  { code: 'hi', label: 'Hindi (hi)' },
  { code: 'ko', label: 'Korean (ko)' },
  { code: 'it', label: 'Italian (it)' },
];

export function LiveConversationPanel({ profile, onLiveSpeakingChange }: LiveConversationPanelProps) {
  const [mode, setMode] = useState<'voice' | 'translate'>('voice');
  const [targetLang, setTargetLang] = useState('es');
  const [mirrorVoice, setMirrorVoice] = useState(true);
  const [status, setStatus] = useState<'idle' | 'connecting' | 'connected'>('idle');
  const [entries, setEntries] = useState<TranscriptEntry[]>([]);
  const [textTurn, setTextTurn] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hasRecordedAudio, setHasRecordedAudio] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  const inputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const playerRef = useRef<Pcm24kPlayer | null>(null);
  const energyRafRef = useRef<number | null>(null);
  const onSpeakingRef = useRef(onLiveSpeakingChange);
  onSpeakingRef.current = onLiveSpeakingChange;

  const stopSession = () => {
    if (energyRafRef.current !== null) {
      cancelAnimationFrame(energyRafRef.current);
      energyRafRef.current = null;
    }
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (inputCtxRef.current && inputCtxRef.current.state !== 'closed') {
      void inputCtxRef.current.close();
      inputCtxRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    if (playerRef.current) {
      playerRef.current.interrupt();
    }
    setStatus('idle');
    onSpeakingRef.current?.(false, 0);
  };

  useEffect(() => {
    return () => {
      stopSession();
      playerRef.current?.dispose();
      playerRef.current = null;
    };
  }, []);

  const appendTranscript = (speaker: TranscriptEntry['speaker'], text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setEntries((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.speaker === speaker) {
        return [...prev.slice(0, -1), { ...last, text: `${last.text} ${clean}`.trim() }];
      }
      return [...prev.slice(-30), { id: crypto.randomUUID(), speaker, text: clean }];
    });
  };

  const startSession = async () => {
    setErrorMsg(null);
    stopSession();
    setStatus('connecting');

    try {
      if (!playerRef.current) {
        playerRef.current = new Pcm24kPlayer();
      }
      playerRef.current.clearRecording();
      setHasRecordedAudio(false);
      playerRef.current.ensureContext();

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const endpoint = mode === 'voice' ? '/ws/live-voice' : '/ws/live-translate';
      const ws = new WebSocket(`${proto}//${window.location.host}${endpoint}`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (mode === 'voice') {
          ws.send(
            JSON.stringify({
              type: 'start',
              voiceName: profile.recommendedVoice,
              systemInstruction: [
                `You are speaking live in an educational simulation as ${profile.displayName} (${profile.roleTitle}).`,
                `Setting: ${profile.eraOrSetting}.`,
                `Speaking style: ${profile.speakingStyle}.`,
                'Keep spoken replies natural, clear, educational, and 2-3 sentences unless asked for more depth.',
              ].join(' '),
            })
          );
        } else {
          ws.send(
            JSON.stringify({
              type: 'start',
              targetLanguageCode: targetLang,
              voiceName: mirrorVoice ? undefined : profile.recommendedVoice,
            })
          );
        }
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            audio?: string;
            text?: string;
            error?: string;
          };
          if (msg.type === 'ready') {
            setStatus('connected');
            void startMicCapture(ws, stream);
          } else if (msg.type === 'audio' && msg.audio) {
            playerRef.current?.enqueueChunk(msg.audio);
            setHasRecordedAudio(true);
          } else if (msg.type === 'inputTranscript' && msg.text) {
            appendTranscript(mode === 'voice' ? 'You' : 'Source', msg.text);
          } else if (msg.type === 'outputTranscript' && msg.text) {
            appendTranscript(mode === 'voice' ? 'Persona' : 'Translation', msg.text);
          } else if (msg.type === 'interrupted') {
            playerRef.current?.interrupt();
          } else if (msg.type === 'error') {
            setErrorMsg(msg.error || 'Live API error.');
            stopSession();
          } else if (msg.type === 'closed') {
            stopSession();
          }
        } catch {
          // Ignore malformed WS payloads
        }
      };

      ws.onerror = () => {
        setErrorMsg('WebSocket connection to Live API failed.');
        stopSession();
      };

      ws.onclose = () => {
        if (statusRef.current !== 'idle') {
          stopSession();
        }
      };
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start microphone or Live API session.');
      stopSession();
    }
  };

  const startMicCapture = async (ws: WebSocket, stream: MediaStream) => {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const inputCtx = new Ctx({ sampleRate: 16000 });
    inputCtxRef.current = inputCtx;
    if (inputCtx.state === 'suspended') {
      await inputCtx.resume();
    }

    const source = inputCtx.createMediaStreamSource(stream);
    const processor = inputCtx.createScriptProcessor(4096, 1, 1);
    processorRef.current = processor;

    processor.onaudioprocess = (e) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const samples = e.inputBuffer.getChannelData(0);
      const base64 = float32ToPcm16Base64(samples);
      ws.send(JSON.stringify({ type: 'audio', audio: base64 }));
    };

    source.connect(processor);
    processor.connect(inputCtx.destination);

    const pollEnergy = () => {
      if (!playerRef.current || statusRef.current === 'idle') return;
      const energy = playerRef.current.getEnergy();
      onSpeakingRef.current?.(energy > 0.03, energy);
      energyRafRef.current = requestAnimationFrame(pollEnergy);
    };
    energyRafRef.current = requestAnimationFrame(pollEnergy);
  };

  const sendTextToLive = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = textTurn.trim();
    if (!clean || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN || mode !== 'voice') {
      return;
    }
    wsRef.current.send(JSON.stringify({ type: 'text', text: clean }));
    appendTranscript('You', clean);
    setTextTurn('');
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="p-4 border-b border-slate-200 bg-slate-50/70 space-y-3">
        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => {
              if (status !== 'idle') stopSession();
              setMode('voice');
            }}
            className={`py-1.5 px-3 text-xs font-medium rounded-md inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              mode === 'voice' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Radio className="w-3.5 h-3.5" aria-hidden="true" />
            Live Voice (gemini-4-live)
          </button>
          <button
            type="button"
            onClick={() => {
              if (status !== 'idle') stopSession();
              setMode('translate');
            }}
            className={`py-1.5 px-3 text-xs font-medium rounded-md inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              mode === 'translate' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Languages className="w-3.5 h-3.5" aria-hidden="true" />
            Live Translate
          </button>
        </div>

        {mode === 'translate' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="live-target-lang" className="block text-xs font-medium text-slate-600 mb-1">
                Target Language
              </label>
              <select
                id="live-target-lang"
                value={targetLang}
                disabled={status !== 'idle'}
                onChange={(e) => setTargetLang(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                {TARGET_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-xs text-slate-700 py-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mirrorVoice}
                  disabled={status !== 'idle'}
                  onChange={(e) => setMirrorVoice(e.target.checked)}
                  className="rounded border-slate-300 text-sky-600"
                />
                Mirror speaker voice timbre
              </label>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <div className="text-xs text-slate-600">
            {status === 'idle'
              ? mode === 'voice'
                ? `Speak directly with ${profile.displayName} in real time`
                : 'Speak in any language for real-time speech translation'
              : status === 'connecting'
                ? 'Connecting 16kHz / 24kHz Live stream...'
                : 'Live streaming active · Speak naturally'}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {hasRecordedAudio && (
              <button
                type="button"
                onClick={() => {
                  const wav = playerRef.current?.exportWavBlob();
                  if (wav) {
                    downloadBlob(wav, `${slugifyFilename(profile.displayName)}-live-session.wav`);
                  }
                }}
                className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Save Audio
              </button>
            )}

            {status === 'idle' ? (
              <button
                type="button"
                onClick={() => void startSession()}
                className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                Start Live Mic
              </button>
            ) : (
              <button
                type="button"
                onClick={stopSession}
                className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {status === 'connecting' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <MicOff className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                End Live Session
              </button>
            )}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="m-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 space-y-3 max-h-[300px]">
        {entries.length === 0 ? (
          <div className="text-xs text-slate-500 py-8 text-center">
            Live input and output transcripts will stream here once you start the microphone session.
          </div>
        ) : (
          entries.map((item) => (
            <div
              key={item.id}
              className={`p-3 rounded-lg text-xs leading-relaxed ${
                item.speaker === 'You' || item.speaker === 'Source'
                  ? 'bg-sky-50 border border-sky-200 text-slate-900'
                  : 'bg-slate-50 border border-slate-200 text-slate-800'
              }`}
            >
              <div className="font-medium text-slate-500 mb-0.5">
                {item.speaker === 'Persona' ? `${profile.displayName} · Live AI` : item.speaker}
              </div>
              <div>{item.text}</div>
            </div>
          ))
        )}
      </div>

      {mode === 'voice' && (
        <form onSubmit={sendTextToLive} className="p-3 border-t border-slate-200 flex items-center gap-2">
          <input
            type="text"
            value={textTurn}
            onChange={(e) => setTextTurn(e.target.value)}
            disabled={status !== 'connected'}
            placeholder={
              status === 'connected'
                ? 'Or type a turn into the live voice session...'
                : 'Start Live Mic to send real-time turns'
            }
            className="flex-1 min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100"
          />
          <button
            type="submit"
            disabled={status !== 'connected' || !textTurn.trim()}
            className="px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            Send
          </button>
        </form>
      )}
    </div>
  );
}
