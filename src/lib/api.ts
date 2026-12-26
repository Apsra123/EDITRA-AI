import { auth } from '../firebase';
import type {
  ChatItem,
  ChatQuotaSummary,
  EditSettings,
  ExportJob,
  IntegrationItem,
  MediaMeta,
  PlanId,
  PlatformLimits,
  QuotaSummary,
  SuggestedEdit,
} from '../types';

async function getIdToken(forceRefresh = false): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in to continue.');
  return user.getIdToken(forceRefresh);
}

export async function getAuthenticatedMediaUrl(
  fileId: string,
  download = false,
  forceRefresh = false
): Promise<string> {
  const token = await getIdToken(forceRefresh);
  const params = new URLSearchParams({ token });
  if (download) params.set('download', '1');
  return `/api/media/${encodeURIComponent(fileId)}?${params.toString()}`;
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = await getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (!(init.body instanceof FormData) && !(init.body instanceof Blob) && !(init.body instanceof ArrayBuffer) && init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(url, { ...init, headers });
  const rawText = await resp.text();
  let data = {} as T & { error?: string; code?: string };
  if (rawText) {
    try {
      data = JSON.parse(rawText) as T & { error?: string; code?: string };
    } catch {
      // Non-JSON proxy response (e.g. Cloud Run 413/502 HTML page)
    }
  }
  if (!resp.ok) {
    const fallback =
      resp.status === 413
        ? 'File is too large for a single request. Please retry uploading.'
        : resp.status === 401
          ? 'Session expired. Please sign in again.'
          : resp.status === 502 || resp.status === 504
            ? 'Server took too long to respond. Please try again.'
            : `Request failed (${resp.status})`;
    const err = new Error(data.error || fallback) as Error & {
      status?: number;
      code?: string;
    };
    err.status = resp.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

export interface UploadProgress {
  pct: number;
  loadedBytes: number;
  totalBytes: number;
  stage: string;
}

export interface AccountQuotaResponse {
  uid: string;
  isAdmin: boolean;
  quota: QuotaSummary;
  chatQuota: ChatQuotaSummary;
  storageBytesUsed: number;
  limits: PlatformLimits;
  integrations: IntegrationItem[];
}

export function fetchAccountQuota(): Promise<AccountQuotaResponse> {
  return apiFetch<AccountQuotaResponse>('/api/account/quota');
}

export async function uploadVideoFile(
  file: File,
  kind: 'source' | 'reference' = 'source',
  onProgress?: (progress: UploadProgress) => void
): Promise<MediaMeta> {
  if (!file || file.size === 0) {
    throw new Error('Selected video file is empty. Please choose a valid video.');
  }

  onProgress?.({
    pct: 0,
    loadedBytes: 0,
    totalBytes: file.size,
    stage: 'Starting upload...',
  });

  // Chunked upload bypasses Cloud Run's 32 MB single-request body limit cleanly
  const { uploadId, chunkSizeBytes } = await apiFetch<{ uploadId: string; chunkSizeBytes: number }>(
    '/api/media/upload/init',
    {
      method: 'POST',
      body: JSON.stringify({
        fileName: file.name || 'video.mp4',
        mimeType: file.type || 'video/mp4',
        totalBytes: file.size,
        kind,
      }),
    }
  );

  const chunkSize = Math.max(1024 * 1024, Math.min(8 * 1024 * 1024, chunkSizeBytes || 6 * 1024 * 1024));
  const totalChunks = Math.ceil(file.size / chunkSize);
  let loadedBytes = 0;

  try {
    for (let index = 0; index < totalChunks; index++) {
      const start = index * chunkSize;
      const end = Math.min(file.size, start + chunkSize);
      const blob = file.slice(start, end);

      let lastErr: Error | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const token = await getIdToken(attempt > 0);
          const resp = await fetch('/api/media/upload/chunk', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/octet-stream',
              'x-upload-id': uploadId,
              'x-chunk-index': String(index),
            },
            body: blob,
          });
          if (!resp.ok) {
            const payload = (await resp.json().catch(() => ({}))) as { error?: string };
            throw new Error(payload.error || `Chunk upload failed (${resp.status})`);
          }
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error('Network error during upload');
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
          }
        }
      }

      if (lastErr) throw lastErr;

      loadedBytes = end;
      const pct = Math.min(92, Math.round((loadedBytes / file.size) * 92));
      onProgress?.({
        pct,
        loadedBytes,
        totalBytes: file.size,
        stage: `Uploading (${index + 1}/${totalChunks})...`,
      });
    }

    onProgress?.({
      pct: 95,
      loadedBytes: file.size,
      totalBytes: file.size,
      stage: 'Optimizing video for playback...',
    });

    const res = await apiFetch<{ media: MediaMeta }>('/api/media/upload/complete', {
      method: 'POST',
      body: JSON.stringify({ uploadId }),
    });

    onProgress?.({
      pct: 100,
      loadedBytes: file.size,
      totalBytes: file.size,
      stage: 'Ready to edit',
    });

    return res.media;
  } catch (err) {
    void apiFetch('/api/media/upload/abort', {
      method: 'POST',
      body: JSON.stringify({ uploadId }),
    }).catch(() => undefined);
    throw err;
  }
}

