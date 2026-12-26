import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  Film,
  FolderKanban,
  CreditCard,
  ShieldCheck,
  Layers,
  Lock,
  LogOut,
  MessageSquare,
  Menu,
  X,
  Plus,
  PanelLeftClose,
  PanelLeftOpen,
  Image as ImageIcon,
  Camera,
} from 'lucide-react';
import { AuthGate } from './components/AuthGate';
import { ChatGptWorkspace } from './components/ChatGptWorkspace';
import { StudioEditor } from './components/StudioEditor';
import { ProjectsView } from './components/ProjectsView';
import { BillingView } from './components/BillingView';
import { AdminView } from './components/AdminView';
import { ArchitectureView, PrivacyView } from './components/ArchitectureAndPrivacyViews';
import { ChatbotPanel } from './components/ChatbotPanel';
import { CameraCaptureModal } from './components/CameraCaptureModal';
import { ThumbnailStudioModal } from './components/ThumbnailStudioModal';
import { auth, BOOTSTRAPPED_ADMIN_EMAIL } from './firebase';
import {
  deleteMediaFile,
  fetchAccountQuota,
  fetchMediaMeta,
  fetchMyJobs,
  generateSampleVideo,
  matchReferenceVideo,
  pollExportJob,
  sendChatMessage,
  startExportJob,
  uploadPhotoAsVideo,
  uploadVideoFile,
  type UploadProgress,
} from './lib/api';
import {
  appendProjectHistory,
  createProjectDoc,
  createSupportRequest,
  deleteProjectDoc,
  ensureUserAccountDoc,
  listProjectHistory,
  listUserChatMessages,
  listUserProjects,
  recordExportJobInFirestore,
  saveChatMessageToFirestore,
  saveProjectDoc,
  syncUserExportCount,
} from './lib/firestoreService';
import {
  DEFAULT_EDIT_SETTINGS,
  type ChatItem,
  type ChatQuotaSummary,
  type EditSettings,
  type ExportJob,
  type HistoryItem,
  type IntegrationItem,
  type MediaMeta,
  type NavPage,
  type PlanId,
  type PlatformLimits,
  type QuotaSummary,
  type StudioProject,
  type SuggestedEdit,
} from './types';

function makeLocalDraft(ownerId: string): StudioProject {
  return {
    id: '',
    ownerId,
    title: 'Untitled Studio Project',
    status: 'draft',
    category: 'editing',
    durationSec: 6,
    width: 1280,
    height: 720,
    fileSizeBytes: 0,
    ...DEFAULT_EDIT_SETTINGS,
  };
}

function extractSettings(proj: StudioProject): EditSettings {
  return {
    aspectRatio: proj.aspectRatio || '16:9',
    quality: proj.quality || '1080p',
    trimStart: proj.trimStart ?? 0,
    trimEnd: proj.trimEnd ?? Math.max(0.5, proj.durationSec || 6),
    brightness: proj.brightness ?? 0,
    contrast: proj.contrast ?? 1,
    saturation: proj.saturation ?? 1,
    warmth: proj.warmth ?? 0,
    sharpness: proj.sharpness ?? 0,
    vignette: proj.vignette ?? 0,
    speed: proj.speed ?? 1,
    volume: proj.volume ?? 1,
    muted: Boolean(proj.muted),
    denoiseAudio: Boolean(proj.denoiseAudio),
    fadeInSec: proj.fadeInSec ?? 0,
    fadeOutSec: proj.fadeOutSec ?? 0,
    presetName: proj.presetName || 'Original',
  };
}

