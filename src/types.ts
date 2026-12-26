export type AspectRatio = '16:9' | '9:16' | '1:1';
export type ExportQuality = '720p' | '1080p' | '4k';
export type PlanId = 'free' | 'creator' | 'pro' | 'enterprise';
export type ProjectStatus = 'draft' | 'saved' | 'exported' | 'failed';
export type ProjectCategory = 'editing' | 'reference' | 'generated_image';
export type NavPage = 'chat' | 'studio' | 'projects' | 'billing' | 'admin' | 'architecture' | 'privacy';

export interface EditSettings {
  aspectRatio: AspectRatio;
  quality: ExportQuality;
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
  fadeInSec: number;
  fadeOutSec: number;
  presetName: string;
}

export interface StudioProject extends EditSettings {
  id: string;
  ownerId: string;
  title: string;
  status: ProjectStatus;
  category: ProjectCategory;
  sourceFileId?: string;
  sourceFileName?: string;
  referenceFileId?: string;
  durationSec: number;
  width: number;
  height: number;
  fileSizeBytes: number;
  lastExportJobId?: string;
  thumbnailUrl?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MediaMeta {
  fileId: string;
  ownerId: string;
  originalName: string;
  mimeType: string;
  kind: 'source' | 'reference' | 'export' | 'thumbnail';
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  bitrateKbps: number;
  waveformPeaks: number[];
  createdAt: string;
}

export interface ExportJob {
  jobId: string;
  ownerId?: string;
  projectId: string;
  projectTitle: string;
  sourceFileId?: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  progressPct: number;
  stage?: string;
  aspectRatio: AspectRatio;
  quality: ExportQuality;
  outputFileId?: string;
  outputBytes?: number;
  outputDurationSec?: number;
  errorMessage?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface SuggestedEdit extends Partial<EditSettings> {
  label: string;
}

export interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  suggestedEdit?: SuggestedEdit | null;
  analyzedFrame?: boolean;
  createdAt: string;
  applied?: boolean;
}

export interface HistoryItem {
  id: string;
  summary: string;
  source: 'manual' | 'chatbot' | 'preset' | 'export' | 'upload';
  createdAt: string;
}

export interface IntegrationItem {
  id: string;
  name: string;
  category: string;
  status: 'live' | 'configured' | 'requires_credentials' | 'missing_config';
  description: string;
  requiredEnv: string | null;
}

export interface QuotaSummary {
  plan: PlanId;
  used: number;
  limit: number;
  remaining: number;
  canExport: boolean;
}

export interface ChatQuotaSummary {
  used: number;
  limit: number;
  remaining: number;
}

export interface PlatformLimits {
  freeExportsLimit: number;
  freeChatDailyLimit: number;
  creatorPriceUsd: number;
  proPriceUsd: number;
  enterprisePriceUsd: number;
  maxUploadMb: number;
  updatedAt: string;
}

export interface SupportTicket {
  id: string;
  ownerId: string;
  userEmail: string;
  subject: string;
  message: string;
  type: 'support' | 'billing_request' | 'feature_request';
  status: 'open' | 'in_review' | 'resolved';
  createdAt?: unknown;
}

export interface UserAccountDoc {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  plan: PlanId;
  freeExportsUsed: number;
  freeExportsLimit: number;
  chatMessagesToday?: number;
  storageBytesUsed?: number;
  role: 'user' | 'admin';
}

export const DEFAULT_EDIT_SETTINGS: EditSettings = {
  aspectRatio: '16:9',
  quality: '1080p',
  trimStart: 0,
  trimEnd: 6,
  brightness: 0,
  contrast: 1,
  saturation: 1,
  warmth: 0,
  sharpness: 0,
  vignette: 0,
  speed: 1,
  volume: 1,
  muted: false,
  denoiseAudio: false,
  fadeInSec: 0,
  fadeOutSec: 0,
  presetName: 'Original',
};