export async function generateSampleVideo(variant: 'cinema' | 'portrait' = 'cinema'): Promise<MediaMeta> {
  const res = await apiFetch<{ media: MediaMeta }>('/api/media/sample', {
    method: 'POST',
    body: JSON.stringify({ variant }),
  });
  return res.media;
}

export async function uploadPhotoAsVideo(
  file: File,
  aspectRatio: EditSettings['aspectRatio'] = '16:9',
  durationSec = 6
): Promise<MediaMeta> {
  const form = new FormData();
  form.append('file', file);
  form.append('aspectRatio', aspectRatio);
  form.append('durationSec', String(durationSec));
  const res = await apiFetch<{ media: MediaMeta }>('/api/media/upload-photo', {
    method: 'POST',
    body: form,
  });
  return res.media;
}

export interface ReferenceMatchResponse {
  reply: string;
  styleBreakdown: string[];
  suggestedEdit: SuggestedEdit;
  referenceColorStats: {
    avgLuma: number;
    minLuma: number;
    maxLuma: number;
    avgSaturation: number;
    warmthDelta: number;
  };
  referenceMeta: {
    width: number;
    height: number;
    durationSec: number;
    fps: number;
  };
}

export function matchReferenceVideo(payload: {
  sourceFileId?: string;
  referenceFileId: string;
  userNote?: string;
}): Promise<ReferenceMatchResponse> {
  return apiFetch<ReferenceMatchResponse>('/api/media/match-reference', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchThumbnailFrames(
  fileId: string,
  timestamps?: number[]
): Promise<{ frames: Array<{ timestampSec: number; dataUrl: string }> }> {
  return apiFetch('/api/media/thumbnail-frames', {
    method: 'POST',
    body: JSON.stringify({ fileId, timestamps }),
  });
}

export function fetchThumbnailCopy(payload: {
  fileId?: string;
  title: string;
  style?: string;
  timestampSec?: number;
}): Promise<{ headlines: string[]; subtitle: string; accentColor: string }> {
  return apiFetch('/api/media/thumbnail-copy', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchMediaMeta(fileId: string): Promise<{ media: MediaMeta }> {
  return apiFetch<{ media: MediaMeta }>(`/api/media/${encodeURIComponent(fileId)}/meta`);
}

export function deleteMediaFile(fileId: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/media/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
  });
}

export function startExportJob(payload: {
  projectId: string;
  projectTitle: string;
  sourceFileId: string;
} & Omit<EditSettings, 'presetName'>): Promise<{ job: ExportJob; quota: QuotaSummary }> {
  return apiFetch<{ job: ExportJob; quota: QuotaSummary }>('/api/jobs/export', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function pollExportJob(jobId: string): Promise<{ job: ExportJob; quota: QuotaSummary }> {
  return apiFetch<{ job: ExportJob; quota: QuotaSummary }>(`/api/jobs/${encodeURIComponent(jobId)}`);
}

export function fetchMyJobs(): Promise<{ jobs: ExportJob[] }> {
  return apiFetch<{ jobs: ExportJob[] }>('/api/jobs');
}

export function sendChatMessage(payload: {
  message: string;
  history: Pick<ChatItem, 'role' | 'text'>[];
  projectContext: {
    title: string;
    durationSec: number;
    width: number;
    height: number;
    aspectRatio: EditSettings['aspectRatio'];
    quality: EditSettings['quality'];
    trimStart: number;
    trimEnd: number;
    brightness: number;
    contrast: number;
    saturation: number;
    warmth: number;
    sharpness: number;
    vignette: number;
    speed: number;
    volume: number;
    muted: boolean;
    denoiseAudio: boolean;
    hasVideo: boolean;
  };
  sourceFileId?: string;
  analyzeCurrentFrame?: boolean;
  playheadSec?: number;
}): Promise<{
  reply: string;
  suggestedEdit: SuggestedEdit | null;
  analyzedFrame: boolean;
  chatQuota: ChatQuotaSummary;
}> {
  return apiFetch('/api/chat', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface AdminOverviewResponse {
  metrics: {
    totalUsers: number;
    activeSubscribers: number;
    monthlyRevenueUsd: number;
    freeTrialExportsConsumed: number;
    completedJobs: number;
    failedJobs: number;
    processingJobs: number;
    storageBytesTotal: number;
  };
  accounts: Array<{
    uid: string;
    emailMasked: string;
    plan: PlanId;
    completedExports: number;
    lastSeenAt: string;
    createdAt: string;
  }>;
  jobs: Array<{
    jobId: string;
    projectTitle: string;
    ownerId: string;
    status: string;
    aspectRatio: string;
    quality: string;
    progressPct: number;
    outputBytes: number;
    errorMessage: string;
    createdAt: string;
  }>;
  limits: PlatformLimits;
  integrations: IntegrationItem[];
}

export function fetchAdminOverview(): Promise<AdminOverviewResponse> {
  return apiFetch<AdminOverviewResponse>('/api/admin/overview');
}

export function updateAdminLimits(limits: Omit<PlatformLimits, 'updatedAt'>): Promise<{ limits: PlatformLimits }> {
  return apiFetch<{ limits: PlatformLimits }>('/api/admin/limits', {
    method: 'PATCH',
    body: JSON.stringify(limits),
  });
}

export function updateAdminAccountPlan(uid: string, plan: PlanId): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>('/api/admin/account-plan', {
    method: 'POST',
    body: JSON.stringify({ uid, plan }),
  });
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatTimecode(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}.${tenths}`;
}