const DEFAULT_LIMITS: PlatformLimits = {
  freeExportsLimit: 5,
  freeChatDailyLimit: 30,
  creatorPriceUsd: 19,
  proPriceUsd: 49,
  enterprisePriceUsd: 149,
  maxUploadMb: 0,
  updatedAt: new Date().toISOString(),
};

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [showPublicPrivacy, setShowPublicPrivacy] = useState(false);
  const [page, setPage] = useState<NavPage>('chat');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [chatDrawerOpen, setChatDrawerOpen] = useState(false);

  // Account & server quota state
  const [isAdmin, setIsAdmin] = useState(false);
  const [quota, setQuota] = useState<QuotaSummary>({
    plan: 'free',
    used: 0,
    limit: 5,
    remaining: 5,
    canExport: true,
  });
  const [chatQuota, setChatQuota] = useState<ChatQuotaSummary>({
    used: 0,
    limit: 30,
    remaining: 30,
  });
  const [limits, setLimits] = useState<PlatformLimits>(DEFAULT_LIMITS);
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);

  // Projects & active editor state
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [activeProject, setActiveProject] = useState<StudioProject>(makeLocalDraft('anon'));
  const [settings, setSettings] = useState<EditSettings>(DEFAULT_EDIT_SETTINGS);
  const [undoStack, setUndoStack] = useState<EditSettings[]>([]);
  const [redoStack, setRedoStack] = useState<EditSettings[]>([]);
  const [mediaMeta, setMediaMeta] = useState<MediaMeta | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [exportJobs, setExportJobs] = useState<ExportJob[]>([]);
  const [activeJob, setActiveJob] = useState<ExportJob | null>(null);

  // Async action flags
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState('');
  const localPreviewRef = useRef('');
  const [matchingReference, setMatchingReference] = useState(false);
  const [generatingSample, setGeneratingSample] = useState(false);
  const [saving, setSaving] = useState(false);
  const [studioError, setStudioError] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [thumbnailOpen, setThumbnailOpen] = useState(false);

  const clearLocalPreview = useCallback(() => {
    if (localPreviewRef.current) {
      URL.revokeObjectURL(localPreviewRef.current);
      localPreviewRef.current = '';
    }
    setLocalPreviewUrl('');
  }, []);

  useEffect(() => () => clearLocalPreview(), [clearLocalPreview]);

  // Chatbot state
  const [chatMessages, setChatMessages] = useState<ChatItem[]>([]);
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState('');
  const playheadRef = useRef(0);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => stopPolling(), [stopPolling]);

  const refreshQuota = useCallback(async (uid: string) => {
    try {
      const data = await fetchAccountQuota();
      setIsAdmin(data.isAdmin);
      setQuota(data.quota);
      setChatQuota(data.chatQuota);
      setLimits(data.limits);
      setIntegrations(data.integrations);
      void syncUserExportCount(uid, data.quota.used, data.storageBytesUsed);
    } catch (err) {
      console.warn('Could not load account quota:', err);
    }
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
      if (!fbUser) {
        stopPolling();
        setProjects([]);
        setChatMessages([]);
        setExportJobs([]);
        setActiveJob(null);
        setMediaMeta(null);
        setIsAdmin(false);
        return;
      }

      setProjectsLoading(true);
      try {
        await ensureUserAccountDoc({
          uid: fbUser.uid,
          email: fbUser.email,
          displayName: fbUser.displayName,
          photoURL: fbUser.photoURL,
          emailVerified: fbUser.emailVerified,
        });
        setIsAdmin(
          fbUser.emailVerified &&
            (fbUser.email || '').toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()
        );

        await refreshQuota(fbUser.uid);

        const [projList, jobsRes, msgs] = await Promise.all([
          listUserProjects(fbUser.uid),
          fetchMyJobs().catch(() => ({ jobs: [] as ExportJob[] })),
          listUserChatMessages(fbUser.uid),
        ]);

        setProjects(projList);
        setExportJobs(jobsRes.jobs);
        setChatMessages(msgs);

        if (projList.length > 0) {
          const latest = projList[0];
          setActiveProject(latest);
          setSettings(extractSettings(latest));
          if (latest.sourceFileId) {
            fetchMediaMeta(latest.sourceFileId)
              .then((m) => setMediaMeta(m.media))
              .catch(() => setMediaMeta(null));
          }
          listProjectHistory(latest.id).then(setHistory).catch(() => setHistory([]));
        } else {
          setActiveProject(makeLocalDraft(fbUser.uid));
          setSettings(DEFAULT_EDIT_SETTINGS);
        }
      } catch (err) {
        setStudioError(err instanceof Error ? err.message : 'Failed to initialize studio session.');
      } finally {
        setProjectsLoading(false);
      }
    });
    return unsub;
  }, [refreshQuota, stopPolling]);

  const ensurePersistedProject = useCallback(
    async (override?: Partial<StudioProject>): Promise<StudioProject> => {
      if (!user) throw new Error('Please sign in first.');
      if (activeProject.id) {
        return activeProject;
      }
      const created = await createProjectDoc({
        ownerId: user.uid,
        title: override?.title || activeProject.title || 'Untitled Studio Project',
        category: override?.category || activeProject.category || 'editing',
        status: override?.status || 'draft',
        sourceFileId: override?.sourceFileId ?? activeProject.sourceFileId,
        sourceFileName: override?.sourceFileName ?? activeProject.sourceFileName,
        durationSec: override?.durationSec ?? activeProject.durationSec,
        width: override?.width ?? activeProject.width,
        height: override?.height ?? activeProject.height,
        fileSizeBytes: override?.fileSizeBytes ?? activeProject.fileSizeBytes,
        thumbnailUrl: override?.thumbnailUrl ?? activeProject.thumbnailUrl,
        settings,
      });
      setActiveProject(created);
      setProjects((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
      return created;
    },
    [activeProject, settings, user]
  );

  function handleUpdateSettings(patch: Partial<EditSettings>, recordUndo = false, label?: string) {
    if (recordUndo) {
      setUndoStack((prev) => [...prev.slice(-24), settings]);
      setRedoStack([]);
    }
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      return next;
    });
    if (label && activeProject.id && user) {
      // Keep history local unless preset/chatbot/manual major action
      if (label.startsWith('Preset:') || label.startsWith('AI:')) {
        appendProjectHistory(user.uid, activeProject.id, label, label.startsWith('AI:') ? 'chatbot' : 'preset')
          .then((entry) => setHistory((h) => [entry, ...h].slice(0, 25)))
          .catch(() => undefined);
      }
    }
  }

  function handleUndo() {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [settings, ...r]);
    setSettings(prev);
  }

  function handleRedo() {
    if (redoStack.length === 0) return;
    const next = redoStack[0];
    setRedoStack((r) => r.slice(1));
    setUndoStack((s) => [...s, settings]);
    setSettings(next);
  }

  function handleResetEdits() {
    const dur = Math.max(0.5, mediaMeta?.durationSec || activeProject.durationSec || 6);
    setUndoStack((prev) => [...prev.slice(-24), settings]);
    setRedoStack([]);
    setSettings({ ...DEFAULT_EDIT_SETTINGS, trimEnd: dur });
  }

  async function handleUploadFile(file: File, kind: 'source' | 'reference') {
    if (!user) return;
    setStudioError('');
    setChatError('');
    setUploading(true);
    setUploadProgress({
      pct: 0,
      loadedBytes: 0,
      totalBytes: file.size,
      stage: 'Preparing video...',
    });

    if (kind === 'source') {
      clearLocalPreview();
      try {
        const blobUrl = URL.createObjectURL(file);
        localPreviewRef.current = blobUrl;
        setLocalPreviewUrl(blobUrl);
        setActiveProject((prev) => ({
          ...prev,
          title: prev.id
            ? prev.title
            : file.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Uploaded Project',
        }));
      } catch {
        // ignore if object URL creation fails
      }
    }

    try {
      const media = await uploadVideoFile(file, kind, (progress) => {
        setUploadProgress(progress);
      });

      const resolvedTitle =
        activeProject.id || kind === 'reference'
          ? activeProject.title
          : file.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Uploaded Project';

      // Always update local editor state immediately so the video loads even if Firestore sync is slow/offline
      if (kind === 'source') {
        const nextSettings: EditSettings = {
          ...settings,
          trimStart: 0,
          trimEnd: Math.max(0.5, media.durationSec),
        };
        setSettings(nextSettings);
        setMediaMeta(media);
        setActiveProject((prev) => ({
          ...prev,
          title: resolvedTitle,
          sourceFileId: media.fileId,
          sourceFileName: media.originalName,
          durationSec: media.durationSec,
          width: media.width,
          height: media.height,
          fileSizeBytes: media.sizeBytes,
          trimStart: 0,
          trimEnd: Math.max(0.5, media.durationSec),
          status: 'saved',
        }));
      } else {
        setActiveProject((prev) => ({ ...prev, referenceFileId: media.fileId }));
      }

      // Persist to Firestore (best-effort so cloud sync issues never hide a successfully uploaded video)
      try {
        const proj = await ensurePersistedProject({
          title: resolvedTitle,
          sourceFileId: kind === 'source' ? media.fileId : activeProject.sourceFileId,
          sourceFileName: kind === 'source' ? media.originalName : activeProject.sourceFileName,
          durationSec: kind === 'source' ? media.durationSec : activeProject.durationSec,
          width: kind === 'source' ? media.width : activeProject.width,
          height: kind === 'source' ? media.height : activeProject.height,
          fileSizeBytes: kind === 'source' ? media.sizeBytes : activeProject.fileSizeBytes,
          status: 'saved',
        });

        if (kind === 'reference') {
          await saveProjectDoc(proj.id, { referenceFileId: media.fileId });
          const updated = { ...proj, referenceFileId: media.fileId };
          setActiveProject(updated);
          setProjects((prev) => prev.map((p) => (p.id === proj.id ? updated : p)));
          const h = await appendProjectHistory(user.uid, proj.id, `Attached reference clip: ${media.originalName}`, 'upload');
          setHistory((prev) => [h, ...prev].slice(0, 25));
        } else {
          const updates = {
            title: resolvedTitle,
            sourceFileId: media.fileId,
            sourceFileName: media.originalName,
            durationSec: media.durationSec,
            width: media.width,
            height: media.height,
            fileSizeBytes: media.sizeBytes,
            trimStart: 0,
            trimEnd: Math.max(0.5, media.durationSec),
            status: 'saved' as const,
          };
          await saveProjectDoc(proj.id, updates);
          const updated: StudioProject = { ...proj, ...updates };
          setActiveProject(updated);
          setProjects((prev) => prev.map((p) => (p.id === proj.id ? updated : p)));
          const h = await appendProjectHistory(user.uid, proj.id, `Uploaded video: ${media.originalName}`, 'upload');
          setHistory((prev) => [h, ...prev].slice(0, 25));
        }
      } catch (cloudErr) {
        console.warn('Video uploaded to studio, cloud project sync warning:', cloudErr);
      }

      if (kind === 'source') {
        clearLocalPreview();
        const botMsg: ChatItem = {
          id: `a_${crypto.randomUUID()}`,
          role: 'assistant',
          text: `Video "${media.originalName}" load ho gaya hai (${media.width}×${media.height}, ${media.durationSec.toFixed(1)}s). Ab aap chat se edit instructions de sakte ho, reference style match kar sakte ho, thumbnail bana sakte ho, ya Timeline mein open karke export kar sakte ho!`,
          createdAt: new Date().toISOString(),
        };
        setChatMessages((prev) => [...prev, botMsg]);
        void saveChatMessageToFirestore({
          ownerId: user.uid,
          projectId: activeProject.id || 'global',
          role: 'assistant',
          text: botMsg.text,
        });
      }

      await refreshQuota(user.uid);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed. Please try again.';
      setStudioError(msg);
      setChatError(msg);
      if (kind === 'source') clearLocalPreview();
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  }

  async function handleUploadPhoto(file: File) {
    if (!user) return;
    setStudioError('');
    setChatError('');
    setUploading(true);
    try {
      const media = await uploadPhotoAsVideo(file, settings.aspectRatio, 6);
      const proj = await ensurePersistedProject({
        title: activeProject.id
          ? activeProject.title
          : file.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Photo Motion Clip',
      });
      const nextSettings: EditSettings = {
        ...settings,
        trimStart: 0,
        trimEnd: Math.max(0.5, media.durationSec),
      };
      setSettings(nextSettings);
      setMediaMeta(media);
      const updates = {
        sourceFileId: media.fileId,
        sourceFileName: media.originalName,
        durationSec: media.durationSec,
        width: media.width,
        height: media.height,
        fileSizeBytes: media.sizeBytes,
        trimStart: 0,
        trimEnd: Math.max(0.5, media.durationSec),
        status: 'saved' as const,
      };
      await saveProjectDoc(proj.id, updates);
      const updated: StudioProject = { ...proj, ...updates };
      setActiveProject(updated);
      setProjects((prev) => prev.map((p) => (p.id === proj.id ? updated : p)));
      const h = await appendProjectHistory(user.uid, proj.id, `Converted photo to video: ${file.name}`, 'upload');
      setHistory((prev) => [h, ...prev].slice(0, 25));

      const botMsg: ChatItem = {
        id: `a_${crypto.randomUUID()}`,
        role: 'assistant',
        text: `Photo "${file.name}" ko smooth ${media.durationSec.toFixed(1)}s motion video (${media.width}×${media.height} MP4) mein convert kar diya hai. Ab aap color grading, aspect ratio, ya thumbnail generate kar sakte ho!`,
        createdAt: new Date().toISOString(),
      };
      setChatMessages((prev) => [...prev, botMsg]);
      void saveChatMessageToFirestore({
        ownerId: user.uid,
        projectId: proj.id,
        role: 'assistant',
        text: botMsg.text,
      });
      await refreshQuota(user.uid);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to convert photo to video.';
      setStudioError(msg);
      setChatError(msg);
    } finally {
      setUploading(false);
    }
  }

  async function handleMatchReferenceFile(file: File) {
    if (!user || matchingReference) return;
    setStudioError('');
    setChatError('');
    setMatchingReference(true);

    const userMsg: ChatItem = {
      id: `u_${crypto.randomUUID()}`,
      role: 'user',
      text: `Reference video uploaded: "${file.name}" — match this editing style (color, mood, contrast & framing).`,
      createdAt: new Date().toISOString(),
    };
    setChatMessages((prev) => [...prev, userMsg]);

    try {
      setUploadProgress({
        pct: 0,
        loadedBytes: 0,
        totalBytes: file.size,
        stage: 'Uploading reference video...',
      });
      const refMedia = await uploadVideoFile(file, 'reference', (p) => setUploadProgress(p));
      setUploadProgress(null);
      const proj = await ensurePersistedProject({
        title: activeProject.id ? activeProject.title : 'Reference Style Project',
      });
      await saveProjectDoc(proj.id, { referenceFileId: refMedia.fileId });
      const updatedProj: StudioProject = { ...proj, referenceFileId: refMedia.fileId };
      setActiveProject(updatedProj);
      setProjects((prev) => prev.map((p) => (p.id === proj.id ? updatedProj : p)));
      const h = await appendProjectHistory(user.uid, proj.id, `Matched reference clip: ${refMedia.originalName}`, 'upload');
      setHistory((prev) => [h, ...prev].slice(0, 25));

      void saveChatMessageToFirestore({
        ownerId: user.uid,
        projectId: proj.id,
        role: 'user',
        text: userMsg.text,
      });

      const matchRes = await matchReferenceVideo({
        sourceFileId: updatedProj.sourceFileId || undefined,
        referenceFileId: refMedia.fileId,
      });

      const breakdownText = matchRes.styleBreakdown.length > 0
        ? `\n\nStyle breakdown:\n${matchRes.styleBreakdown.map((b) => `• ${b}`).join('\n')}`
        : '';

      const botMsg: ChatItem = {
        id: `a_${crypto.randomUUID()}`,
        role: 'assistant',
        text: `${matchRes.reply}${breakdownText}`,
        suggestedEdit: matchRes.suggestedEdit,
        analyzedFrame: true,
        createdAt: new Date().toISOString(),
      };
      setChatMessages((prev) => [...prev, botMsg]);
      void saveChatMessageToFirestore({
        ownerId: user.uid,
        projectId: proj.id,
        role: 'assistant',
        text: botMsg.text,
        suggestedActionLabel: matchRes.suggestedEdit.label,
      });
      await refreshQuota(user.uid);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Reference style matching failed.';
      setStudioError(msg);
      setChatError(msg);
    } finally {
      setMatchingReference(false);
      setUploadProgress(null);
    }
  }

  async function handleLoadSample(variant: 'cinema' | 'portrait') {
    if (!user) return;
    setStudioError('');
    setGeneratingSample(true);
    try {
      const media = await generateSampleVideo(variant);
      const sampleTitle = variant === 'portrait' ? 'Studio Portrait Cut' : 'Coastal Highway Reel';
      const sampleThumb =
        variant === 'portrait'
          ? '/src/assets/images/sample_portrait_thumb_1798261390499.jpg'
          : '/src/assets/images/sample_cinema_thumb_1798261389830.jpg';

      const proj = await ensurePersistedProject({
        title: activeProject.id ? activeProject.title : sampleTitle,
        thumbnailUrl: sampleThumb,
      });

      const nextSettings: EditSettings = {
        ...settings,
        aspectRatio: variant === 'portrait' ? '9:16' : '16:9',
        trimStart: 0,
        trimEnd: Math.max(0.5, media.durationSec),
      };
      setSettings(nextSettings);
      setMediaMeta(media);
      const updates = {
        sourceFileId: media.fileId,
        sourceFileName: media.originalName,
        durationSec: media.durationSec,
        width: media.width,
        height: media.height,
        fileSizeBytes: media.sizeBytes,
        thumbnailUrl: sampleThumb,
        aspectRatio: nextSettings.aspectRatio,
        trimStart: 0,
        trimEnd: Math.max(0.5, media.durationSec),
        status: 'saved' as const,
      };
      await saveProjectDoc(proj.id, updates);
      const updated: StudioProject = { ...proj, ...updates };
      setActiveProject(updated);
      setProjects((prev) => prev.map((p) => (p.id === proj.id ? updated : p)));
      const h = await appendProjectHistory(user.uid, proj.id, `Loaded starter clip: ${sampleTitle}`, 'upload');
      setHistory((prev) => [h, ...prev].slice(0, 25));
      await refreshQuota(user.uid);
    } catch (err) {
      setStudioError(err instanceof Error ? err.message : 'Failed to build starter sample video.');
    } finally {
      setGeneratingSample(false);
    }
  }

  async function handleSaveProject() {
    if (!user) return;
    setStudioError('');
    setSaving(true);
    try {
      const proj = await ensurePersistedProject();
      const updates = {
        title: activeProject.title.trim() || 'Untitled Studio Project',
        status: proj.status === 'exported' ? ('exported' as const) : ('saved' as const),
        ...settings,
      };
      await saveProjectDoc(proj.id, updates);
      const updated: StudioProject = { ...proj, ...updates };
      setActiveProject(updated);
      setProjects((prev) => prev.map((p) => (p.id === proj.id ? updated : p)));
      const h = await appendProjectHistory(user.uid, proj.id, `Saved edits (${settings.aspectRatio}, ${settings.quality})`, 'manual');
      setHistory((prev) => [h, ...prev].slice(0, 25));
    } catch (err) {
      setStudioError(err instanceof Error ? err.message : 'Failed to save project.');
    } finally {
      setSaving(false);
    }
  }

  async function handleStartExport() {
    if (!user) return;
    if (!activeProject.sourceFileId) {
      setStudioError('Upload a video or load a starter cinema clip before exporting.');
      return;
    }
    if (!quota.canExport) {
      setPage('billing');
      return;
    }

    setStudioError('');
    stopPolling();

    try {
      const proj = await ensurePersistedProject();
      await saveProjectDoc(proj.id, { ...settings, title: activeProject.title });

      const { job, quota: nextQuota } = await startExportJob({
        projectId: proj.id,
        projectTitle: activeProject.title || proj.title,
        sourceFileId: proj.sourceFileId || activeProject.sourceFileId!,
        aspectRatio: settings.aspectRatio,
        quality: settings.quality,
        trimStart: settings.trimStart,
        trimEnd: settings.trimEnd,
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
      });

      setActiveJob(job);
      setQuota(nextQuota);
      setExportJobs((prev) => [job, ...prev.filter((j) => j.jobId !== job.jobId)]);

      pollTimerRef.current = window.setInterval(async () => {
        try {
          const polled = await pollExportJob(job.jobId);
          setActiveJob(polled.job);
          setQuota(polled.quota);
          setExportJobs((prev) =>
            prev.map((j) => (j.jobId === job.jobId ? polled.job : j))
          );

          if (polled.job.status === 'completed' || polled.job.status === 'failed') {
            stopPolling();
            void recordExportJobInFirestore(user.uid, polled.job);
            if (polled.job.status === 'completed') {
              await saveProjectDoc(proj.id, {
                status: 'exported',
                lastExportJobId: polled.job.jobId,
              });
              setActiveProject((p) => ({ ...p, status: 'exported', lastExportJobId: polled.job.jobId }));
              setProjects((prev) =>
                prev.map((p) => (p.id === proj.id ? { ...p, status: 'exported', lastExportJobId: polled.job.jobId } : p))
              );
              const h = await appendProjectHistory(
                user.uid,
                proj.id,
                `Exported verified MP4 (${polled.job.aspectRatio} ${polled.job.quality})`,
                'export'
              );
              setHistory((prev) => [h, ...prev].slice(0, 25));
              await refreshQuota(user.uid);
            }
          }
        } catch {
          stopPolling();
        }
      }, 1200);
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === 'QUOTA_EXCEEDED') {
        await refreshQuota(user.uid);
        setPage('billing');
        return;
      }
      setStudioError(e.message || 'Export failed to start.');
    }
  }

  async function handleChatSend(text: string, analyzeCurrentFrame: boolean) {
    if (!user || chatSending) return;
    setChatError('');
    setChatSending(true);

    const userMsg: ChatItem = {
      id: `u_${crypto.randomUUID()}`,
      role: 'user',
      text,
      createdAt: new Date().toISOString(),
    };
    setChatMessages((prev) => [...prev, userMsg]);
    void saveChatMessageToFirestore({
      ownerId: user.uid,
      projectId: activeProject.id || 'global',
      role: 'user',
      text,
    });

    try {
      const historyPayload = chatMessages.slice(-8).map((m) => ({ role: m.role, text: m.text }));
      const res = await sendChatMessage({
        message: text,
        history: historyPayload,
        projectContext: {
          title: activeProject.title,
          durationSec: mediaMeta?.durationSec || activeProject.durationSec || 6,
          width: mediaMeta?.width || activeProject.width || 1280,
          height: mediaMeta?.height || activeProject.height || 720,
          aspectRatio: settings.aspectRatio,
          quality: settings.quality,
          trimStart: settings.trimStart,
          trimEnd: settings.trimEnd,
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
          hasVideo: Boolean(activeProject.sourceFileId),
        },
        sourceFileId: activeProject.sourceFileId || undefined,
        analyzeCurrentFrame,
        playheadSec: playheadRef.current,
      });

      const botMsg: ChatItem = {
        id: `a_${crypto.randomUUID()}`,
        role: 'assistant',
        text: res.reply,
        suggestedEdit: res.suggestedEdit,
        analyzedFrame: res.analyzedFrame,
        createdAt: new Date().toISOString(),
      };
      setChatMessages((prev) => [...prev, botMsg]);
      setChatQuota(res.chatQuota);
      void saveChatMessageToFirestore({
        ownerId: user.uid,
        projectId: activeProject.id || 'global',
        role: 'assistant',
        text: res.reply,
        suggestedActionLabel: res.suggestedEdit?.label,
      });
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Chatbot request failed.');
    } finally {
      setChatSending(false);
    }
  }

  function handleApplySuggestedEdit(messageId: string, edit: SuggestedEdit, openStudio = false) {
    const { label, ...patch } = edit;
    handleUpdateSettings(patch, true, `AI: ${label}`);
    setChatMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, applied: true } : m))
    );
    if (openStudio) setPage('studio');
  }

  function handleStartNewChat() {
    if (!user) return;
    setChatMessages([]);
    setChatError('');
    setActiveProject(makeLocalDraft(user.uid));
    setSettings(DEFAULT_EDIT_SETTINGS);
    setMediaMeta(null);
    setHistory([]);
    setActiveJob(null);
    setUndoStack([]);
    setRedoStack([]);
    setPage('chat');
    setMobileNavOpen(false);
  }

  async function handleResumeProject(proj: StudioProject) {
    setActiveProject(proj);
    setSettings(extractSettings(proj));
    setUndoStack([]);
    setRedoStack([]);
    setActiveJob(null);
    setStudioError('');
    setPage('studio');

    if (proj.sourceFileId) {
      fetchMediaMeta(proj.sourceFileId)
        .then((m) => setMediaMeta(m.media))
        .catch(() => setMediaMeta(null));
    } else {
      setMediaMeta(null);
    }
    listProjectHistory(proj.id).then(setHistory).catch(() => setHistory([]));
  }

  async function handleNewProject(category: 'editing' | 'reference' | 'generated_image') {
    if (!user) return;
    const created = await createProjectDoc({
      ownerId: user.uid,
      title: `New ${category === 'reference' ? 'Reference' : 'Video'} Project`,
      category,
      status: 'draft',
    });
    setProjects((prev) => [created, ...prev]);
    setActiveProject(created);
    setSettings(DEFAULT_EDIT_SETTINGS);
    setMediaMeta(null);
    setHistory([]);
    setActiveJob(null);
    setUndoStack([]);
    setRedoStack([]);
    setPage('studio');
  }

  async function handleRenameProject(projectId: string, newTitle: string) {
    await saveProjectDoc(projectId, { title: newTitle });
    setProjects((prev) => prev.map((p) => (p.id === projectId ? { ...p, title: newTitle } : p)));
    if (activeProject.id === projectId) {
      setActiveProject((p) => ({ ...p, title: newTitle }));
    }
  }

  async function handleDeleteProject(proj: StudioProject) {
    await deleteProjectDoc(proj.id);
    if (proj.sourceFileId) {
      void deleteMediaFile(proj.sourceFileId).catch(() => undefined);
    }
    if (proj.referenceFileId) {
      void deleteMediaFile(proj.referenceFileId).catch(() => undefined);
    }
    setProjects((prev) => prev.filter((p) => p.id !== proj.id));
    if (activeProject.id === proj.id && user) {
      setActiveProject(makeLocalDraft(user.uid));
      setSettings(DEFAULT_EDIT_SETTINGS);
      setMediaMeta(null);
      setHistory([]);
    }
    if (user) void refreshQuota(user.uid);
  }

  async function handleSubmitPlanRequest(plan: PlanId, note: string) {
    if (!user) return;
    await createSupportRequest({
      ownerId: user.uid,
      userEmail: user.email || 'unknown',
      subject: `Plan Upgrade Request: ${plan.toUpperCase()}`,
      message: note.trim() || `User confirmed interest in upgrading from ${quota.plan} to ${plan}. No charge processed.`,
      type: 'billing_request',
    });
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0B0D12] text-[#8C96A8] flex items-center justify-center text-sm">
        Initializing EDITRA AI Studio...
      </div>
    );
  }

  if (!user) {
    if (showPublicPrivacy) {
      return (
        <div className="min-h-screen bg-[#0B0D12]">
          <PrivacyView onBack={() => setShowPublicPrivacy(false)} />
        </div>
      );
    }
    return <AuthGate onOpenPrivacy={() => setShowPublicPrivacy(true)} />;
  }

  const navItems: Array<{ id: NavPage; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'chat', label: 'AI Chat', icon: MessageSquare },
    { id: 'studio', label: 'Studio Editor', icon: Film },
    { id: 'projects', label: 'My Projects', icon: FolderKanban },
    { id: 'billing', label: 'Plans & Quota', icon: CreditCard },
    { id: 'architecture', label: 'Integrations', icon: Layers },
    ...(isAdmin ? [{ id: 'admin' as NavPage, label: 'Admin', icon: ShieldCheck }] : []),
    { id: 'privacy', label: 'Privacy', icon: Lock },
  ];

  const stripeLive = integrations.some((i) => i.id === 'stripe' && i.status === 'configured');
  const exportPct = quota.limit > 0 ? Math.min(100, Math.round((quota.used / quota.limit) * 100)) : 0;

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[#14161B] text-[#ECEFF4]">
      {/* ChatGPT-Style Collapsible Left Sidebar */}
      <aside
        className={`${
          mobileNavOpen
            ? 'flex fixed inset-y-0 left-0 z-50 w-[264px]'
            : 'hidden'
        } ${
          sidebarOpen ? 'lg:flex lg:w-[256px]' : 'lg:hidden'
        } flex-col justify-between shrink-0 bg-[#0D0F13] border-r border-[#1F232C]`}
      >
        <div className="flex flex-col min-h-0 flex-1">
          {/* Sidebar top action row */}
          <div className="px-3 h-12 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={handleStartNewChat}
              className="flex-1 inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg text-[#ECEFF4] hover:bg-[#1A1D25] transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              New chat
            </button>
            <button
              type="button"
              onClick={() => {
                setSidebarOpen(false);
                setMobileNavOpen(false);
              }}
              aria-label="Close sidebar"
              className="p-1.5 rounded-lg text-[#8E98A8] hover:text-white hover:bg-[#1A1D25] transition-colors"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>

          {/* Primary Navigation */}
          <nav className="px-2.5 py-2 space-y-0.5 shrink-0">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setPage(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#1D212A] text-[#F5F7FA]'
                      : 'text-[#98A2B3] hover:text-[#F5F7FA] hover:bg-[#161920]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Recent Projects / Chats list */}
          {projects.length > 0 && (
            <div className="px-2.5 pt-4 mt-2 border-t border-[#1C2029] flex-1 overflow-y-auto space-y-1">
              <p className="px-3 pb-1 text-[11px] font-medium text-[#6F7887]">Recent projects</p>
              {projects.slice(0, 12).map((proj) => {
                const isSelected = proj.id === activeProject.id;
                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => {
                      void handleResumeProject(proj);
                      setPage('chat');
                      setMobileNavOpen(false);
                    }}
                    className={`w-full text-left px-3 py-1.5 rounded-lg text-[13px] truncate transition-colors ${
                      isSelected
                        ? 'bg-[#1A1E27] text-[#F5F7FA]'
                        : 'text-[#98A2B3] hover:bg-[#161920] hover:text-[#E4E7EC]'
                    }`}
                  >
                    {proj.title}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Bottom Free Exports & User Profile */}
        <div className="p-3 space-y-2.5 border-t border-[#1C2029] shrink-0">
          <button
            type="button"
            onClick={() => {
              setPage('billing');
              setMobileNavOpen(false);
            }}
            className="w-full text-left bg-[#151820] border border-[#242936] hover:border-[#343B4D] rounded-xl p-2.5 space-y-1.5 transition-colors"
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#D0D5DD] font-medium">
                {quota.plan === 'free' ? 'Free exports' : `${quota.plan.toUpperCase()} plan`}
              </span>
              <span className="font-mono tabular-nums text-[#98A2B3]">
                {quota.plan === 'free' ? `${quota.remaining}/${quota.limit} left` : 'Unlimited'}
              </span>
            </div>
            {quota.plan === 'free' && (
              <div className="h-1 bg-[#222733] rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${quota.remaining === 0 ? 'bg-amber-500' : 'bg-[#ECEFF4]'}`}
                  style={{ width: `${exportPct}%` }}
                />
              </div>
            )}
          </button>

          <div className="flex items-center justify-between gap-2 px-1.5 py-1">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#ECEFF4] truncate">
                {user.displayName || 'Creator'}
              </p>
              <p className="text-[11px] text-[#7D8798] truncate">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              aria-label="Sign out"
              title="Sign out"
              className="p-1.5 rounded-lg text-[#8E98A8] hover:text-white hover:bg-[#1A1D25] shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile sidebar backdrop */}
      {mobileNavOpen && (
        <div
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden fixed inset-0 z-40 bg-black/60"
        />
      )}

      {/* Center Column: Minimal ChatGPT Header + Active View */}
      <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
        <header className="h-12 px-4 border-b border-[#1F232C] bg-[#14161B] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              className="lg:hidden p-1.5 rounded-lg text-[#98A2B3] hover:text-white hover:bg-[#1F232C]"
              aria-label="Toggle menu"
            >
              {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="hidden lg:inline-flex p-1.5 rounded-lg text-[#98A2B3] hover:text-white hover:bg-[#1F232C]"
                aria-label="Open sidebar"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}
            <span className="text-sm font-semibold tracking-tight font-display text-[#F5F7FA] whitespace-nowrap shrink-0">
              EDITRA AI
            </span>
            {activeProject.sourceFileId && (
              <span className="hidden sm:inline text-xs text-[#7D8798] truncate">
                · {activeProject.title}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {page === 'chat' ? (
              <button
                type="button"
                onClick={() => setPage('studio')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full border border-[#2C313D] bg-[#1D2028] text-[#E4E7EC] hover:bg-[#252A35] transition-colors whitespace-nowrap"
              >
                <Film className="w-3.5 h-3.5" />
                Open Studio
              </button>
            ) : page === 'studio' ? (
              <>
                <button
                  type="button"
                  onClick={() => setCameraOpen(true)}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full border border-[#2C313D] bg-[#1A1D25] text-[#D0D5DD] hover:bg-[#252A35] transition-colors whitespace-nowrap"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Camera
                </button>
                <button
                  type="button"
                  onClick={() => setThumbnailOpen(true)}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full border border-[#2C313D] bg-[#1A1D25] text-[#D0D5DD] hover:bg-[#252A35] transition-colors whitespace-nowrap"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  Thumbnail
                </button>
                <button
                  type="button"
                  onClick={() => setPage('chat')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full border border-[#2C313D] bg-[#1D2028] text-[#E4E7EC] hover:bg-[#252A35] transition-colors whitespace-nowrap"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Full Chat
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setPage('chat')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full border border-[#2C313D] bg-[#1D2028] text-[#E4E7EC] hover:bg-[#252A35] transition-colors whitespace-nowrap"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Back to Chat
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 min-w-0 min-h-0 overflow-hidden flex">
          <div className="flex-1 min-w-0 min-h-0 overflow-hidden">
            {page === 'chat' && (
              <ChatGptWorkspace
                messages={chatMessages}
                sending={chatSending}
                error={chatError}
                chatQuota={chatQuota}
                quota={quota}
                project={activeProject}
                settings={settings}
                mediaMeta={mediaMeta}
                activeJob={activeJob}
                uploading={uploading}
                uploadProgress={uploadProgress}
                uploadError={studioError}
                localPreviewUrl={localPreviewUrl}
                matchingReference={matchingReference}
                generatingSample={generatingSample}
                onSend={(text, frame) => void handleChatSend(text, frame)}
                onApplyEdit={handleApplySuggestedEdit}
                onUploadFile={(f, kind) => void handleUploadFile(f, kind)}
                onUploadPhoto={(f) => void handleUploadPhoto(f)}
                onMatchReferenceFile={(f) => void handleMatchReferenceFile(f)}
                onOpenCamera={() => setCameraOpen(true)}
                onOpenThumbnail={() => setThumbnailOpen(true)}
                onLoadSample={(v) => void handleLoadSample(v)}
                onStartExport={() => void handleStartExport()}
                onOpenStudio={() => setPage('studio')}
                onOpenBilling={() => setPage('billing')}
              />
            )}

            {page === 'studio' && (
              <StudioEditor
                project={activeProject}
                settings={settings}
                mediaMeta={mediaMeta}
                history={history}
                quota={quota}
                activeJob={activeJob}
                canUndo={undoStack.length > 0}
                canRedo={redoStack.length > 0}
                uploading={uploading}
                uploadProgress={uploadProgress}
                localPreviewUrl={localPreviewUrl}
                generatingSample={generatingSample}
                saving={saving}
                errorBanner={studioError}
                onTitleChange={(title) => setActiveProject((p) => ({ ...p, title }))}
                onUpdateSettings={handleUpdateSettings}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onResetEdits={handleResetEdits}
                onUploadFile={(f, kind) => void handleUploadFile(f, kind)}
                onLoadSample={(v) => void handleLoadSample(v)}
                onSaveProject={() => void handleSaveProject()}
                onStartExport={() => void handleStartExport()}
                onOpenBilling={() => setPage('billing')}
                onToggleChatMobile={() => setChatDrawerOpen(true)}
                onPlayheadChange={(sec) => {
                  playheadRef.current = sec;
                }}
              />
            )}

            {page === 'projects' && (
              <ProjectsView
                projects={projects}
                exportJobs={exportJobs}
                activeProjectId={activeProject.id}
                loading={projectsLoading}
                onResumeProject={(p) => void handleResumeProject(p)}
                onNewProject={(cat) => void handleNewProject(cat)}
                onRenameProject={(id, t) => void handleRenameProject(id, t)}
                onDeleteProject={(p) => void handleDeleteProject(p)}
              />
            )}

            {page === 'billing' && (
              <BillingView
                quota={quota}
                chatQuota={chatQuota}
                limits={limits}
                stripeLive={stripeLive}
                onSubmitPlanRequest={handleSubmitPlanRequest}
              />
            )}

            {page === 'admin' && isAdmin && <AdminView />}
            {page === 'architecture' && <ArchitectureView integrations={integrations} />}
            {page === 'privacy' && <PrivacyView />}
          </div>

          {/* Docked Side Chatbot ONLY when inside full Studio Editor */}
          {page === 'studio' && (
            <div className="hidden lg:block w-[320px] shrink-0 h-full">
              <ChatbotPanel
                messages={chatMessages}
                sending={chatSending}
                error={chatError}
                chatQuota={chatQuota}
                hasVideo={Boolean(activeProject.sourceFileId)}
                onSend={(text, frame) => void handleChatSend(text, frame)}
                onApplyEdit={(id, edit) => handleApplySuggestedEdit(id, edit, false)}
                editSettings={settings}
              />
            </div>
          )}
        </main>
      </div>

      {/* Mobile / Tablet Chatbot Slide-Over for Studio view */}
      {chatDrawerOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex justify-end bg-black/60">
          <div className="w-full max-w-[340px] h-full">
            <ChatbotPanel
              messages={chatMessages}
              sending={chatSending}
              error={chatError}
              chatQuota={chatQuota}
              hasVideo={Boolean(activeProject.sourceFileId)}
              onSend={(text, frame) => void handleChatSend(text, frame)}
              onApplyEdit={(id, edit) => {
                handleApplySuggestedEdit(id, edit, false);
                setChatDrawerOpen(false);
              }}
              onCloseMobile={() => setChatDrawerOpen(false)}
              editSettings={settings}
            />
          </div>
        </div>
      )}

      {/* Live Camera Video & Photo Capture Modal */}
      {cameraOpen && (
        <CameraCaptureModal
          onClose={() => setCameraOpen(false)}
          onCaptureVideo={(file) => void handleUploadFile(file, 'source')}
          onCapturePhoto={(file) => void handleUploadPhoto(file)}
        />
      )}

      {/* HD Thumbnail Studio Modal */}
      {thumbnailOpen && (
        <ThumbnailStudioModal
          sourceFileId={activeProject.sourceFileId}
          projectTitle={activeProject.title}
          settings={settings}
          onClose={() => setThumbnailOpen(false)}
        />
      )}
    </div>
  );
}
