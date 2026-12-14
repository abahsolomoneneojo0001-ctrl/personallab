import { ArrowLeft, ShieldCheck, Eye, Mic, FileCheck2 } from 'lucide-react';

interface EthicsOverviewProps {
  onBackToUpload: () => void;
}

export function EthicsOverview({ onBackToUpload }: EthicsOverviewProps) {
  const principles = [
    {
      icon: ShieldCheck,
      title: '01. Consent & Authorized Media',
      body: 'Synthetic voice and persona simulations should only be built from authorized recordings, consenting participants, fictional characters, or public historical/educational archetypes.',
    },
    {
      icon: FileCheck2,
      title: '02. Persistent Synthetic Disclosure',
      body: 'Every generated dialogue turn and audio playback in PersonaLab carries a visible "AI Simulation · Educational Use" disclosure so learners always distinguish synthesis from reality.',
    },
    {
      icon: Eye,
      title: '03. Visual Forensic Literacy',
      body: 'By inspecting eye catchlights, shadow direction, and frame-to-frame facial rigidity in the Anatomy Lab, students learn how real photography differs from generative media.',
    },
    {
      icon: Mic,
      title: '04. Acoustic Provenance Awareness',
      body: 'Neural text-to-speech produces clean studio acoustics without the room reverberation of an outdoor or workshop photo—a primary forensic signal when auditing audio clips.',
    },
  ];

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      <div className="space-y-3">
        <button
          type="button"
          onClick={onBackToUpload}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-700 hover:text-sky-800 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Back to Media Upload
        </button>
        <h1 className="font-display text-3xl font-semibold text-slate-900">
          Synthetic Media Ethics &amp; Detection Guide
        </h1>
        <p className="text-base text-slate-600 leading-relaxed">
          Understanding how multimodal models translate images and text into spoken personas helps students evaluate synthetic media critically and responsibly.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {principles.map((item) => {
          const Icon = item.icon;
          return (
            <div key={item.title} className="bg-white rounded-xl border border-slate-200 p-6 space-y-2.5">
              <div className="w-9 h-9 rounded-lg bg-sky-50 border border-sky-200 flex items-center justify-center text-sky-700">
                <Icon className="w-4 h-4" aria-hidden="true" />
              </div>
              <h2 className="font-display text-lg font-semibold text-slate-900">{item.title}</h2>
              <p className="text-sm text-slate-600 leading-relaxed">{item.body}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
