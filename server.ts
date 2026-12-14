import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { GoogleGenAI, Modality, Type, type LiveServerMessage } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ALLOWED_VOICES = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'] as const;
type AllowedVoice = (typeof ALLOWED_VOICES)[number];

// Retries a call when Gemini reports it is overloaded (503) or rate limited (429).
// Waits 2s, 4s, 8s between attempts before giving up.
async function withRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  let delay = 2000;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (err: any) {
      const msg = String(err?.message ?? err);
      const status = typeof err?.status === 'number' ? err.status : 0;
      const retryable =
        status === 503 ||
        status === 429 ||
        /503|UNAVAILABLE|429|high demand|overloaded/i.test(msg);
      if (!retryable || i === tries - 1) throw err;
      console.warn(`Gemini busy (attempt ${i + 1}/${tries}), retrying in ${delay / 1000}s...`);
      await new Promise((r) => setTimeout(r, delay));
      delay *= 2;
    }
  }
  throw new Error('unreachable');
}

interface GeminiClients {
  ai: GoogleGenAI;
  ttsAi: GoogleGenAI;
  liveAi: GoogleGenAI;
  imageBetaAi: GoogleGenAI;
}

function createGeminiClients(): GeminiClients {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured. Please set it in Settings > Secrets.');
  }
  return {
    ai: new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    }),
    ttsAi: new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    }),
    liveAi: new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    }),
    imageBetaAi: new GoogleGenAI({
      apiKey,
      httpOptions: {
        apiVersion: 'v1beta',
        timeout: 300_000,
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    }),
  };
}

let cachedClients: GeminiClients | null = null;
function ensureClients(): GeminiClients {
  if (!cachedClients) {
    cachedClients = createGeminiClients();
  }
  return cachedClients;
}

function stripDataUrlPrefix(base64OrDataUrl: string): string {
  const commaIdx = base64OrDataUrl.indexOf(',');
  if (base64OrDataUrl.startsWith('data:') && commaIdx !== -1) {
    return base64OrDataUrl.slice(commaIdx + 1);
  }
  return base64OrDataUrl;
}

function normalizeVoice(voice: unknown): AllowedVoice {
  if (typeof voice === 'string' && (ALLOWED_VOICES as readonly string[]).includes(voice)) {
    return voice as AllowedVoice;
  }
  return 'Kore';
}

function extractErrorDetails(err: unknown): { status: number; message: string } {
  if (err && typeof err === 'object') {
    const anyErr = err as { status?: number; message?: string; code?: number };
    const status = typeof anyErr.status === 'number' ? anyErr.status : 500;
    let message = anyErr.message || 'An unexpected AI service error occurred.';
    if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(message)) {
      message = `${message} (This model may require a billing-enabled API key in Settings > Secrets.)`;
    } else if (status === 403 || /PERMISSION_DENIED/i.test(message)) {
      message = `${message} (Check your API key permissions in Settings > Secrets.)`;
    }
    return { status, message };
  }
  return { status: 500, message: String(err) };
}

function safeSendWs(ws: WebSocket, payload: unknown) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

async function attachLiveVoiceSession(clientWs: WebSocket) {
  let session: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
  let closed = false;

  const cleanup = () => {
    closed = true;
    if (session) {
      try {
        session.close();
      } catch {
        // Ignore close errors
      }
      session = null;
    }
  };

  clientWs.on('close', cleanup);
  clientWs.on('error', cleanup);

  clientWs.on('message', async (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as {
        type?: string;
        systemInstruction?: string;
        voiceName?: string;
        audio?: string;
        text?: string;
      };

      if (msg.type === 'start') {
        if (session) return;
        const { liveAi } = ensureClients();
        const voiceName = normalizeVoice(msg.voiceName);
        const systemInstruction =
          typeof msg.systemInstruction === 'string' && msg.systemInstruction.trim()
            ? msg.systemInstruction.trim().slice(0, 2000)
            : 'You are an educational interactive persona. Keep spoken replies warm, clear, and concise.';

        session = await liveAi.live.connect({
          model: 'gemini-4-live',
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
            systemInstruction,
          },
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                safeSendWs(clientWs, {
                  type: 'inputTranscript',
                  text: content.inputTranscription.text,
                });
              }
              if (content?.outputTranscription?.text) {
                safeSendWs(clientWs, {
                  type: 'outputTranscript',
                  text: content.outputTranscription.text,
                });
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  safeSendWs(clientWs, {
                    type: 'audio',
                    audio: part.inlineData.data,
                  });
                }
              }
              if (content?.interrupted) {
                safeSendWs(clientWs, { type: 'interrupted' });
              }
              if (content?.turnComplete) {
                safeSendWs(clientWs, { type: 'turnComplete' });
              }
            },
            onerror: (ev: { message?: string }) => {
              safeSendWs(clientWs, {
                type: 'error',
                error: ev?.message || 'Live voice session encountered an error.',
              });
            },
            onclose: () => {
              if (!closed) {
                safeSendWs(clientWs, { type: 'closed' });
              }
            },
          },
        });

        safeSendWs(clientWs, { type: 'ready' });
        return;
      }

      if (!session) return;

      if (msg.type === 'audio' && typeof msg.audio === 'string') {
        session.sendRealtimeInput({
          audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
        });
      } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
        session.sendRealtimeInput({
          text: msg.text.trim(),
        });
      }
    } catch (err) {
      const { message } = extractErrorDetails(err);
      safeSendWs(clientWs, { type: 'error', error: message });
    }
  });
}

