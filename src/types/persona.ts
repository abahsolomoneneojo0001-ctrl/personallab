export type VoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export interface PersonaProfile {
  id: string;
  displayName: string;
  roleTitle: string;
  eraOrSetting: string;
  visualCues: {
    expression: string;
    lightingDirection: string;
    wardrobeAndProps: string;
    framingSummary: string;
  };
  speakingStyle: string;
  recommendedVoice: VoiceName;
  voiceStylePrompt: string;
  greetingLine: string;
  suggestedQuestions: string[];
  forensicNotes: Array<{
    title: string;
    observation: string;
  }>;
  portraitSrc: string;
  sourceMediaType: 'image' | 'video';
  sourceVideoSrc?: string;
  isPreset?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'persona';
  text: string;
  timestamp: string;
  audioBase64?: string;
  audioMimeType?: string;
}

export interface PresetPersona {
  id: string;
  displayName: string;
  roleTitle: string;
  eraOrSetting: string;
  portraitSrc: string;
  contextNotes: string;
  recommendedVoice: VoiceName;
  summary: string;
}
