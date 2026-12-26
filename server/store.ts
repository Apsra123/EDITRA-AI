import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const STORAGE_ROOT = path.resolve(DATA_DIR, 'media');
const STATE_FILE = path.resolve(DATA_DIR, 'server_state.json');

fs.mkdirSync(STORAGE_ROOT, { recursive: true });

export type PlanId = 'free' | 'creator' | 'pro' | 'enterprise';

export interface MediaRecord {
  fileId: string;
  ownerId: string;
  originalName: string;
  storedFileName: string;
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

export interface RenderJobRecord {
  jobId: string;
  ownerId: string;
  ownerEmailHash: string;
  projectId: string;
  projectTitle: string;
  sourceFileId: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  progressPct: number;
  stage: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  quality: '720p' | '1080p' | '4k';
  outputFileId?: string;
  outputBytes?: number;
  outputDurationSec?: number;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccountLedger {
  uid: string;
  emailHash: string;
  emailMasked: string;
  plan: PlanId;
  completedExports: number;
  chatMessagesByDate: Record<string, number>;
  lastSeenAt: string;
  createdAt: string;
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

export interface ServerState {
  accounts: Record<string, AccountLedger>;
  emailExportLedger: Record<string, number>;
  media: Record<string, MediaRecord>;
  jobs: Record<string, RenderJobRecord>;
  limits: PlatformLimits;
}

const DEFAULT_STATE: ServerState = {
  accounts: {},
  emailExportLedger: {},
  media: {},
  jobs: {},
  limits: {
    freeExportsLimit: 5,
    freeChatDailyLimit: 30,
    creatorPriceUsd: 19,
    proPriceUsd: 49,
    enterprisePriceUsd: 149,
    maxUploadMb: 0,
    updatedAt: new Date().toISOString(),
  },
};

function readStateFromDisk(): ServerState {
  try {
    if (!fs.existsSync(STATE_FILE)) {
      return structuredClone(DEFAULT_STATE);
    }
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ServerState>;
    const loadedLimits = { ...DEFAULT_STATE.limits, ...(parsed.limits ?? {}) };
    if (loadedLimits.maxUploadMb > 0 && loadedLimits.maxUploadMb <= 1500) {
      loadedLimits.maxUploadMb = 0; // 0 = no fixed limit
    }
    return {
      accounts: parsed.accounts ?? {},
      emailExportLedger: parsed.emailExportLedger ?? {},
      media: parsed.media ?? {},
      jobs: parsed.jobs ?? {},
      limits: loadedLimits,
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

let state: ServerState = readStateFromDisk();

export function persistState(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpFile, STATE_FILE);
}

export function getState(): ServerState {
  return state;
}

export function hashEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  return crypto.createHash('sha256').update(`editra_trial_v1:${normalized}`).digest('hex');
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, 2);
  return `${visible}***@${domain}`;
}

export function getTodayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function ensureAccount(uid: string, email: string): AccountLedger {
  const emailHash = hashEmail(email || uid);
  let account = state.accounts[uid];
  const now = new Date().toISOString();
  if (!account) {
    // Anti-duplicate-trial protection: carry forward max completed exports linked to the verified email hash
    const priorForEmail = state.emailExportLedger[emailHash] ?? 0;
    account = {
      uid,
      emailHash,
      emailMasked: maskEmail(email),
      plan: 'free',
      completedExports: priorForEmail,
      chatMessagesByDate: {},
      lastSeenAt: now,
      createdAt: now,
    };
    state.accounts[uid] = account;
    persistState();
  } else {
    account.lastSeenAt = now;
    const priorForEmail = state.emailExportLedger[emailHash] ?? 0;
    if (priorForEmail > account.completedExports) {
      account.completedExports = priorForEmail;
    }
    persistState();
  }
  return account;
}

export function getExportQuota(uid: string, email: string) {
  const account = ensureAccount(uid, email);
  const effectiveUsed = Math.max(account.completedExports, state.emailExportLedger[account.emailHash] ?? 0);
  const limit = account.plan === 'free' ? state.limits.freeExportsLimit : 99999;
  const remaining = Math.max(0, limit - effectiveUsed);
  return {
    plan: account.plan,
    used: effectiveUsed,
    limit,
    remaining,
    canExport: account.plan !== 'free' || remaining > 0,
  };
}

export function recordCompletedExport(uid: string, email: string): void {
  const account = ensureAccount(uid, email);
  const next = Math.max(account.completedExports, state.emailExportLedger[account.emailHash] ?? 0) + 1;
  account.completedExports = next;
  state.emailExportLedger[account.emailHash] = next;
  persistState();
}

export function checkAndIncrementChatQuota(uid: string, email: string): { allowed: boolean; used: number; limit: number } {
  const account = ensureAccount(uid, email);
  const today = getTodayKey();
  const used = account.chatMessagesByDate[today] ?? 0;
  const limit = account.plan === 'free' ? state.limits.freeChatDailyLimit : 1000;
  if (used >= limit) {
    return { allowed: false, used, limit };
  }
  account.chatMessagesByDate[today] = used + 1;
  persistState();
  return { allowed: true, used: used + 1, limit };
}

export function resolveUserMediaDir(uid: string): string {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    throw new Error('Invalid user storage identifier');
  }
  const dir = path.resolve(STORAGE_ROOT, uid);
  if (!dir.startsWith(STORAGE_ROOT + path.sep)) {
    throw new Error('Storage path outside allowed root');
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function resolveSafeMediaPath(uid: string, storedFileName: string): string {
  if (!/^[a-zA-Z0-9._-]+$/.test(storedFileName)) {
    throw new Error('Invalid media filename');
  }
  const userDir = resolveUserMediaDir(uid);
  const fullPath = path.resolve(userDir, storedFileName);
  if (!fullPath.startsWith(userDir + path.sep)) {
    throw new Error('Media path traversal blocked');
  }
  return fullPath;
}

export function getUserStorageBytes(uid: string): number {
  let total = 0;
  for (const record of Object.values(state.media)) {
    if (record.ownerId === uid) total += record.sizeBytes;
  }
  return total;
}

export function getTotalServerStorageBytes(): number {
  let total = 0;
  for (const record of Object.values(state.media)) {
    total += record.sizeBytes;
  }
  return total;
}
