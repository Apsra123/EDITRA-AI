import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { BOOTSTRAPPED_ADMIN_EMAIL, db, handleFirestoreError, OperationType } from '../firebase';
import {
  DEFAULT_EDIT_SETTINGS,
  type ChatItem,
  type EditSettings,
  type ExportJob,
  type HistoryItem,
  type ProjectCategory,
  type ProjectStatus,
  type StudioProject,
  type SupportTicket,
  type UserAccountDoc,
} from '../types';

export function makeSafeId(prefix: string): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return `${prefix}_${rand}`;
}

export async function ensureUserAccountDoc(user: {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
}): Promise<UserAccountDoc> {
  const path = `users/${user.uid}/private/account`;
  const ref = doc(db, 'users', user.uid, 'private', 'account');
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserAccountDoc;
    }
    const email = (user.email || '').toLowerCase();
    const isAdmin = user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
    const payload = {
      uid: user.uid,
      email: email || `${user.uid}@local.user`,
      displayName: (user.displayName || email.split('@')[0] || 'Creator').slice(0, 120),
      photoURL: (user.photoURL || '').slice(0, 1000),
      plan: 'free' as const,
      freeExportsUsed: 0,
      freeExportsLimit: 5,
      chatMessagesToday: 0,
      storageBytesUsed: 0,
      role: isAdmin ? ('admin' as const) : ('user' as const),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      uid: payload.uid,
      email: payload.email,
      displayName: payload.displayName,
      photoURL: payload.photoURL,
      plan: payload.plan,
      freeExportsUsed: 0,
      freeExportsLimit: 5,
      chatMessagesToday: 0,
      storageBytesUsed: 0,
      role: payload.role,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function syncUserExportCount(uid: string, usedCount: number, storageBytes: number): Promise<void> {
  const path = `users/${uid}/private/account`;
  try {
    const ref = doc(db, 'users', uid, 'private', 'account');
    await updateDoc(ref, {
      freeExportsUsed: Math.max(0, Math.round(usedCount)),
      storageBytesUsed: Math.max(0, Math.round(storageBytes)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Could not mirror export counter to Firestore:', err);
  }
}

export async function listUserProjects(uid: string): Promise<StudioProject[]> {
  const path = 'projects';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(60));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as StudioProject);
    items.sort((a, b) => {
      const at = (a.updatedAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const bt = (b.updatedAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return bt - at;
    });
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createProjectDoc(params: {
  ownerId: string;
  title: string;
  category?: ProjectCategory;
  status?: ProjectStatus;
  sourceFileId?: string;
  sourceFileName?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  fileSizeBytes?: number;
  thumbnailUrl?: string;
  notes?: string;
  settings?: Partial<EditSettings>;
}): Promise<StudioProject> {
  const id = makeSafeId('proj');
  const path = `projects/${id}`;
  const settings = { ...DEFAULT_EDIT_SETTINGS, ...(params.settings ?? {}) };
  const durationSec = params.durationSec ?? 6;
  const trimEnd = Math.min(durationSec, Math.max(0.5, settings.trimEnd || durationSec));

  const data = {
    id,
    ownerId: params.ownerId,
    title: params.title.trim().slice(0, 120) || 'Untitled Project',
    status: params.status ?? 'draft',
    category: params.category ?? 'editing',
    sourceFileId: params.sourceFileId ?? '',
    sourceFileName: (params.sourceFileName ?? '').slice(0, 255),
    referenceFileId: '',
    durationSec,
    width: params.width ?? 1280,
    height: params.height ?? 720,
    fileSizeBytes: Math.min(10737418240, Math.max(0, Math.round(params.fileSizeBytes ?? 0))),
    aspectRatio: settings.aspectRatio,
    quality: settings.quality,
    trimStart: settings.trimStart,
    trimEnd,
    brightness: settings.brightness,
    contrast: settings.contrast,
    saturation: settings.saturation,
    warmth: settings.warmth,
    sharpness: settings.sharpness,
    vignette: settings.vignette,
    speed: settings.speed,
    volume: settings.volume,
    muted: settings.muted,
    denoiseAudio: settings.denoiseAudio,
    fadeInSec: settings.fadeInSec,
    fadeOutSec: settings.fadeOutSec,
    presetName: settings.presetName.slice(0, 64),
    lastExportJobId: '',
    thumbnailUrl: (params.thumbnailUrl ?? '').slice(0, 1000),
    notes: (params.notes ?? '').slice(0, 1000),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'projects', id), data);
    return data as StudioProject;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveProjectDoc(
  projectId: string,
  updates: Partial<
    Pick<
      StudioProject,
      | 'title'
      | 'status'
      | 'category'
      | 'sourceFileId'
      | 'sourceFileName'
      | 'referenceFileId'
      | 'durationSec'
      | 'width'
      | 'height'
      | 'fileSizeBytes'
      | 'aspectRatio'
      | 'quality'
      | 'trimStart'
      | 'trimEnd'
      | 'brightness'
      | 'contrast'
      | 'saturation'
      | 'warmth'
      | 'sharpness'
      | 'vignette'
      | 'speed'
      | 'volume'
      | 'muted'
      | 'denoiseAudio'
      | 'fadeInSec'
      | 'fadeOutSec'
      | 'presetName'
      | 'lastExportJobId'
      | 'thumbnailUrl'
      | 'notes'
    >
  >
): Promise<void> {
  const path = `projects/${projectId}`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  for (const [key, val] of Object.entries(updates)) {
    if (val !== undefined) {
      if (key === 'fileSizeBytes' && typeof val === 'number') {
        clean[key] = Math.min(10737418240, Math.max(0, Math.round(val)));
      } else {
        clean[key] = typeof val === 'string' ? val.slice(0, key === 'notes' || key === 'thumbnailUrl' ? 1000 : 255) : val;
      }
    }
  }
  try {
    await updateDoc(doc(db, 'projects', projectId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteProjectDoc(projectId: string): Promise<void> {
  const path = `projects/${projectId}`;
  try {
    await deleteDoc(doc(db, 'projects', projectId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function appendProjectHistory(
  ownerId: string,
  projectId: string,
  summary: string,
  source: HistoryItem['source']
): Promise<HistoryItem> {
  const id = makeSafeId('hist');
  const path = `projects/${projectId}/history/${id}`;
  try {
    await setDoc(doc(db, 'projects', projectId, 'history', id), {
      id,
      ownerId,
      projectId,
      summary: summary.slice(0, 240),
      source,
      createdAt: serverTimestamp(),
    });
    return { id, summary: summary.slice(0, 240), source, createdAt: new Date().toISOString() };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listProjectHistory(projectId: string): Promise<HistoryItem[]> {
  const path = `projects/${projectId}/history`;
  try {
    const q = query(collection(db, 'projects', projectId, 'history'), orderBy('createdAt', 'desc'), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as {
        id: string;
        summary: string;
        source: HistoryItem['source'];
        createdAt?: { toDate?: () => Date };
      };
      return {
        id: data.id,
        summary: data.summary,
        source: data.source,
        createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : new Date().toISOString(),
      };
    });
  } catch (err) {
    console.warn('Could not load project history:', err);
    return [];
  }
}

export async function recordExportJobInFirestore(ownerId: string, job: ExportJob): Promise<void> {
  const path = `exportJobs/${job.jobId}`;
  try {
    await setDoc(doc(db, 'exportJobs', job.jobId), {
      id: job.jobId,
      ownerId,
      projectId: job.projectId,
      projectTitle: job.projectTitle.slice(0, 120),
      status: job.status,
      aspectRatio: job.aspectRatio,
      quality: job.quality,
      outputFileId: job.outputFileId ?? '',
      outputBytes: job.outputBytes ?? 0,
      durationSec: job.outputDurationSec ?? 0,
      errorMessage: (job.errorMessage ?? '').slice(0, 500),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Could not mirror export job to Firestore:', err);
  }
}

export async function saveChatMessageToFirestore(params: {
  ownerId: string;
  projectId: string;
  role: 'user' | 'assistant';
  text: string;
  suggestedActionLabel?: string;
}): Promise<void> {
  const id = makeSafeId('msg');
  const path = `chatMessages/${id}`;
  try {
    await setDoc(doc(db, 'chatMessages', id), {
      id,
      ownerId: params.ownerId,
      projectId: params.projectId.slice(0, 128),
      role: params.role,
      text: params.text.slice(0, 4000),
      suggestedActionLabel: (params.suggestedActionLabel ?? '').slice(0, 200),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Could not save chat message:', err);
  }
}

export async function listUserChatMessages(uid: string): Promise<ChatItem[]> {
  const path = 'chatMessages';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(40));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => {
      const data = d.data() as {
        id: string;
        role: 'user' | 'assistant';
        text: string;
        createdAt?: { toDate?: () => Date; seconds?: number };
      };
      return {
        id: data.id,
        role: data.role,
        text: data.text,
        createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : new Date().toISOString(),
        sortSec: data.createdAt?.seconds ?? 0,
      };
    });
    items.sort((a, b) => a.sortSec - b.sortSec);
    return items.map(({ sortSec: _, ...rest }) => rest);
  } catch (err) {
    console.warn('Could not load chat history:', err);
    return [];
  }
}

export async function createSupportRequest(params: {
  ownerId: string;
  userEmail: string;
  subject: string;
  message: string;
  type: SupportTicket['type'];
}): Promise<SupportTicket> {
  const id = makeSafeId('sup');
  const path = `supportRequests/${id}`;
  try {
    await setDoc(doc(db, 'supportRequests', id), {
      id,
      ownerId: params.ownerId,
      userEmail: params.userEmail.slice(0, 254),
      subject: params.subject.trim().slice(0, 160),
      message: params.message.trim().slice(0, 2000),
      type: params.type,
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id,
      ownerId: params.ownerId,
      userEmail: params.userEmail,
      subject: params.subject,
      message: params.message,
      type: params.type,
      status: 'open',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listAllSupportRequests(): Promise<SupportTicket[]> {
  const path = 'supportRequests';
  try {
    const q = query(collection(db, path), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as SupportTicket);
  } catch (err) {
    console.warn('Could not list support requests:', err);
    return [];
  }
}

export async function updateSupportTicketStatus(
  id: string,
  status: SupportTicket['status']
): Promise<void> {
  const path = `supportRequests/${id}`;
  try {
    await updateDoc(doc(db, 'supportRequests', id), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