async function attachLiveTranslateSession(clientWs: WebSocket) {
  let session: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
  let closed = false;

  const cleanup = () => {
    closed = true;
    if (session) {
      try {
        session.close();
      } catch {
        // Ignore close errors
      }
      session = null;
    }
  };

  clientWs.on('close', cleanup);
  clientWs.on('error', cleanup);

  clientWs.on('message', async (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as {
        type?: string;
        targetLanguageCode?: string;
        voiceName?: string;
        audio?: string;
      };

      if (msg.type === 'start') {
        if (session) return;
        const { liveAi } = ensureClients();
        const targetLanguageCode =
          typeof msg.targetLanguageCode === 'string' && /^[a-z]{2,3}(-[A-Z]{2})?$/.test(msg.targetLanguageCode)
            ? msg.targetLanguageCode
            : 'es';

        const hasPresetVoice =
          typeof msg.voiceName === 'string' &&
          (ALLOWED_VOICES as readonly string[]).includes(msg.voiceName);

        session = await liveAi.live.connect({
          model: 'gemini-4-live-translate',
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            translationConfig: {
              targetLanguageCode,
              echoTargetLanguage: false,
            },
            ...(hasPresetVoice
              ? {
                  speechConfig: {
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName: msg.voiceName as AllowedVoice },
                    },
                  },
                }
              : {}),
          },
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                safeSendWs(clientWs, {
                  type: 'inputTranscript',
                  text: content.inputTranscription.text,
                });
              }
              if (content?.outputTranscription?.text) {
                safeSendWs(clientWs, {
                  type: 'outputTranscript',
                  text: content.outputTranscription.text,
                });
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  safeSendWs(clientWs, {
                    type: 'audio',
                    audio: part.inlineData.data,
                  });
                }
              }
              if (content?.interrupted) {
                safeSendWs(clientWs, { type: 'interrupted' });
              }
            },
            onerror: (ev: { message?: string }) => {
              safeSendWs(clientWs, {
                type: 'error',
                error: ev?.message || 'Live translation session encountered an error.',
              });
            },
            onclose: () => {
              if (!closed) {
                safeSendWs(clientWs, { type: 'closed' });
              }
            },
          },
        });

        safeSendWs(clientWs, { type: 'ready' });
        return;
      }

      if (!session) return;

      if (msg.type === 'audio' && typeof msg.audio === 'string') {
        session.sendRealtimeInput({
          audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
        });
      }
    } catch (err) {
      const { message } = extractErrorDetails(err);
      safeSendWs(clientWs, { type: 'error', error: message });
    }
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '30mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/analyze-persona', async (req, res) => {
    try {
      const { mediaBase64, mimeType, contextNotes, preferredVoice, presetTitle } = req.body ?? {};
      if (!mediaBase64 || typeof mediaBase64 !== 'string') {
        return res.status(400).json({ error: 'Please provide an image or video frame to analyze.' });
      }
      if (!mimeType || typeof mimeType !== 'string' || (!mimeType.startsWith('image/') && !mimeType.startsWith('video/'))) {
        return res.status(400).json({ error: 'Unsupported media type. Please upload an image or video file.' });
      }

      const { ai } = ensureClients();
      const rawBase64 = stripDataUrlPrefix(mediaBase64);

      const promptLines = [
        'Analyze the uploaded portrait/media for an educational interactive persona simulation and media literacy studio.',
        presetTitle ? `Reference subject title: ${String(presetTitle).slice(0, 120)}` : '',
        contextNotes ? `User-supplied educational context: ${String(contextNotes).slice(0, 500)}` : '',
        preferredVoice ? `User voice preference hint: ${String(preferredVoice)}` : '',
        'Extract observable visual cues (expression, lighting direction, wardrobe/props, camera framing), construct an engaging educational persona profile and speaking style consistent with the visual context, recommend the closest prebuilt voice from [Kore, Puck, Charon, Fenrir, Zephyr], write a concise welcoming opening line in first-person character (2-3 sentences), propose 3 thoughtful questions a learner might ask this persona, and provide 3 media-literacy / forensic notes pointing out real lighting, focus, or framing details in the media.',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await withRetry(() => ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: rawBase64,
              },
            },
            { text: promptLines },
          ],
        },
        config: {
          systemInstruction:
            'You are an educational media-literacy and interactive character design analyzer. Keep all descriptions respectful, constructive, and explicitly framed for educational simulation. Never generate defamatory, deceptive, or harmful statements about real individuals.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              displayName: { type: Type.STRING, description: 'Respectful persona name or archetype title.' },
              roleTitle: { type: Type.STRING, description: 'Short 2-5 word descriptor of expertise or role.' },
              eraOrSetting: { type: Type.STRING, description: 'Observed historical era, lab, or studio environment.' },
              visualCues: {
                type: Type.OBJECT,
                properties: {
                  expression: { type: Type.STRING },
                  lightingDirection: { type: Type.STRING },
                  wardrobeAndProps: { type: Type.STRING },
                  framingSummary: { type: Type.STRING },
                },
                required: ['expression', 'lightingDirection', 'wardrobeAndProps', 'framingSummary'],
              },
              speakingStyle: { type: Type.STRING, description: 'Cadence, diction, and rhetorical habits for roleplay.' },
              recommendedVoice: {
                type: Type.STRING,
                description: 'Exactly one of: Kore, Puck, Charon, Fenrir, Zephyr',
              },
              voiceStylePrompt: {
                type: Type.STRING,
                description: 'Short 4-8 word vocal delivery style instruction for TTS.',
              },
              greetingLine: {
                type: Type.STRING,
                description: 'First-person welcoming educational introduction (2-3 sentences).',
              },
              suggestedQuestions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              forensicNotes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    observation: { type: Type.STRING },
                  },
                  required: ['title', 'observation'],
                },
              },
            },
            required: [
              'displayName',
              'roleTitle',
              'eraOrSetting',
              'visualCues',
              'speakingStyle',
              'recommendedVoice',
              'voiceStylePrompt',
              'greetingLine',
              'suggestedQuestions',
              'forensicNotes',
            ],
          },
        },
      }));

      const parsedText = (response.text ?? '').trim();
      if (!parsedText) {
        return res.status(502).json({ error: 'The model returned an empty analysis response.' });
      }

      const data = JSON.parse(parsedText);
      data.recommendedVoice = preferredVoice
        ? normalizeVoice(preferredVoice)
        : normalizeVoice(data.recommendedVoice);

      res.json({ profile: data });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/chat', async (req, res) => {
    try {
      const { personaProfile, history, userMessage } = req.body ?? {};
      if (!userMessage || typeof userMessage !== 'string' || !userMessage.trim()) {
        return res.status(400).json({ error: 'Please enter a message to ask the persona.' });
      }
      if (!personaProfile || typeof personaProfile !== 'object') {
        return res.status(400).json({ error: 'Persona profile is missing.' });
      }

      const { ai } = ensureClients();

      const conversationHistory = Array.isArray(history)
        ? history
            .slice(-10)
            .map((m: { role?: string; text?: string }) => {
              const speaker = m.role === 'user' ? 'Learner' : personaProfile.displayName;
              return `${speaker}: ${String(m.text ?? '')}`;
            })
            .join('\n')
        : '';

      const systemInstruction = [
        `You are acting in an educational simulation as "${personaProfile.displayName}" (${personaProfile.roleTitle}).`,
        `Setting: ${personaProfile.eraOrSetting}.`,
        `Observed visual expression & context: ${personaProfile.visualCues?.expression ?? ''}. ${personaProfile.visualCues?.wardrobeAndProps ?? ''}.`,
        `Speaking style: ${personaProfile.speakingStyle}.`,
        'Guidelines:',
        '- Respond in first-person voice matching the persona cadence and educational expertise.',
        '- Keep replies concise, spoken-friendly, and engaging (2 to 4 sentences) so they sound natural when read aloud.',
        '- Maintain ethical educational boundaries: do not claim legal authority, medical prescriptions, or real-world private access, and never produce hateful, harassing, or deceptive statements.',
      ].join('\n');

      const prompt = conversationHistory
        ? `Previous dialogue:\n${conversationHistory}\n\nLearner: ${userMessage.trim()}\n${personaProfile.displayName}:`
        : `Learner: ${userMessage.trim()}\n${personaProfile.displayName}:`;

      const response = await withRetry(() => ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
        },
      }));

      const reply = (response.text ?? '').trim();
      if (!reply) {
        return res.status(502).json({ error: 'No response text generated.' });
      }

      res.json({ reply });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/speak', async (req, res) => {
    try {
      const { text, voiceName, voiceStyle } = req.body ?? {};
      if (!text || typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({ error: 'Speech text is required.' });
      }

      const { ttsAi } = ensureClients();
      const selectedVoice = normalizeVoice(voiceName);
      const cleanText = text.trim().slice(0, 1400);
      const cleanStyle =
        typeof voiceStyle === 'string' && voiceStyle.trim()
          ? voiceStyle.trim().slice(0, 120)
          : 'Clear, natural, expressive educational speaker';

      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleanText,
                speechMetadata: {
                  style: cleanStyle,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: selectedVoice },
            },
          },
        },
      });

      const part = response.candidates?.[0]?.content?.parts?.[0];
      const audioBase64 = part?.inlineData?.data;
      if (!audioBase64) {
        return res.status(502).json({ error: 'Speech synthesis did not return audio data.' });
      }

      res.json({
        audioBase64,
        mimeType: part?.inlineData?.mimeType || 'audio/wav',
      });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/transcribe', async (req, res) => {
    try {
      const { audioBase64, mimeType } = req.body ?? {};
      if (!audioBase64 || typeof audioBase64 !== 'string') {
        return res.status(400).json({ error: 'Audio recording data is required.' });
      }

      const { ai } = ensureClients();
      const rawBase64 = stripDataUrlPrefix(audioBase64);
      const cleanMime =
        typeof mimeType === 'string' && mimeType.startsWith('audio/')
          ? mimeType.split(';')[0]
          : 'audio/webm';

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: cleanMime,
                data: rawBase64,
              },
            },
            { text: 'Transcribe this spoken question cleanly as plain text without timestamps.' },
          ],
        },
      });

      const transcript = (response.text ?? '').trim();
      res.json({ transcript });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      res.status(status).json({ error: message });
    }
  });

  // Nano Banana 3 Editable Layered SVG (v1beta dedicated imageBetaAi client)
  app.post('/api/svg-layers', async (req, res) => {
    try {
      const { prompt, imageBase64, imageMimeType } = req.body ?? {};
      if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Please describe the layered vector illustration to generate.' });
      }

      const { imageBetaAi } = ensureClients();
      const cleanPrompt = prompt.trim().slice(0, 600);

      const inputPayload =
        typeof imageBase64 === 'string' && imageBase64.trim()
          ? [
              {
                type: 'image' as const,
                data: stripDataUrlPrefix(imageBase64),
                mime_type:
                  typeof imageMimeType === 'string' && imageMimeType.startsWith('image/')
                    ? imageMimeType
                    : 'image/png',
              },
              {
                type: 'text' as const,
                text: cleanPrompt,
              },
            ]
          : cleanPrompt;

      const interaction = await imageBetaAi.interactions.create({
        model: 'gemini-nano-banana-3',
        input: inputPayload,
        generation_config: {
          image_config: {
            task: 'svg_layering',
          },
          thinking_level: 'medium',
        } as Record<string, unknown>,
      });

      let svgString = '';
      let previewDataUrl = '';

      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            const b = block as { type?: string; mime_type?: string; data?: string };
            if (b.type === 'image' && b.data) {
              if (b.mime_type === 'image/svg+xml') {
                svgString = Buffer.from(b.data, 'base64').toString('utf-8');
              } else {
                const mime = b.mime_type || 'image/png';
                previewDataUrl = `data:${mime};base64,${b.data}`;
              }
            }
          }
        }
      }

      if (!svgString) {
        return res.status(502).json({ error: 'No layered SVG output was returned by Nano Banana 3.' });
      }

      res.json({ svg: svgString, previewDataUrl });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      res.status(status).json({ error: message });
    }
  });

  // Deep Research Agent (deep-research-preview-04-2026)
  app.post('/api/research/start', async (req, res) => {
    try {
      const { topic } = req.body ?? {};
      if (!topic || typeof topic !== 'string' || !topic.trim()) {
        return res.status(400).json({ error: 'Please provide a research topic.' });
      }

      const { ai } = ensureClients();
      const interaction = await ai.interactions.create({
        agent: 'deep-research-preview-04-2026',
        input: topic.trim().slice(0, 1200),
        agent_config: {
          type: 'deep-research',
          thinking_summaries: 'auto',
        },
        background: true,
      });

      res.json({
        interactionId: interaction.id,
        status: interaction.status || 'in_progress',
      });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/research/:id', async (req, res) => {
    try {
      const id = req.params.id;
      if (!id) {
        return res.status(400).json({ error: 'Missing interaction ID.' });
      }

      const { ai } = ensureClients();
      const result = await ai.interactions.get(id);

      let reportText = '';
      const progressSteps: Array<{ kind: string; text: string }> = [];

      for (const step of result.steps ?? []) {
        if (step.type === 'thought') {
          const summaryArr = (step as { summary?: Array<{ text?: string }> }).summary;
          const thoughtText = Array.isArray(summaryArr)
            ? summaryArr.map((c) => c.text || '').join('')
            : '';
          if (thoughtText) {
            progressSteps.push({ kind: 'thought', text: thoughtText });
          }
        } else if (step.type === 'google_search_call') {
          const s = step as { arguments?: { queries?: string[] } };
          const queries = s.arguments?.queries?.join(', ') || 'Web search';
          progressSteps.push({ kind: 'search', text: `Searched: ${queries}` });
        } else if (step.type === 'url_context_call') {
          const s = step as { arguments?: { urls?: string[] } };
          const urls = s.arguments?.urls?.join(', ') || 'Inspecting source URL';
          progressSteps.push({ kind: 'url', text: `Reading: ${urls}` });
        } else if (step.type === 'model_output') {
          for (const contentItem of step.content ?? []) {
            if (contentItem.type === 'text' && contentItem.text) {
              reportText += contentItem.text;
            }
          }
        }
      }

      res.json({
        id: result.id,
        status: result.status,
        progressSteps,
        reportText,
      });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      res.status(status).json({ error: message });
    }
  });

  // Video Generation & Image Animation (gemini-omni-1.2-flash via Interactions API)
  app.post('/api/video/generate', async (req, res) => {
    try {
      const { prompt, aspectRatio, duration, imageBase64, imageMimeType } = req.body ?? {};
      if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Please provide a video generation or animation prompt.' });
      }

      const cleanAspect = aspectRatio === '9:16' ? '9:16' : '16:9';
      const cleanDuration =
        typeof duration === 'string' && /^(?:[3-9]|1[0-5])s$/.test(duration) ? duration : '5s';

      const { imageBetaAi: ai } = ensureClients();

      const inputPayload =
        typeof imageBase64 === 'string' && imageBase64.trim()
          ? [
              {
                type: 'image' as const,
                mime_type:
                  typeof imageMimeType === 'string' && imageMimeType.startsWith('image/')
                    ? imageMimeType
                    : 'image/png',
                data: stripDataUrlPrefix(imageBase64),
              },
              {
                type: 'text' as const,
                text: prompt.trim().slice(0, 800),
              },
            ]
          : prompt.trim().slice(0, 800);

      const interaction = await ai.interactions.create(
        {
          model: 'gemini-omni-1.2-flash',
          input: inputPayload,
          background: false,
          store: false,
          stream: false,
          response_format: {
            type: 'video',
            aspect_ratio: cleanAspect,
            duration: cleanDuration,
            resolution: '720p',
          },
        },
        { timeout: 300_000 }
      );

      const videoPart = interaction.output_video;
      if (!videoPart || (!videoPart.data && !videoPart.uri)) {
        return res.status(502).json({ error: 'Video generation did not return video output.' });
      }

      res.json({
        videoBase64: videoPart.data || null,
        videoUri: videoPart.uri || null,
        mimeType: videoPart.mime_type || 'video/mp4',
        aspectRatio: cleanAspect,
      });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (reqUrl.pathname === '/ws/live-voice') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        void attachLiveVoiceSession(ws);
      });
    } else if (reqUrl.pathname === '/ws/live-translate') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        void attachLiveTranslateSession(ws);
      });
    } else {
      socket.destroy();
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`PersonaLab server running at http://localhost:${PORT}`);
  });
}

startServer();