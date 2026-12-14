import { useEffect, useRef, useState } from 'react';
import { Search, Loader2, AlertCircle, Save, Check, Globe, Brain } from 'lucide-react';
import type { PersonaProfile } from '../types/persona';

interface DeepResearchLabProps {
  activePersona: PersonaProfile | null;
  isSignedIn: boolean;
  onSaveReport: (topic: string, summary: string) => Promise<void>;
}

interface ProgressStep {
  kind: string;
  text: string;
}

export function DeepResearchLab({
  activePersona,
  isSignedIn,
  onSaveReport,
}: DeepResearchLabProps) {
  const [topic, setTopic] = useState(
    activePersona
      ? `Historical and technical background of ${activePersona.roleTitle} in ${activePersona.eraOrSetting}, with primary sources`
      : 'How deepfake detection algorithms identify synthetic facial motion and acoustic artifacts, with cited research'
  );
  const [interactionId, setInteractionId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'in_progress' | 'completed' | 'failed'>('idle');
  const [progressSteps, setProgressSteps] = useState<ProgressStep[]>([]);
  const [reportText, setReportText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => stopPolling();
  }, []);

  const pollStatus = async (id: string) => {
    try {
      const res = await fetch(`/api/research/${encodeURIComponent(id)}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to poll research status.');
      }

      if (Array.isArray(data.progressSteps)) {
        setProgressSteps(data.progressSteps);
      }
      if (data.reportText) {
        setReportText(data.reportText);
      }

      if (data.status === 'completed') {
        setStatus('completed');
        stopPolling();
      } else if (data.status === 'failed') {
        setStatus('failed');
        setErrorMsg('Deep Research run reported a failure status.');
        stopPolling();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Polling error.');
      setStatus('failed');
      stopPolling();
    }
  };

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim() || status === 'in_progress') return;

    stopPolling();
    setErrorMsg(null);
    setProgressSteps([]);
    setReportText('');
    setSavedNotice(false);
    setStatus('in_progress');

    try {
      const res = await fetch('/api/research/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: topic.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Unable to start Deep Research agent.');
      }

      setInteractionId(data.interactionId);
      await pollStatus(data.interactionId);
      pollTimerRef.current = window.setInterval(() => {
        void pollStatus(data.interactionId);
      }, 4000);
    } catch (err) {
      setStatus('failed');
      setErrorMsg(err instanceof Error ? err.message : 'Could not start Deep Research.');
    }
  };

  const handleSave = async () => {
    if (!reportText) return;
    try {
      await onSaveReport(topic, reportText);
      setSavedNotice(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save report.');
    }
  };

  return (
    <div className="space-y-8">
      <section className="space-y-2 max-w-3xl">
        <p className="text-sm font-medium text-sky-700">Deep Research Agent · Autonomous Web Grounding</p>
        <h1 className="font-display text-3xl font-semibold text-slate-900">
          Deep Research &amp; Fact-Checking Desk
        </h1>
        <p className="text-sm text-slate-600 leading-relaxed">
          Verify historical context, technical claims, or synthetic media forensics using <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">deep-research-preview-04-2026</code> with live reasoning and web citations.
        </p>
      </section>

      {errorMsg && (
        <div role="alert" className="flex items-start gap-3 p-4 rounded-xl bg-red-50 border border-red-200 text-red-900 text-sm">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>{errorMsg}</div>
        </div>
      )}

      <form onSubmit={handleStart} className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="research-topic" className="block text-sm font-medium text-slate-800">
            Research Question or Educational Topic
          </label>
          <textarea
            id="research-topic"
            rows={2}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <span className="text-xs text-slate-500">
            {interactionId ? `Interaction ID: ${interactionId}` : 'Requires a billing-enabled API key in Settings > Secrets for Deep Research.'}
          </span>
          <button
            type="submit"
            disabled={status === 'in_progress' || !topic.trim()}
            className="px-4 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            {status === 'in_progress' ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                Researching...
              </>
            ) : (
              <>
                <Search className="w-4 h-4" aria-hidden="true" />
                Start Deep Research
              </>
            )}
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900">Agent Progress</h2>
            <span className="text-xs font-mono text-slate-500">{status}</span>
          </div>

          {progressSteps.length === 0 ? (
            <p className="text-xs text-slate-500">
              Live reasoning summaries and web searches will appear here while the agent investigates.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-[460px] overflow-y-auto">
              {progressSteps.map((step, i) => (
                <div key={i} className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 flex items-start gap-2.5">
                  {step.kind === 'thought' ? (
                    <Brain className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <Globe className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <span className="leading-relaxed break-words">{step.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 p-6 space-y-4 min-h-[420px]">
          <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-200">
            <h2 className="font-display text-lg font-semibold text-slate-900">Cited Findings</h2>
            {isSignedIn && reportText && (
              <button
                type="button"
                onClick={() => void handleSave()}
                className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {savedNotice ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Save className="w-3.5 h-3.5" />}
                {savedNotice ? 'Saved to Library' : 'Save Report'}
              </button>
            )}
          </div>

          {reportText ? (
            <div className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap max-h-[520px] overflow-y-auto">
              {reportText}
            </div>
          ) : (
            <div className="text-sm text-slate-500 py-12 text-center">
              {status === 'in_progress'
                ? 'Deep Research is gathering sources and synthesizing your report...'
                : 'Start a research task to view the full grounded report.'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
