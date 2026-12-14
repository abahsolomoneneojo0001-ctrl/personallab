import { useRef, useState } from 'react';
import { Send, Mic, Square, Volume2, Loader2, CheckCircle2, Eye, Cpu, Radio, ShieldCheck, Download } from 'lucide-react';
import type { ChatMessage, PersonaProfile } from '../types/persona';
import { DETECTION_SIGNALS } from '../data/forensicSignals';
import { downloadBase64Media } from '../utils/media';
import { LiveConversationPanel } from './LiveConversationPanel';

interface ConceptDeckProps {
  profile: PersonaProfile;
  messages: ChatMessage[];
  activeTab: 'converse' | 'live' | 'anatomy' | 'ethics';
  onTabChange: (tab: 'converse' | 'live' | 'anatomy' | 'ethics') => void;
  checkedSignals?: Record<string, boolean>;
  onToggleSignal?: (signalId: string) => void;
  isGeneratingReply: boolean;
  isSynthesizingSpeech: boolean;
  isSpeaking: boolean;
  speechEnergy: number;
  onSendMessage: (text: string) => Promise<void>;
  onSpeakMessage: (message: ChatMessage) => Promise<void>;
  onTranscribeAudio: (audioBase64: string, mimeType: string) => Promise<string>;
  onLiveSpeakingChange?: (speaking: boolean, energy: number) => void;
}

