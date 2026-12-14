import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { AlertCircle, Archive, ArrowLeft, Box, Check, Columns2, Save, ShieldCheck } from 'lucide-react';
import { TopBar, type AppNavSection } from './components/TopBar';
import { UploadSetupPanel } from './components/UploadSetupPanel';
import { AvatarStage } from './components/AvatarStage';
import { ConceptDeck } from './components/ConceptDeck';
import { EthicsOverview } from './components/EthicsOverview';
import { ThreeStudioStage } from './components/ThreeStudioStage';
import { LayeredSvgStudio } from './components/LayeredSvgStudio';
import { VideoStudio } from './components/VideoStudio';
import { DeepResearchLab } from './components/DeepResearchLab';
import { CloudLibraryModal } from './components/CloudLibraryModal';
import { ExportBundleDialog } from './components/ExportBundleDialog';
import { PersonaCompareView } from './components/PersonaCompareView';
import { PRESET_PERSONAS } from './data/presets';
import {
  auth,
  deleteSavedPersona,
  ensureUserProfile,
  listResearchReports,
  listSavedPersonas,
  listSvgProjects,
  savePersonaToFirestore,
  saveResearchReport,
  saveSvgProject,
  signInWithGoogle,
  signOutUser,
  type SavedPersonaRecord,
  type SavedResearchRecord,
  type SavedSvgRecord,
} from './lib/firebase';
import type { ChatMessage, PersonaProfile, PresetPersona, VoiceName } from './types/persona';
import { urlToBase64 } from './utils/media';

