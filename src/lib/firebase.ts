import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { PersonaProfile, VoiceName } from '../types/persona';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const;

export type OperationTypeValue = (typeof OperationType)[keyof typeof OperationType];

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationTypeValue;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationTypeValue,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
    return false;
  }
}

void testFirestoreConnection();

export async function signInWithGoogle(): Promise<User> {
  const credential = await signInWithPopup(auth, googleProvider);
  const user = credential.user;
  await ensureUserProfile(user);
  return user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

const VALID_ID_RE = /^[a-zA-Z0-9_\-]+$/;
function safeId(prefix: string): string {
  const raw = `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
  return raw.slice(0, 128);
}

export async function ensureUserProfile(user: User): Promise<void> {
  if (!user.uid || !VALID_ID_RE.test(user.uid)) return;
  const path = `users/${user.uid}`;
  try {
    await setDoc(
      doc(db, 'users', user.uid),
      {
        uid: user.uid,
        displayName: (user.displayName || 'Learner').slice(0, 100),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: false }
    ).catch(async () => {
      // Document may already exist; update displayName & updatedAt only
      const { updateDoc } = await import('firebase/firestore');
      await updateDoc(doc(db, 'users', user.uid), {
        displayName: (user.displayName || 'Learner').slice(0, 100),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface SavedPersonaRecord {
  id: string;
  ownerId: string;
  displayName: string;
  roleTitle: string;
  eraOrSetting: string;
  speakingStyle: string;
  recommendedVoice: VoiceName;
  voiceStylePrompt: string;
  greetingLine: string;
  portraitRef: string;
}

export async function savePersonaToFirestore(uid: string, profile: PersonaProfile): Promise<SavedPersonaRecord> {
  const docId = safeId('persona');
  const path = `personas/${docId}`;
  const portraitRef = profile.portraitSrc.startsWith('data:')
    ? 'uploaded-portrait-local'
    : profile.portraitSrc.slice(0, 500);

  const payload = {
    ownerId: uid,
    displayName: profile.displayName.slice(0, 120) || 'Educational Persona',
    roleTitle: profile.roleTitle.slice(0, 120) || 'Instructor',
    eraOrSetting: profile.eraOrSetting.slice(0, 200) || 'Studio',
    speakingStyle: profile.speakingStyle.slice(0, 600) || 'Clear and articulate',
    recommendedVoice: profile.recommendedVoice,
    voiceStylePrompt: profile.voiceStylePrompt.slice(0, 200) || 'Clear educational speaker',
    greetingLine: profile.greetingLine.slice(0, 800) || 'Welcome to this educational simulation.',
    portraitRef: portraitRef || 'uploaded-portrait-local',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'personas', docId), payload);
    return {
      id: docId,
      ownerId: uid,
      displayName: payload.displayName,
      roleTitle: payload.roleTitle,
      eraOrSetting: payload.eraOrSetting,
      speakingStyle: payload.speakingStyle,
      recommendedVoice: payload.recommendedVoice,
      voiceStylePrompt: payload.voiceStylePrompt,
      greetingLine: payload.greetingLine,
      portraitRef: payload.portraitRef,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listSavedPersonas(uid: string): Promise<SavedPersonaRecord[]> {
  const path = 'personas';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId || uid),
        displayName: String(data.displayName || ''),
        roleTitle: String(data.roleTitle || ''),
        eraOrSetting: String(data.eraOrSetting || ''),
        speakingStyle: String(data.speakingStyle || ''),
        recommendedVoice: (data.recommendedVoice as VoiceName) || 'Kore',
        voiceStylePrompt: String(data.voiceStylePrompt || ''),
        greetingLine: String(data.greetingLine || ''),
        portraitRef: String(data.portraitRef || ''),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteSavedPersona(personaId: string): Promise<void> {
  const path = `personas/${personaId}`;
  try {
    await deleteDoc(doc(db, 'personas', personaId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface SavedResearchRecord {
  id: string;
  topic: string;
  summary: string;
  status: string;
}

export async function saveResearchReport(
  uid: string,
  topic: string,
  summary: string
): Promise<SavedResearchRecord> {
  const docId = safeId('report');
  const path = `researchReports/${docId}`;
  const cleanTopic = topic.trim().slice(0, 300) || 'Research Report';
  const cleanSummary = summary.trim().slice(0, 8000);
  try {
    await setDoc(doc(db, 'researchReports', docId), {
      ownerId: uid,
      topic: cleanTopic,
      summary: cleanSummary,
      status: 'completed',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id: docId, topic: cleanTopic, summary: cleanSummary, status: 'completed' };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listResearchReports(uid: string): Promise<SavedResearchRecord[]> {
  const path = 'researchReports';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(15)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        topic: String(data.topic || ''),
        summary: String(data.summary || ''),
        status: String(data.status || 'completed'),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface SavedSvgRecord {
  id: string;
  title: string;
  prompt: string;
  svgMarkup: string;
}

export async function saveSvgProject(
  uid: string,
  title: string,
  prompt: string,
  svgMarkup: string
): Promise<SavedSvgRecord> {
  const docId = safeId('svg');
  const path = `svgProjects/${docId}`;
  const cleanTitle = title.trim().slice(0, 160) || 'Layered Graphic';
  const cleanPrompt = prompt.trim().slice(0, 500) || 'Educational SVG';
  const cleanSvg = svgMarkup.slice(0, 200000);
  try {
    await setDoc(doc(db, 'svgProjects', docId), {
      ownerId: uid,
      title: cleanTitle,
      prompt: cleanPrompt,
      svgMarkup: cleanSvg,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id: docId, title: cleanTitle, prompt: cleanPrompt, svgMarkup: cleanSvg };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listSvgProjects(uid: string): Promise<SavedSvgRecord[]> {
  const path = 'svgProjects';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(15)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: String(data.title || ''),
        prompt: String(data.prompt || ''),
        svgMarkup: String(data.svgMarkup || ''),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