export function ConceptDeck({
  profile,
  messages,
  activeTab,
  onTabChange,
  checkedSignals: controlledCheckedSignals,
  onToggleSignal,
  isGeneratingReply,
  isSynthesizingSpeech,
  isSpeaking,
  speechEnergy,
  onSendMessage,
  onSpeakMessage,
  onTranscribeAudio,
  onLiveSpeakingChange,
}: ConceptDeckProps) {
  const [inputValue, setInputValue] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [internalCheckedSignals, setInternalCheckedSignals] = useState<Record<string, boolean>>({
    provenance: true,
  });

  const checkedSignals = controlledCheckedSignals ?? internalCheckedSignals;

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed || isGeneratingReply) return;
    setInputValue('');
    await onSendMessage(trimmed);
  };

  const toggleRecording = async () => {
    setMicError(null);
    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size === 0) return;

        setIsTranscribing(true);
        try {
          const reader = new FileReader();
          const dataUrl = await new Promise<string>((resolve, reject) => {
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
            reader.readAsDataURL(blob);
          });
          const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
          const transcript = await onTranscribeAudio(base64, blob.type || 'audio/webm');
          if (transcript) {
            setInputValue(transcript);
          }
        } catch (err) {
          setMicError(err instanceof Error ? err.message : 'Unable to transcribe audio.');
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setMicError('Microphone access was denied or unavailable in this browser.');
    }
  };

  const toggleSignal = (id: string) => {
    if (onToggleSignal) {
      onToggleSignal(id);
    } else {
      setInternalCheckedSignals((prev) => ({ ...prev, [id]: !prev[id] }));
    }
  };

  const activePipelineStep = isSynthesizingSpeech ? 3 : isSpeaking ? 4 : isGeneratingReply ? 2 : 1;

  return (
    <div className="bg-white rounded-xl border border-slate-200 flex flex-col h-full min-h-[580px]">
      <div className="p-3 border-b border-slate-200 bg-slate-50/70">
        <div className="grid grid-cols-4 gap-1 p-1 bg-slate-200/70 rounded-lg" role="tablist">
          {[
            { id: 'converse' as const, label: 'Chat' },
            { id: 'live' as const, label: 'Live Audio' },
            { id: 'anatomy' as const, label: 'Anatomy' },
            { id: 'ethics' as const, label: 'Ethics' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => onTabChange(tab.id)}
              className={`py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 ${
                activeTab === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'converse' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto p-5 space-y-4 max-h-[420px]">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col gap-1.5 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div className="text-xs text-slate-500 flex items-center gap-2">
                  <span>{msg.role === 'user' ? 'You' : `${profile.displayName} · AI Simulation`}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{msg.timestamp}</span>
                </div>
                <div
                  className={`max-w-[92%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-sky-600 text-white'
                      : 'bg-slate-50 border border-slate-200 text-slate-800'
                  }`}
                >
                  <p>{msg.text}</p>
                  {msg.role === 'persona' && (
                    <div className="mt-2.5 pt-2 border-t border-slate-200/80 flex items-center justify-end gap-3">
                      {msg.audioBase64 && (
                        <button
                          type="button"
                          onClick={() =>
                            downloadBase64Media(
                              msg.audioBase64!,
                              msg.audioMimeType || 'audio/wav',
                              `${profile.displayName}-reply`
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
                        disabled={isSynthesizingSpeech}
                        onClick={() => void onSpeakMessage(msg)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 hover:text-sky-800 disabled:opacity-50 cursor-pointer"
                      >
                        <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                        {msg.audioBase64 ? 'Play Audio' : 'Speak Reply'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}

            {isGeneratingReply && (
              <div className="flex items-center gap-2 text-sm text-slate-500 py-2">
                <Loader2 className="w-4 h-4 animate-spin text-sky-600" aria-hidden="true" />
                <span>{profile.displayName} is formulating a response...</span>
              </div>
            )}
          </div>

          {profile.suggestedQuestions.length > 0 && (
            <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/50 space-y-2">
              <div className="text-xs font-medium text-slate-500">Suggested Prompts</div>
              <div className="flex flex-col gap-1.5">
                {profile.suggestedQuestions.map((q, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={isGeneratingReply}
                    onClick={() => void onSendMessage(q)}
                    className="text-left text-xs text-slate-700 hover:text-sky-700 bg-white hover:bg-sky-50/60 border border-slate-200 hover:border-sky-300 rounded-lg px-3 py-2 transition-colors truncate cursor-pointer disabled:opacity-50"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="p-4 border-t border-slate-200 bg-white space-y-2">
            {micError && <p className="text-xs text-red-600">{micError}</p>}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void toggleRecording()}
                disabled={isTranscribing || isGeneratingReply}
                title={isRecording ? 'Stop recording' : 'Record voice question'}
                aria-label={isRecording ? 'Stop recording voice question' : 'Record voice question'}
                className={`p-2.5 rounded-lg border transition-colors shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 ${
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
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder={
                  isRecording
                    ? 'Listening... Click stop when finished'
                    : isTranscribing
                      ? 'Transcribing speech...'
                      : `Ask ${profile.displayName} a question...`
                }
                disabled={isGeneratingReply || isRecording}
                className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
              />

              <button
                type="submit"
                disabled={!inputValue.trim() || isGeneratingReply || isRecording}
                aria-label="Send message"
                className="px-4 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white text-sm font-medium inline-flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
                Send
              </button>
            </div>
          </form>
        </div>
      )}

      {activeTab === 'live' && (
        <LiveConversationPanel
          profile={profile}
          onLiveSpeakingChange={onLiveSpeakingChange}
        />
      )}

      {activeTab === 'anatomy' && (
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          <div className="space-y-3">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Synthetic Pipeline State
            </h3>
            <div className="space-y-2">
              {[
                { step: 1, icon: Eye, title: '01. Visual Cue Extraction', desc: 'Analyzed lighting, gaze, and setting from source media.' },
                { step: 2, icon: Cpu, title: '02. Persona Conditioning', desc: 'Mapped speaking register and historical/subject constraints.' },
                { step: 3, icon: Volume2, title: '03. Neural Speech Synthesis', desc: `Generated 24 kHz WAV speech via ${profile.recommendedVoice}.` },
                { step: 4, icon: Radio, title: '04. Amplitude Motion Sync', desc: `Real-time Web Audio FFT energy: ${Math.round(speechEnergy * 100)}%.` },
              ].map((item) => {
                const Icon = item.icon;
                const isActive = activePipelineStep === item.step;
                return (
                  <div
                    key={item.step}
                    className={`p-3.5 rounded-lg border transition-colors flex items-start gap-3 ${
                      isActive ? 'bg-sky-50 border-sky-300' : 'bg-slate-50/70 border-slate-200'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 mt-0.5 shrink-0 ${isActive ? 'text-sky-700' : 'text-slate-500'}`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-slate-900">{item.title}</span>
                        <span className="text-xs font-mono text-slate-500">
                          {isActive ? 'Active' : 'Ready'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{item.desc}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-3 pt-4 border-t border-slate-200">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Extracted Observable Features
            </h3>
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-xs font-medium text-slate-500">Setting &amp; Context</dt>
                <dd className="text-slate-800 mt-0.5">{profile.eraOrSetting}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Facial Expression &amp; Framing</dt>
                <dd className="text-slate-800 mt-0.5">
                  {profile.visualCues.expression} — {profile.visualCues.framingSummary}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Lighting &amp; Props</dt>
                <dd className="text-slate-800 mt-0.5">
                  {profile.visualCues.lightingDirection}. {profile.visualCues.wardrobeAndProps}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Voice &amp; Delivery Target</dt>
                <dd className="text-slate-800 mt-0.5">
                  {profile.recommendedVoice} · {profile.voiceStylePrompt}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      )}

      {activeTab === 'ethics' && (
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          <div className="space-y-3">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Media-Specific Visual Observations
            </h3>
            <div className="space-y-2.5">
              {profile.forensicNotes.map((note, idx) => (
                <div key={idx} className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                  <div className="text-sm font-medium text-slate-900">{note.title}</div>
                  <p className="text-xs text-slate-600 leading-relaxed">{note.observation}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-3 pt-4 border-t border-slate-200">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Deepfake Literacy Checklist
              </h3>
              <span className="text-xs font-mono tabular-nums text-slate-600">
                {Object.values(checkedSignals).filter(Boolean).length}/{DETECTION_SIGNALS.length} inspected
              </span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Mark each verification cue as you inspect the simulation stage on the left.
            </p>
            <div className="space-y-2">
              {DETECTION_SIGNALS.map((sig) => {
                const checked = Boolean(checkedSignals[sig.id]);
                return (
                  <button
                    key={sig.id}
                    type="button"
                    onClick={() => toggleSignal(sig.id)}
                    className={`w-full text-left p-3.5 rounded-lg border transition-colors flex items-start gap-3 cursor-pointer ${
                      checked ? 'bg-emerald-50/70 border-emerald-300' : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {checked ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
                    )}
                    <div>
                      <div className="text-sm font-medium text-slate-900">{sig.title}</div>
                      <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{sig.detail}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