function formatClockTime() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function App() {
  const [navSection, setNavSection] = useState<AppNavSection>('stage');
  const [stageSubView, setStageSubView] = useState<'upload' | 'stage' | 'compare' | 'ethics-overview'>('upload');
  const [deckTab, setDeckTab] = useState<'converse' | 'live' | 'anatomy' | 'ethics'>('converse');

  const [persona, setPersona] = useState<PersonaProfile | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeSpeechText, setActiveSpeechText] = useState<string>('');
  const [activeAudioBase64, setActiveAudioBase64] = useState<string | null>(null);
  const [activeAudioMimeType, setActiveAudioMimeType] = useState<string>('audio/wav');

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isGeneratingReply, setIsGeneratingReply] = useState(false);
  const [isSynthesizingSpeech, setIsSynthesizingSpeech] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speechEnergy, setSpeechEnergy] = useState(0);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Firebase Auth & Saved Cloud Library state
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [savedPersonas, setSavedPersonas] = useState<SavedPersonaRecord[]>([]);
  const [savedReports, setSavedReports] = useState<SavedResearchRecord[]>([]);
  const [savedSvgProjects, setSavedSvgProjects] = useState<SavedSvgRecord[]>([]);
  const [isSavingPersona, setIsSavingPersona] = useState(false);
  const [personaSavedNotice, setPersonaSavedNotice] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [checkedSignals, setCheckedSignals] = useState<Record<string, boolean>>({
    provenance: true,
  });

  const loadCloudLibrary = async (uid: string) => {
    try {
      const [personasList, reportsList, svgList] = await Promise.all([
        listSavedPersonas(uid),
        listResearchReports(uid),
        listSvgProjects(uid),
      ]);
      setSavedPersonas(personasList);
      setSavedReports(reportsList);
      setSavedSvgProjects(svgList);
    } catch (err) {
      console.error('Failed to load Firestore library:', err);
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        void ensureUserProfile(nextUser);
        void loadCloudLibrary(nextUser.uid);
      } else {
        setSavedPersonas([]);
        setSavedReports([]);
        setSavedSvgProjects([]);
      }
    });
    return () => unsubscribe();
  }, []);

  const synthesizeSpeechForText = async (
    text: string,
    voiceName: VoiceName,
    voiceStyle: string,
    messageId?: string
  ) => {
    setIsSynthesizingSpeech(true);
    setActiveSpeechText(text);
    setErrorBanner(null);

    try {
      const res = await fetch('/api/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voiceName, voiceStyle }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not synthesize voice audio.');
      }

      setActiveAudioBase64(data.audioBase64);
      setActiveAudioMimeType(data.mimeType || 'audio/wav');

      if (messageId) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? { ...m, audioBase64: data.audioBase64, audioMimeType: data.mimeType || 'audio/wav' }
              : m
          )
        );
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Speech synthesis failed.');
    } finally {
      setIsSynthesizingSpeech(false);
    }
  };

  const runPersonaAnalysis = async (params: {
    mediaBase64: string;
    mimeType: string;
    portraitSrc: string;
    sourceMediaType: 'image' | 'video';
    sourceVideoSrc?: string;
    contextNotes: string;
    preferredVoice: VoiceName | '';
    presetTitle?: string;
    isPreset?: boolean;
  }) => {
    setIsAnalyzing(true);
    setErrorBanner(null);
    setPersonaSavedNotice(false);

    try {
      const res = await fetch('/api/analyze-persona', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaBase64: params.mediaBase64,
          mimeType: params.mimeType,
          contextNotes: params.contextNotes,
          preferredVoice: params.preferredVoice || undefined,
          presetTitle: params.presetTitle,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to analyze media for persona creation.');
      }

      const raw = data.profile;
      const newProfile: PersonaProfile = {
        id: crypto.randomUUID(),
        displayName: raw.displayName,
        roleTitle: raw.roleTitle,
        eraOrSetting: raw.eraOrSetting,
        visualCues: raw.visualCues,
        speakingStyle: raw.speakingStyle,
        recommendedVoice: raw.recommendedVoice,
        voiceStylePrompt: raw.voiceStylePrompt,
        greetingLine: raw.greetingLine,
        suggestedQuestions: Array.isArray(raw.suggestedQuestions) ? raw.suggestedQuestions.slice(0, 3) : [],
        forensicNotes: Array.isArray(raw.forensicNotes) ? raw.forensicNotes.slice(0, 3) : [],
        portraitSrc: params.portraitSrc,
        sourceMediaType: params.sourceMediaType,
        sourceVideoSrc: params.sourceVideoSrc,
        isPreset: params.isPreset,
      };

      const greetingMsgId = crypto.randomUUID();
      const greetingMessage: ChatMessage = {
        id: greetingMsgId,
        role: 'persona',
        text: newProfile.greetingLine,
        timestamp: formatClockTime(),
      };

      setPersona(newProfile);
      setMessages([greetingMessage]);
      setActiveAudioBase64(null);
      setActiveSpeechText(newProfile.greetingLine);
      setCheckedSignals({ provenance: true });
      setDeckTab('converse');
      setStageSubView('stage');
      setNavSection('stage');

      void synthesizeSpeechForText(
        newProfile.greetingLine,
        newProfile.recommendedVoice,
        newProfile.voiceStylePrompt,
        greetingMsgId
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to initialize persona simulation.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleAnalyzeUpload = async (payload: {
    mediaBase64: string;
    mimeType: string;
    portraitSrc: string;
    sourceMediaType: 'image' | 'video';
    sourceVideoSrc?: string;
    contextNotes: string;
    preferredVoice: VoiceName | '';
  }) => {
    await runPersonaAnalysis({
      ...payload,
      isPreset: false,
    });
  };

  const handleSelectPreset = async (preset: PresetPersona) => {
    setIsAnalyzing(true);
    setErrorBanner(null);
    try {
      const { base64, mimeType } = await urlToBase64(preset.portraitSrc);
      await runPersonaAnalysis({
        mediaBase64: base64,
        mimeType,
        portraitSrc: preset.portraitSrc,
        sourceMediaType: 'image',
        contextNotes: preset.contextNotes,
        preferredVoice: preset.recommendedVoice,
        presetTitle: `${preset.displayName} (${preset.roleTitle})`,
        isPreset: true,
      });
    } catch (err) {
      setIsAnalyzing(false);
      setErrorBanner(err instanceof Error ? err.message : 'Could not load preset persona.');
    }
  };

  const handleSendMessage = async (text: string) => {
    if (!persona) return;
    setErrorBanner(null);

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      text,
      timestamp: formatClockTime(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setIsGeneratingReply(true);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personaProfile: persona,
          history: nextHistory,
          userMessage: text,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not generate persona response.');
      }

      const replyId = crypto.randomUUID();
      const personaMsg: ChatMessage = {
        id: replyId,
        role: 'persona',
        text: data.reply,
        timestamp: formatClockTime(),
      };

      setMessages((prev) => [...prev, personaMsg]);
      setIsGeneratingReply(false);

      await synthesizeSpeechForText(
        data.reply,
        persona.recommendedVoice,
        persona.voiceStylePrompt,
        replyId
      );
    } catch (err) {
      setIsGeneratingReply(false);
      setErrorBanner(err instanceof Error ? err.message : 'Conversation request failed.');
    }
  };

  const handleSpeakMessage = async (message: ChatMessage) => {
    if (!persona) return;
    if (message.audioBase64) {
      setActiveSpeechText(message.text);
      setActiveAudioMimeType(message.audioMimeType || 'audio/wav');
      setActiveAudioBase64(message.audioBase64);
      return;
    }

    await synthesizeSpeechForText(
      message.text,
      persona.recommendedVoice,
      persona.voiceStylePrompt,
      message.id
    );
  };

  const handleTranscribeAudio = async (audioBase64: string, mimeType: string): Promise<string> => {
    const res = await fetch('/api/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioBase64, mimeType }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Audio transcription failed.');
    }
    return data.transcript || '';
  };

  const handleSaveCurrentPersona = async () => {
    if (!persona) return;
    if (!authReady || !user) {
      setAccountModalOpen(true);
      return;
    }
    setIsSavingPersona(true);
    setErrorBanner(null);
    try {
      const saved = await savePersonaToFirestore(user.uid, persona);
      setSavedPersonas((prev) => [saved, ...prev]);
      setPersonaSavedNotice(true);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not save persona to cloud.');
    } finally {
      setIsSavingPersona(false);
    }
  };

  const handleLoadSavedPersona = (record: SavedPersonaRecord) => {
    const matchedPreset = PRESET_PERSONAS.find((p) => p.portraitSrc === record.portraitRef);
    const resolvedPortrait =
      record.portraitRef && record.portraitRef !== 'uploaded-portrait-local'
        ? record.portraitRef
        : matchedPreset?.portraitSrc || PRESET_PERSONAS[0].portraitSrc;

    const loadedProfile: PersonaProfile = {
      id: record.id,
      displayName: record.displayName,
      roleTitle: record.roleTitle,
      eraOrSetting: record.eraOrSetting,
      visualCues: {
        expression: 'Composed subject loaded from saved cloud profile',
        lightingDirection: 'Balanced studio framing',
        wardrobeAndProps: record.eraOrSetting,
        framingSummary: 'Saved portrait configuration',
      },
      speakingStyle: record.speakingStyle,
      recommendedVoice: record.recommendedVoice,
      voiceStylePrompt: record.voiceStylePrompt,
      greetingLine: record.greetingLine,
      suggestedQuestions: [
        `What is the most important concept in ${record.roleTitle}?`,
        'How does this simulation separate synthetic audio from real archival media?',
        'Can you demonstrate your perspective with a concrete example?',
      ],
      forensicNotes: [
        {
          title: 'Cloud-Restored Profile',
          observation: 'Visual frame and acoustic profile restored from saved Firestore metadata.',
        },
        {
          title: 'Synthetic Origin Disclosure',
          observation: 'Speech output is synthesized live via neural TTS with explicit AI attribution.',
        },
      ],
      portraitSrc: resolvedPortrait,
      sourceMediaType: 'image',
      isPreset: Boolean(matchedPreset),
    };

    const greetingMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'persona',
      text: loadedProfile.greetingLine,
      timestamp: formatClockTime(),
    };

    setPersona(loadedProfile);
    setMessages([greetingMsg]);
    setActiveAudioBase64(null);
    setActiveSpeechText(loadedProfile.greetingLine);
    setCheckedSignals({ provenance: true });
    setPersonaSavedNotice(true);
    setDeckTab('converse');
    setStageSubView('stage');
    setNavSection('stage');
    setAccountModalOpen(false);
  };

  const handleDeleteSavedPersona = async (id: string) => {
    if (!authReady || !user) return;
    await deleteSavedPersona(id);
    setSavedPersonas((prev) => prev.filter((item) => item.id !== id));
  };

  const handleSaveResearchReport = async (topic: string, summary: string) => {
    if (!authReady || !user) {
      setAccountModalOpen(true);
      throw new Error('Sign in with Google first to save Deep Research reports.');
    }
    const saved = await saveResearchReport(user.uid, topic, summary);
    setSavedReports((prev) => [saved, ...prev]);
  };

  const handleSaveSvgProject = async (title: string, prompt: string, svgMarkup: string) => {
    if (!authReady || !user) {
      setAccountModalOpen(true);
      throw new Error('Sign in with Google first to save layered SVG projects.');
    }
    const saved = await saveSvgProject(user.uid, title, prompt, svgMarkup);
    setSavedSvgProjects((prev) => [saved, ...prev]);
  };

  const handleNavigate = (section: AppNavSection) => {
    setErrorBanner(null);
    setNavSection(section);
    if (section === 'stage') {
      setStageSubView((prev) => (prev === 'compare' ? 'compare' : persona ? 'stage' : 'upload'));
    }
  };

  const mobileNavItems: Array<{ id: AppNavSection; label: string }> = [
    { id: 'stage', label: 'Persona Stage' },
    { id: 'three', label: '3D Studio' },
    { id: 'svg', label: 'SVG Layers' },
    { id: 'video', label: 'Video Lab' },
    { id: 'research', label: 'Deep Research' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <TopBar
        activeSection={navSection}
        userDisplayName={authReady && user ? user.displayName || user.email || 'Account' : null}
        onNavigate={handleNavigate}
        onOpenAccount={() => setAccountModalOpen(true)}
      />

      <nav
        className="md:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-2 overflow-x-auto"
        aria-label="Mobile navigation"
      >
        {mobileNavItems.map((item) => {
          const active = navSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavigate(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                active ? 'bg-sky-600 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {navSection === 'three' ? (
        <main className="flex-1 w-full">
          <ThreeStudioStage
            activePersona={persona}
            speechEnergy={speechEnergy}
            isSpeaking={isSpeaking}
            onTriggerGreetingVoice={
              persona
                ? () => {
                    void synthesizeSpeechForText(
                      persona.greetingLine,
                      persona.recommendedVoice,
                      persona.voiceStylePrompt
                    );
                  }
                : undefined
            }
          />
        </main>
      ) : (
        <main className="flex-1 max-w-[1360px] w-full mx-auto px-6 py-8 sm:py-10">
          {navSection === 'stage' && stageSubView !== 'ethics-overview' && (
            <div className="mb-6 pb-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div className="inline-flex items-center p-1 rounded-lg bg-slate-200/70">
                <button
                  type="button"
                  onClick={() => setStageSubView(persona ? 'stage' : 'upload')}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    stageSubView !== 'compare'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Single Persona
                </button>
                <button
                  type="button"
                  onClick={() => setStageSubView('compare')}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    stageSubView === 'compare'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Split-Screen Compare
                </button>
              </div>

              <span className="text-xs text-slate-500">
                {stageSubView === 'compare'
                  ? 'Converse with two AI personas side-by-side simultaneously'
                  : persona
                    ? `Active Stage: ${persona.displayName}`
                    : 'Upload authorized media or launch an educational archetype'}
              </span>
            </div>
          )}

          {navSection === 'stage' && stageSubView === 'upload' && (
            <UploadSetupPanel
              isAnalyzing={isAnalyzing}
              errorMessage={errorBanner}
              onAnalyzeUpload={handleAnalyzeUpload}
              onSelectPreset={handleSelectPreset}
            />
          )}

          {navSection === 'stage' && stageSubView === 'compare' && (
            <PersonaCompareView
              activeStagePersona={persona}
              savedPersonas={savedPersonas}
            />
          )}

          {navSection === 'stage' && stageSubView === 'ethics-overview' && (
            <EthicsOverview onBackToUpload={() => setStageSubView(persona ? 'stage' : 'upload')} />
          )}

          {navSection === 'stage' && stageSubView === 'stage' && persona && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setStageSubView('upload')}
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                    Change Subject
                  </button>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="text-sm text-slate-600">{persona.eraOrSetting}</span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setStageSubView('compare')}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Columns2 className="w-3.5 h-3.5 text-sky-700" aria-hidden="true" />
                    Compare Side-by-Side
                  </button>

                  <button
                    type="button"
                    onClick={() => setNavSection('three')}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Box className="w-3.5 h-3.5 text-sky-700" aria-hidden="true" />
                    View in 3D Stage
                  </button>

                  <button
                    type="button"
                    onClick={() => setDeckTab('ethics')}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                    Ethics Checklist
                  </button>

                  <button
                    type="button"
                    onClick={() => setExportModalOpen(true)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5 text-sky-700" aria-hidden="true" />
                    Export Bundle
                  </button>

                  <button
                    type="button"
                    disabled={isSavingPersona}
                    onClick={() => void handleSaveCurrentPersona()}
                    className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {personaSavedNotice ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                        Saved to Cloud
                      </>
                    ) : (
                      <>
                        <Save className="w-3.5 h-3.5" aria-hidden="true" />
                        {isSavingPersona ? 'Saving...' : user ? 'Save Persona' : 'Sign In to Save'}
                      </>
                    )}
                  </button>
                </div>
              </div>

              {errorBanner && (
                <div
                  role="alert"
                  className="flex items-start gap-3 p-4 rounded-xl bg-red-50 border border-red-200 text-red-900"
                >
                  <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="text-sm leading-relaxed">{errorBanner}</div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
                <div className="lg:col-span-7">
                  <AvatarStage
                    profile={persona}
                    activeSpeechText={activeSpeechText}
                    activeAudioBase64={activeAudioBase64}
                    activeAudioMimeType={activeAudioMimeType}
                    isSynthesizingSpeech={isSynthesizingSpeech}
                    externalSpeaking={isSpeaking}
                    externalEnergy={speechEnergy}
                    onSpeakingStateChange={(speaking, nextEnergy) => {
                      setIsSpeaking(speaking);
                      setSpeechEnergy(nextEnergy);
                    }}
                    onReplayCurrent={() => {
                      if (activeSpeechText && persona) {
                        void synthesizeSpeechForText(
                          activeSpeechText,
                          persona.recommendedVoice,
                          persona.voiceStylePrompt
                        );
                      }
                    }}
                  />
                </div>

                <div className="lg:col-span-5">
                  <ConceptDeck
                    profile={persona}
                    messages={messages}
                    activeTab={deckTab}
                    onTabChange={setDeckTab}
                    checkedSignals={checkedSignals}
                    onToggleSignal={(signalId) =>
                      setCheckedSignals((prev) => ({ ...prev, [signalId]: !prev[signalId] }))
                    }
                    isGeneratingReply={isGeneratingReply}
                    isSynthesizingSpeech={isSynthesizingSpeech}
                    isSpeaking={isSpeaking}
                    speechEnergy={speechEnergy}
                    onSendMessage={handleSendMessage}
                    onSpeakMessage={handleSpeakMessage}
                    onTranscribeAudio={handleTranscribeAudio}
                    onLiveSpeakingChange={(speaking, energy) => {
                      setIsSpeaking(speaking);
                      setSpeechEnergy(energy);
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {navSection === 'svg' && (
            <LayeredSvgStudio
              activePersona={persona}
              isSignedIn={Boolean(authReady && user)}
              onSaveSvgProject={handleSaveSvgProject}
            />
          )}

          {navSection === 'video' && <VideoStudio activePersona={persona} />}

          {navSection === 'research' && (
            <DeepResearchLab
              activePersona={persona}
              isSignedIn={Boolean(authReady && user)}
              onSaveReport={handleSaveResearchReport}
            />
          )}
        </main>
      )}

      {navSection !== 'three' && (
        <footer className="border-t border-slate-200 bg-white mt-12">
          <div className="max-w-[1360px] mx-auto px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
            <span>PersonaLab · Educational AI Persona &amp; Synthetic Media Literacy Studio</span>
            <button
              type="button"
              onClick={() => {
                setNavSection('stage');
                if (persona) {
                  setStageSubView('stage');
                  setDeckTab('ethics');
                } else {
                  setStageSubView('ethics-overview');
                }
              }}
              className="text-slate-600 hover:text-slate-900 underline underline-offset-4 cursor-pointer"
            >
              Read Synthetic Media Ethics Guide
            </button>
          </div>
        </footer>
      )}

      {persona && (
        <ExportBundleDialog
          open={exportModalOpen}
          profile={persona}
          messages={messages}
          activeAudioBase64={activeAudioBase64}
          activeAudioMimeType={activeAudioMimeType}
          activeSpeechText={activeSpeechText}
          checkedSignals={checkedSignals}
          onClose={() => setExportModalOpen(false)}
        />
      )}

      <CloudLibraryModal
        open={accountModalOpen}
        user={authReady ? user : null}
        personas={savedPersonas}
        reports={savedReports}
        svgProjects={savedSvgProjects}
        onClose={() => setAccountModalOpen(false)}
        onSignIn={async () => {
          await signInWithGoogle();
        }}
        onSignOut={async () => {
          await signOutUser();
        }}
        onDeletePersona={handleDeleteSavedPersona}
        onLoadPersona={handleLoadSavedPersona}
      />
    </div>
  );
}
