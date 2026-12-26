import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAdmin, requireAuth } from './server/auth.ts';
import {
  analyzeColorStats,
  checkFfmpegAvailable,
  createStarterSampleVideo,
  createVideoFromPhoto,
  ensureBrowserPlayableVideo,
  extractFrameJpeg,
  extractMultipleFrames,
  extractWaveformPeaks,
  probeMedia,
  renderVideoJob,
} from './server/ffmpeg.ts';
import { generateThumbnailCopy, matchReferenceVideoStyle, runEditraChat } from './server/gemini.ts';
import {
  checkAndIncrementChatQuota,
  ensureAccount,
  getExportQuota,
  getState,
  getTodayKey,
  getTotalServerStorageBytes,
  getUserStorageBytes,
  hashEmail,
  persistState,
  recordCompletedExport,
  resolveSafeMediaPath,
  resolveUserMediaDir,
  type MediaRecord,
  type RenderJobRecord,
} from './server/store.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// Allowed video & reference MIME types / extensions (broad support for mobile & desktop cameras)
// No artificial file-size cap: chunked uploads support arbitrarily large long & short videos (bounded only by server disk).
const ALLOWED_EXTS = new Set([
  '.mp4', '.mov', '.webm', '.mkv', '.m4v',
  '.avi', '.3gp', '.3g2', '.wmv', '.flv',
  '.ts', '.mts', '.m2ts', '.mpeg', '.mpg', '.ogv',
]);

function isAllowedVideoFile(originalName: string, mimeType?: string): boolean {
  const ext = path.extname(originalName || '').toLowerCase();
  const mime = (mimeType || '').toLowerCase();
  if (ALLOWED_EXTS.has(ext)) return true;
  if (mime.startsWith('video/')) return true;
  if (!ext && mime === 'application/octet-stream') return true;
  return false;
}

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    try {
      const uid = req.user?.uid;
      if (!uid) return cb(new Error('Unauthorized'), '');
      cb(null, resolveUserMediaDir(uid));
    } catch (err) {
      cb(err as Error, '');
    }
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_EXTS.has(ext) ? ext : '.mp4';
    cb(null, `src_${crypto.randomUUID()}${safeExt}`);
  },
});

const upload = multer({
  storage,
  fileFilter: (_req, file, cb) => {
    if (!isAllowedVideoFile(file.originalname, file.mimetype)) {
      cb(new Error('Unsupported file format. Please select a video file (MP4, MOV, WebM, MKV, AVI, 3GP, etc.).'));
      return;
    }
    cb(null, true);
  },
});

interface UploadSession {
  uploadId: string;
  ownerId: string;
  originalName: string;
  mimeType: string;
  kind: 'source' | 'reference';
  totalBytes: number;
  receivedBytes: number;
  tempFileName: string;
  tempFilePath: string;
  nextChunkIndex: number;
  createdAt: number;
}

const uploadSessions = new Map<string, UploadSession>();

// Clean up abandoned chunked upload temp files older than 2 hours
setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [id, sess] of uploadSessions.entries()) {
    if (sess.createdAt < cutoff) {
      try {
        if (fs.existsSync(sess.tempFilePath)) fs.unlinkSync(sess.tempFilePath);
      } catch {
        // ignore cleanup error
      }
      uploadSessions.delete(id);
    }
  }
}, 30 * 60 * 1000).unref();

async function finalizeUploadedVideo(params: {
  uid: string;
  rawFilePath: string;
  rawFileName: string;
  originalName: string;
  fallbackMime: string;
  kind: 'source' | 'reference';
}): Promise<MediaRecord> {
  const probe = await probeMedia(params.rawFilePath);
  const playableFileName = `play_${crypto.randomUUID()}.mp4`;
  const playablePath = resolveSafeMediaPath(params.uid, playableFileName);

  const playable = await ensureBrowserPlayableVideo(params.rawFilePath, probe, playablePath);
  let finalFileName = params.rawFileName;
  let finalPath = params.rawFilePath;
  let finalProbe = playable.probe;

  if (playable.converted && playable.finalPath === playablePath) {
    finalFileName = playableFileName;
    finalPath = playablePath;
    // Remove superseded raw file to save server disk space
    try {
      if (params.rawFilePath !== playablePath && fs.existsSync(params.rawFilePath)) {
        fs.unlinkSync(params.rawFilePath);
      }
    } catch {
      // ignore cleanup error
    }
  } else {
    // Clean up unused temp mp4 if conversion was skipped
    try {
      if (fs.existsSync(playablePath) && playablePath !== finalPath) fs.unlinkSync(playablePath);
    } catch {
      // ignore cleanup error
    }
    finalProbe = probe;
  }

  const waveformPeaks = finalProbe.hasAudio
    ? await extractWaveformPeaks(finalPath, 72)
    : Array.from({ length: 72 }, () => 0.08);

  const fileId = crypto.randomUUID();
  const record: MediaRecord = {
    fileId,
    ownerId: params.uid,
    originalName: path.basename(params.originalName || 'video.mp4').slice(0, 180),
    storedFileName: finalFileName,
    mimeType: playable.mimeType || (params.fallbackMime.startsWith('video/') ? params.fallbackMime : 'video/mp4'),
    kind: params.kind,
    sizeBytes: finalProbe.sizeBytes,
    durationSec: finalProbe.durationSec,
    width: finalProbe.width,
    height: finalProbe.height,
    fps: finalProbe.fps,
    hasAudio: finalProbe.hasAudio,
    bitrateKbps: finalProbe.bitrateKbps,
    waveformPeaks,
    createdAt: new Date().toISOString(),
  };

  const state = getState();
  state.media[fileId] = record;
  persistState();
  return record;
}

const ALLOWED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const photoStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    try {
      const uid = req.user?.uid;
      if (!uid) return cb(new Error('Unauthorized'), '');
      cb(null, resolveUserMediaDir(uid));
    } catch (err) {
      cb(err as Error, '');
    }
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_IMAGE_EXTS.has(ext) ? ext : '.jpg';
    cb(null, `photo_${crypto.randomUUID()}${safeExt}`);
  },
});

const uploadPhoto = multer({
  storage: photoStorage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_IMAGE_EXTS.has(ext) && !file.mimetype.startsWith('image/')) {
      cb(new Error('Only JPG, PNG, or WebP images are supported.'));
      return;
    }
    cb(null, true);
  },
});

function buildIntegrationsStatus(ffmpegOk: boolean) {
  return [
    {
      id: 'ffmpeg',
      name: 'FFmpeg Video Engine',
      category: 'Core Rendering',
      status: ffmpegOk ? 'live' : 'missing_config',
      description: 'Real server-side H.264 MP4 encoding, trimming, aspect ratio conversion, color grading, audio cleanup, and waveform extraction.',
      requiredEnv: ffmpegOk ? null : 'ffmpeg binary on PATH',
    },
    {
      id: 'gemini_chat',
      name: 'Gemini Editing Chatbot (gemini-helium)',
      category: 'Conversational AI',
      status: process.env.GEMINI_API_KEY ? 'live' : 'missing_config',
      description: 'Natural-language editing co-pilot (English & Hinglish), frame visual critique, and one-click timeline/grading actions.',
      requiredEnv: process.env.GEMINI_API_KEY ? null : 'GEMINI_API_KEY',
    },
    {
      id: 'firebase',
      name: 'Firebase Auth & Firestore',
      category: 'Accounts & Database',
      status: 'live',
      description: 'Verified Google Sign-In, saved projects, editing history, role-based admin access, and support tickets.',
      requiredEnv: null,
    },
    {
      id: 'stripe',
      name: 'Stripe Live Billing',
      category: 'Payments',
      status: process.env.STRIPE_SECRET_KEY ? 'configured' : 'requires_credentials',
      description: 'Checkout sessions, recurring subscription webhooks, and automated invoicing. Manual upgrade requests work while pending.',
      requiredEnv: 'STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET',
    },
    {
      id: 'gcs',
      name: 'Cloud Object Storage (GCS / S3)',
      category: 'Media Storage',
      status: process.env.GCS_BUCKET_NAME ? 'configured' : 'requires_credentials',
      description: 'Multi-region signed private video storage. Currently using isolated server disk storage per user.',
      requiredEnv: 'GCS_BUCKET_NAME',
    },
    {
      id: 'speech_to_text',
      name: 'Speech-to-Text Auto Captions',
      category: 'Specialized AI',
      status: process.env.DEEPGRAM_API_KEY ? 'configured' : 'requires_credentials',
      description: 'Word-level transcript & SRT caption generation via Deepgram or Gemini 3.5 Transcribe.',
      requiredEnv: 'DEEPGRAM_API_KEY (or paid Gemini transcription tier)',
    },
    {
      id: 'image_gen',
      name: 'Runtime Studio Image Generation',
      category: 'Specialized AI',
      status: 'requires_credentials',
      description: 'In-app B-roll and thumbnail generation using gemini-3.1-flash-lite-image (requires paid Gemini API key).',
      requiredEnv: 'Paid GEMINI_API_KEY tier',
    },
    {
      id: 'subject_tracking',
      name: 'AI Subject Tracking & Face Preservation',
      category: 'Specialized AI',
      status: 'requires_credentials',
      description: 'Automated person segmentation, reframing, and generative scene replacement (external GPU/Omni Flash pipeline).',
      requiredEnv: 'Paid GEMINI_API_KEY / GPU Worker Endpoint',
    },
  ];
}

// Public health endpoint
app.get('/api/health', async (_req: Request, res: Response) => {
  const ff = await checkFfmpegAvailable();
  res.json({
    ok: true,
    ffmpegAvailable: ff.available,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
  });
});

// Account quota, chat limits & service integration matrix
app.get('/api/account/quota', requireAuth, async (req: Request, res: Response) => {
  const user = req.user!;
  const account = ensureAccount(user.uid, user.email);
  const quota = getExportQuota(user.uid, user.email);
  const today = getTodayKey();
  const chatUsed = account.chatMessagesByDate[today] ?? 0;
  const chatLimit = account.plan === 'free' ? getState().limits.freeChatDailyLimit : 1000;
  const ff = await checkFfmpegAvailable();

  res.json({
    uid: user.uid,
    isAdmin: user.isAdmin,
    quota,
    chatQuota: { used: chatUsed, limit: chatLimit, remaining: Math.max(0, chatLimit - chatUsed) },
    storageBytesUsed: getUserStorageBytes(user.uid),
    limits: getState().limits,
    integrations: buildIntegrationsStatus(ff.available),
  });
});

// Upload a real video file via single request (for small clips / camera captures <= ~25 MB)
app.post('/api/media/upload', requireAuth, (req: Request, res: Response) => {
  upload.single('file')(req, res, async (uploadErr: unknown) => {
    if (uploadErr) {
      const msg = uploadErr instanceof Error ? uploadErr.message : 'File upload failed';
      res.status(400).json({ error: msg });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'No video file received.' });
      return;
    }
    const user = req.user!;
    const kind = req.body?.kind === 'reference' ? 'reference' : 'source';
    const filePath = req.file.path;

    try {
      const record = await finalizeUploadedVideo({
        uid: user.uid,
        rawFilePath: filePath,
        rawFileName: req.file.filename,
        originalName: req.file.originalname,
        fallbackMime: req.file.mimetype || 'video/mp4',
        kind,
      });
      res.status(201).json({ media: record });
    } catch (err) {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {
        // ignore cleanup error
      }
      const msg = err instanceof Error ? err.message : 'Failed to inspect uploaded video';
      res.status(400).json({ error: `Video inspection failed: ${msg}` });
    }
  });
});

// Chunked video upload (bypasses Cloud Run 32 MB single-request limit for any video size)
const chunkInitSchema = z.object({
  fileName: z.string().max(1024).optional(),
  mimeType: z.string().max(512).optional(),
  totalBytes: z.coerce.number().finite().positive(),
  kind: z.enum(['source', 'reference']).optional(),
});

app.post('/api/media/upload/init', requireAuth, (req: Request, res: Response) => {
  const user = req.user!;
  const parsed = chunkInitSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Selected video appears empty or invalid. Please choose a valid video file.' });
    return;
  }
  const rawName = (parsed.data.fileName || 'video.mp4').trim() || 'video.mp4';
  const fileName = rawName.slice(0, 255);
  const mimeType = (parsed.data.mimeType || 'video/mp4').slice(0, 180);
  const totalBytes = Math.floor(parsed.data.totalBytes);
  const kind = parsed.data.kind ?? 'source';

  if (!isAllowedVideoFile(fileName, mimeType)) {
    res.status(400).json({
      error: 'Unsupported file format. Please select a video file (MP4, MOV, WebM, MKV, AVI, 3GP, etc.).',
    });
    return;
  }

  // Only enforce actual free disk space on the host (no artificial 1.5 GB limit)
  try {
    const statFs = (fs as unknown as { statfsSync?: (p: string) => { bavail: number; bsize: number } }).statfsSync;
    if (typeof statFs === 'function') {
      const info = statFs(resolveUserMediaDir(user.uid));
      const freeBytes = Number(info.bavail) * Number(info.bsize);
      if (Number.isFinite(freeBytes) && freeBytes > 0 && totalBytes > freeBytes - 256 * 1024 * 1024) {
        const freeGb = (freeBytes / (1024 * 1024 * 1024)).toFixed(1);
        res.status(507).json({
          error: `Not enough server disk space for this file (available: ${freeGb} GB). Please delete old projects or use a smaller file.`,
        });
        return;
      }
    }
  } catch {
    // Skip disk check if unsupported by filesystem
  }

  const ext = path.extname(fileName).toLowerCase();
  const safeExt = ALLOWED_EXTS.has(ext) ? ext : '.mp4';
  const uploadId = crypto.randomUUID();
  const tempFileName = `src_${uploadId}${safeExt}`;
  let tempFilePath: string;
  try {
    tempFilePath = resolveSafeMediaPath(user.uid, tempFileName);
    fs.writeFileSync(tempFilePath, Buffer.alloc(0));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Could not prepare upload storage.' });
    return;
  }

  uploadSessions.set(uploadId, {
    uploadId,
    ownerId: user.uid,
    originalName: path.basename(fileName).slice(0, 180),
    mimeType,
    kind,
    totalBytes,
    receivedBytes: 0,
    tempFileName,
    tempFilePath,
    nextChunkIndex: 0,
    createdAt: Date.now(),
  });

  res.status(201).json({ uploadId, chunkSizeBytes: 6 * 1024 * 1024 });
});

app.post(
  '/api/media/upload/chunk',
  requireAuth,
  express.raw({ type: 'application/octet-stream', limit: '16mb' }),
  async (req: Request, res: Response) => {
    const user = req.user!;
    const uploadId = String(req.headers['x-upload-id'] || '');
    const chunkIndex = Number(req.headers['x-chunk-index']);
    const sess = uploadSessions.get(uploadId);

    if (!sess) {
      res.status(404).json({ error: 'Upload session not found or expired. Please try uploading again.' });
      return;
    }
    if (sess.ownerId !== user.uid) {
      res.status(403).json({ error: 'Access denied to this upload session.' });
      return;
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
      res.status(400).json({ error: 'Invalid chunk index.' });
      return;
    }
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      res.status(400).json({ error: 'Empty video chunk received.' });
      return;
    }
    // Allow idempotent retry of the immediately previous chunk
    if (chunkIndex < sess.nextChunkIndex) {
      res.json({ ok: true, receivedBytes: sess.receivedBytes, duplicate: true });
      return;
    }
    if (chunkIndex !== sess.nextChunkIndex) {
      res.status(409).json({ error: `Unexpected chunk order (expected ${sess.nextChunkIndex}, got ${chunkIndex}).` });
      return;
    }
    try {
      await fs.promises.appendFile(sess.tempFilePath, body);
      sess.receivedBytes += body.length;
      sess.nextChunkIndex += 1;
      res.json({ ok: true, receivedBytes: sess.receivedBytes });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to write video chunk.' });
    }
  }
);

app.post('/api/media/upload/complete', requireAuth, async (req: Request, res: Response) => {
  const user = req.user!;
  const uploadId = String(req.body?.uploadId || '');
  const sess = uploadSessions.get(uploadId);
  if (!sess) {
    res.status(404).json({ error: 'Upload session not found or expired.' });
    return;
  }
  if (sess.ownerId !== user.uid) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  uploadSessions.delete(uploadId);

  try {
    if (!fs.existsSync(sess.tempFilePath) || fs.statSync(sess.tempFilePath).size === 0) {
      throw new Error('Uploaded file is empty.');
    }
    const record = await finalizeUploadedVideo({
      uid: user.uid,
      rawFilePath: sess.tempFilePath,
      rawFileName: sess.tempFileName,
      originalName: sess.originalName,
      fallbackMime: sess.mimeType,
      kind: sess.kind,
    });
    res.status(201).json({ media: record });
  } catch (err) {
    try {
      if (fs.existsSync(sess.tempFilePath)) fs.unlinkSync(sess.tempFilePath);
    } catch {
      // ignore cleanup error
    }
    const msg = err instanceof Error ? err.message : 'Failed to process uploaded video';
    res.status(400).json({ error: `Video processing failed: ${msg}` });
  }
});

app.post('/api/media/upload/abort', requireAuth, (req: Request, res: Response) => {
  const user = req.user!;
  const uploadId = String(req.body?.uploadId || '');
  const sess = uploadSessions.get(uploadId);
  if (sess && sess.ownerId === user.uid) {
    uploadSessions.delete(uploadId);
    try {
      if (fs.existsSync(sess.tempFilePath)) fs.unlinkSync(sess.tempFilePath);
    } catch {
      // ignore
    }
  }
  res.json({ ok: true });
});

// Generate a real 6-second 720p H.264 MP4 starter clip using FFmpeg + bundled studio cinema still
app.post('/api/media/sample', requireAuth, async (req: Request, res: Response) => {
  const user = req.user!;
  const variant = req.body?.variant === 'portrait' ? 'portrait' : 'cinema';
  try {
    const fileName = `sample_${crypto.randomUUID()}.mp4`;
    const outPath = resolveSafeMediaPath(user.uid, fileName);
    const imgFile =
      variant === 'portrait'
        ? path.resolve(process.cwd(), 'src/assets/images/sample_portrait_thumb_1798261390499.jpg')
        : path.resolve(process.cwd(), 'src/assets/images/sample_cinema_thumb_1798261389830.jpg');

    await createStarterSampleVideo(imgFile, outPath);
    const probe = await probeMedia(outPath);
    const waveformPeaks = await extractWaveformPeaks(outPath, 72);

    const fileId = crypto.randomUUID();
    const record: MediaRecord = {
      fileId,
      ownerId: user.uid,
      originalName: variant === 'portrait' ? 'studio_portrait_sample.mp4' : 'coastal_highway_sample.mp4',
      storedFileName: fileName,
      mimeType: 'video/mp4',
      kind: 'source',
      sizeBytes: probe.sizeBytes,
      durationSec: probe.durationSec,
      width: probe.width,
      height: probe.height,
      fps: probe.fps,
      hasAudio: probe.hasAudio,
      bitrateKbps: probe.bitrateKbps,
      waveformPeaks,
      createdAt: new Date().toISOString(),
    };

    const state = getState();
    state.media[fileId] = record;
    persistState();

    res.status(201).json({ media: record });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sample generation failed';
    res.status(500).json({ error: msg });
  }
});

// Upload a photo (from gallery or camera capture) and convert into an editable Ken Burns MP4 clip
app.post('/api/media/upload-photo', requireAuth, (req: Request, res: Response) => {
  uploadPhoto.single('file')(req, res, async (uploadErr: unknown) => {
    if (uploadErr) {
      res.status(400).json({ error: uploadErr instanceof Error ? uploadErr.message : 'Photo upload failed' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'No photo received.' });
      return;
    }
    const user = req.user!;
    const photoPath = req.file.path;
    const durationSec = Math.max(3, Math.min(30, Number(req.body?.durationSec) || 6));
    const aspectRatio =
      req.body?.aspectRatio === '9:16' || req.body?.aspectRatio === '1:1' ? req.body.aspectRatio : '16:9';

    try {
      const mp4Name = `photoclip_${crypto.randomUUID()}.mp4`;
      const mp4Path = resolveSafeMediaPath(user.uid, mp4Name);
      await createVideoFromPhoto(photoPath, mp4Path, durationSec, aspectRatio);
      const probe = await probeMedia(mp4Path);

      const fileId = crypto.randomUUID();
      const baseName = path.basename(req.file.originalname, path.extname(req.file.originalname)).slice(0, 80);
      const record: MediaRecord = {
        fileId,
        ownerId: user.uid,
        originalName: `${baseName || 'photo_clip'}.mp4`,
        storedFileName: mp4Name,
        mimeType: 'video/mp4',
        kind: 'source',
        sizeBytes: probe.sizeBytes,
        durationSec: probe.durationSec,
        width: probe.width,
        height: probe.height,
        fps: probe.fps,
        hasAudio: probe.hasAudio,
        bitrateKbps: probe.bitrateKbps,
        waveformPeaks: Array.from({ length: 72 }, () => 0.08),
        createdAt: new Date().toISOString(),
      };
      getState().media[fileId] = record;
      persistState();
      // Remove temp source image after converting
      try {
        if (fs.existsSync(photoPath)) fs.unlinkSync(photoPath);
      } catch {
        // ignore
      }
      res.status(201).json({ media: record });
    } catch (err) {
      try {
        if (fs.existsSync(photoPath)) fs.unlinkSync(photoPath);
      } catch {
        // ignore
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Photo to video conversion failed' });
    }
  });
});

// Match Source Video editing style to an uploaded Reference Video using FFmpeg signalstats + Gemini Vision
const matchRefSchema = z.object({
  sourceFileId: z.string().max(128).optional(),
  referenceFileId: z.string().min(1).max(128),
  userNote: z.string().max(600).optional(),
});

app.post('/api/media/match-reference', requireAuth, async (req: Request, res: Response) => {
  const user = req.user!;
  const parsed = matchRefSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid reference matching request.' });
    return;
  }

  const state = getState();
  const refRec = state.media[parsed.data.referenceFileId];
  if (!refRec || (refRec.ownerId !== user.uid && !user.isAdmin)) {
    res.status(404).json({ error: 'Reference video not found or access denied.' });
    return;
  }
  const refPath = resolveSafeMediaPath(refRec.ownerId, refRec.storedFileName);
  if (!fs.existsSync(refPath)) {
    res.status(404).json({ error: 'Reference video file missing.' });
    return;
  }

  const srcRec = parsed.data.sourceFileId ? state.media[parsed.data.sourceFileId] : undefined;
  const tempFiles: string[] = [];

  try {
    const outDir = resolveUserMediaDir(user.uid);
    const refFrames = await extractMultipleFrames(
      refPath,
      refRec.durationSec,
      [Math.max(0.2, refRec.durationSec * 0.25), Math.max(0.4, refRec.durationSec * 0.65)],
      outDir,
      `ref_${crypto.randomUUID().slice(0, 8)}`,
      640
    );
    tempFiles.push(...refFrames);

    let sourceFramePath: string | undefined;
    if (srcRec && (srcRec.ownerId === user.uid || user.isAdmin)) {
      const srcPath = resolveSafeMediaPath(srcRec.ownerId, srcRec.storedFileName);
      if (fs.existsSync(srcPath)) {
        const sf = resolveSafeMediaPath(user.uid, `srcf_${crypto.randomUUID().slice(0, 8)}.jpg`);
        await extractFrameJpeg(srcPath, Math.max(0.2, srcRec.durationSec * 0.4), sf);
        if (fs.existsSync(sf)) {
          sourceFramePath = sf;
          tempFiles.push(sf);
        }
      }
    }

    const refColorStats = await analyzeColorStats(refPath, refRec.durationSec);
    const result = await matchReferenceVideoStyle({
      referenceFramePaths: refFrames,
      sourceFramePath,
      refMeta: {
        width: refRec.width,
        height: refRec.height,
        durationSec: refRec.durationSec,
        fps: refRec.fps,
      },
      sourceMeta: srcRec
        ? { width: srcRec.width, height: srcRec.height, durationSec: srcRec.durationSec, fps: srcRec.fps }
        : { width: refRec.width, height: refRec.height, durationSec: refRec.durationSec, fps: refRec.fps },
      refColorStats,
      userNote: parsed.data.userNote,
    });

    res.json({
      ...result,
      referenceColorStats: refColorStats,
      referenceMeta: {
        width: refRec.width,
        height: refRec.height,
        durationSec: refRec.durationSec,
        fps: refRec.fps,
      },
    });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Reference style matching failed' });
  } finally {
    for (const f of tempFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // ignore cleanup error
      }
    }
  }
});

// Extract 3 HD candidate frames for the Studio Thumbnail Generator
app.post('/api/media/thumbnail-frames', requireAuth, async (req: Request, res: Response) => {
  const user = req.user!;
  const fileId = String(req.body?.fileId || '');
  const rec = getState().media[fileId];
  if (!rec || (rec.ownerId !== user.uid && !user.isAdmin)) {
    res.status(404).json({ error: 'Video file not found.' });
    return;
  }
  const videoPath = resolveSafeMediaPath(rec.ownerId, rec.storedFileName);
  if (!fs.existsSync(videoPath)) {
    res.status(404).json({ error: 'Video file missing on server.' });
    return;
  }

  const requestedTs: number[] = Array.isArray(req.body?.timestamps) && req.body.timestamps.length > 0
    ? req.body.timestamps.slice(0, 4).map((n: unknown) => Math.max(0, Number(n) || 0))
    : [rec.durationSec * 0.18, rec.durationSec * 0.5, rec.durationSec * 0.8];

  const outDir = resolveUserMediaDir(user.uid);
  const extracted = await extractMultipleFrames(
    videoPath,
    rec.durationSec,
    requestedTs,
    outDir,
    `thumb_${crypto.randomUUID().slice(0, 8)}`,
    1280
  );

  try {
    const frames = extracted.map((fp, i) => ({
      timestampSec: Math.round((requestedTs[i] ?? 0) * 10) / 10,
      dataUrl: `data:image/jpeg;base64,${fs.readFileSync(fp).toString('base64')}`,
    }));
    res.json({ frames });
  } finally {
    for (const fp of extracted) {
      try {
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
      } catch {
        // ignore
      }
    }
  }
});

// AI-suggested high-CTR thumbnail titles based on an actual video frame
app.post('/api/media/thumbnail-copy', requireAuth, async (req: Request, res: Response) => {
  const user = req.user!;
  const fileId = String(req.body?.fileId || '');
  const title = String(req.body?.title || 'Untitled Video').slice(0, 120);
  const style = String(req.body?.style || 'Cinematic YouTube').slice(0, 60);
  const timestampSec = Math.max(0, Number(req.body?.timestampSec) || 0.5);

  let tempFrame: string | undefined;
  try {
    if (fileId) {
      const rec = getState().media[fileId];
      if (rec && (rec.ownerId === user.uid || user.isAdmin)) {
        const videoPath = resolveSafeMediaPath(rec.ownerId, rec.storedFileName);
        if (fs.existsSync(videoPath)) {
          tempFrame = resolveSafeMediaPath(user.uid, `tcopy_${crypto.randomUUID().slice(0, 8)}.jpg`);
          await extractFrameJpeg(videoPath, timestampSec, tempFrame);
        }
      }
    }
    const copy = await generateThumbnailCopy({ frameJpegPath: tempFrame, title, style });
    res.json(copy);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Thumbnail copy generation failed' });
  } finally {
    if (tempFrame && fs.existsSync(tempFrame)) {
      try {
        fs.unlinkSync(tempFrame);
      } catch {
        // ignore
      }
    }
  }
});

// Stream or download private media (with Range support for smooth scrubbing)
app.get('/api/media/:fileId', requireAuth, (req: Request, res: Response) => {
  const user = req.user!;
  const fileId = String(req.params.fileId);
  const record = getState().media[fileId];
  if (!record) {
    res.status(404).json({ error: 'Media file not found.' });
    return;
  }
  if (record.ownerId !== user.uid && !user.isAdmin) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  let filePath: string;
  try {
    filePath = resolveSafeMediaPath(record.ownerId, record.storedFileName);
  } catch {
    res.status(400).json({ error: 'Invalid storage path.' });
    return;
  }
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Media file missing from storage.' });
    return;
  }

  const stat = fs.statSync(filePath);
  const total = stat.size;
  const isDownload = req.query.download === '1';

  res.setHeader('Content-Type', record.mimeType || 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=300');
  if (isDownload) {
    const safeDownloadName = record.originalName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'editra_export.mp4';
    res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
  }

  const range = req.headers.range;
  if (range && !isDownload) {
    const match = range.match(/bytes=(\d+)-(\d*)/);
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
      if (start >= total || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }
  }

  res.setHeader('Content-Length', String(total));
  fs.createReadStream(filePath).pipe(res);
});

// Get media metadata (waveform, resolution, duration)
app.get('/api/media/:fileId/meta', requireAuth, (req: Request, res: Response) => {
  const user = req.user!;
  const record = getState().media[String(req.params.fileId)];
  if (!record) {
    res.status(404).json({ error: 'Media record not found.' });
    return;
  }
  if (record.ownerId !== user.uid && !user.isAdmin) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  res.json({ media: record });
});

// Delete media file permanently
app.delete('/api/media/:fileId', requireAuth, (req: Request, res: Response) => {
  const user = req.user!;
  const fileId = String(req.params.fileId);
  const state = getState();
  const record = state.media[fileId];
  if (!record) {
    res.status(404).json({ error: 'Media not found.' });
    return;
  }
  if (record.ownerId !== user.uid && !user.isAdmin) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  try {
    const filePath = resolveSafeMediaPath(record.ownerId, record.storedFileName);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore missing file
  }
  delete state.media[fileId];
  persistState();
  res.json({ ok: true });
});

// Zod schema for real FFmpeg export jobs
const exportJobSchema = z.object({
  projectId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  projectTitle: z.string().min(1).max(120),
  sourceFileId: z.string().min(1).max(128),
  aspectRatio: z.enum(['16:9', '9:16', '1:1']),
  quality: z.enum(['720p', '1080p', '4k']),
  trimStart: z.number().min(0).max(86400),
  trimEnd: z.number().min(0).max(86400),
  brightness: z.number().min(-1).max(1),
  contrast: z.number().min(0.2).max(2.5),
  saturation: z.number().min(0).max(3),
  warmth: z.number().min(-1).max(1),
  sharpness: z.number().min(0).max(2),
  vignette: z.number().min(0).max(1),
  speed: z.number().min(0.5).max(2.0),
  volume: z.number().min(0).max(2.0),
  muted: z.boolean(),
  denoiseAudio: z.boolean(),
  fadeInSec: z.number().min(0).max(10),
  fadeOutSec: z.number().min(0).max(10),
});

app.post('/api/jobs/export', requireAuth, (req: Request, res: Response) => {
  const user = req.user!;
  const parsed = exportJobSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid export parameters.', details: parsed.error.flatten() });
    return;
  }

  // Server-side anti-abuse enforcement for the 5 free completed exports
  const quota = getExportQuota(user.uid, user.email);
  if (!quota.canExport) {
    res.status(402).json({
      code: 'QUOTA_EXCEEDED',
      error: 'You have used all 5 free completed video exports. Please review subscription plans to continue exporting.',
      quota,
    });
    return;
  }

  const input = parsed.data;
  const state = getState();
  const sourceRecord = state.media[input.sourceFileId];
  if (!sourceRecord || (sourceRecord.ownerId !== user.uid && !user.isAdmin)) {
    res.status(404).json({ error: 'Source video file not found or access denied.' });
    return;
  }

  let inputPath: string;
  try {
    inputPath = resolveSafeMediaPath(sourceRecord.ownerId, sourceRecord.storedFileName);
  } catch {
    res.status(400).json({ error: 'Invalid source storage path.' });
    return;
  }
  if (!fs.existsSync(inputPath)) {
    res.status(404).json({ error: 'Source video file is missing from server storage. Please re-upload or load a starter clip.' });
    return;
  }

  const jobId = `job_${crypto.randomUUID()}`;
  const outFileName = `export_${crypto.randomUUID()}.mp4`;
  const outPath = resolveSafeMediaPath(user.uid, outFileName);
  const now = new Date().toISOString();

  const job: RenderJobRecord = {
    jobId,
    ownerId: user.uid,
    ownerEmailHash: hashEmail(user.email || user.uid),
    projectId: input.projectId,
    projectTitle: input.projectTitle,
    sourceFileId: input.sourceFileId,
    status: 'queued',
    progressPct: 4,
    stage: 'Queued for FFmpeg processing',
    aspectRatio: input.aspectRatio,
    quality: input.quality,
    createdAt: now,
    updatedAt: now,
  };

  state.jobs[jobId] = job;
  persistState();

  // Execute real FFmpeg render asynchronously in background queue
  setImmediate(async () => {
    try {
      job.status = 'processing';
      job.progressPct = 8;
      job.stage = 'Starting video encoder';
      job.updatedAt = new Date().toISOString();
      persistState();

      const probed = await renderVideoJob(
        {
          inputPath,
          outputPath: outPath,
          aspectRatio: input.aspectRatio,
          quality: input.quality,
          trimStart: input.trimStart,
          trimEnd: input.trimEnd,
          sourceDurationSec: sourceRecord.durationSec,
          brightness: input.brightness,
          contrast: input.contrast,
          saturation: input.saturation,
          warmth: input.warmth,
          sharpness: input.sharpness,
          vignette: input.vignette,
          speed: input.speed,
          volume: input.volume,
          muted: input.muted,
          denoiseAudio: input.denoiseAudio,
          fadeInSec: input.fadeInSec,
          fadeOutSec: input.fadeOutSec,
          hasAudio: sourceRecord.hasAudio,
        },
        (pct, stage) => {
          job.progressPct = pct;
          job.stage = stage;
          job.updatedAt = new Date().toISOString();
        }
      );

      // Register real verified output file
      const outFileId = crypto.randomUUID();
      const safeSlug = input.projectTitle.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'editra_video';
      const outRecord: MediaRecord = {
        fileId: outFileId,
        ownerId: user.uid,
        originalName: `${safeSlug}_${input.aspectRatio.replace(':', 'x')}_${input.quality}.mp4`,
        storedFileName: outFileName,
        mimeType: 'video/mp4',
        kind: 'export',
        sizeBytes: probed.sizeBytes,
        durationSec: probed.durationSec,
        width: probed.width,
        height: probed.height,
        fps: probed.fps,
        hasAudio: probed.hasAudio,
        bitrateKbps: probed.bitrateKbps,
        waveformPeaks: [],
        createdAt: new Date().toISOString(),
      };
      state.media[outFileId] = outRecord;

      job.status = 'completed';
      job.progressPct = 100;
      job.stage = 'Completed and verified';
      job.outputFileId = outFileId;
      job.outputBytes = probed.sizeBytes;
      job.outputDurationSec = probed.durationSec;
      job.updatedAt = new Date().toISOString();

      // ONLY count export after actual MP4 file is generated and verified by ffprobe
      recordCompletedExport(user.uid, user.email);
      persistState();
    } catch (err) {
      try {
        if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
      } catch {
        // ignore
      }
      job.status = 'failed';
      job.stage = 'Render failed';
      job.errorMessage = err instanceof Error ? err.message.slice(0, 400) : 'Unknown render error';
      job.updatedAt = new Date().toISOString();
      persistState();
    }
  });

  res.status(202).json({ job, quota });
});

app.get('/api/jobs/:jobId', requireAuth, (req: Request, res: Response) => {
  const user = req.user!;
  const job = getState().jobs[String(req.params.jobId)];
  if (!job) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  if (job.ownerId !== user.uid && !user.isAdmin) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  res.json({ job, quota: getExportQuota(user.uid, user.email) });
});

app.get('/api/jobs', requireAuth, (req: Request, res: Response) => {
  const user = req.user!;
  const jobs = Object.values(getState().jobs)
    .filter((j) => j.ownerId === user.uid)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 40);
  res.json({ jobs });
});

// Gemini AI Editing Chatbot (works even after 5 exports, within free daily chat limit)
const chatSchema = z.object({
  message: z.string().min(1).max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().max(2000),
      })
    )
    .max(12)
    .optional(),
  projectContext: z.object({
    title: z.string().max(120),
    durationSec: z.number().min(0).max(86400),
    width: z.number().min(0).max(8192),
    height: z.number().min(0).max(8192),
    aspectRatio: z.enum(['16:9', '9:16', '1:1']),
    quality: z.enum(['720p', '1080p', '4k']),
    trimStart: z.number().min(0).max(86400),
    trimEnd: z.number().min(0).max(86400),
    brightness: z.number().min(-1).max(1),
    contrast: z.number().min(0.2).max(2.5),
    saturation: z.number().min(0).max(3),
    warmth: z.number().min(-1).max(1),
    sharpness: z.number().min(0).max(2),
    vignette: z.number().min(0).max(1),
    speed: z.number().min(0.5).max(2.0),
    volume: z.number().min(0).max(2.0),
    muted: z.boolean(),
    denoiseAudio: z.boolean(),
    hasVideo: z.boolean(),
  }),
  sourceFileId: z.string().max(128).optional(),
  analyzeCurrentFrame: z.boolean().optional(),
  playheadSec: z.number().min(0).max(86400).optional(),
});

app.post('/api/chat', requireAuth, async (req: Request, res: Response) => {
  const user = req.user!;
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat message payload.' });
    return;
  }

  const chatLimitResult = checkAndIncrementChatQuota(user.uid, user.email);
  if (!chatLimitResult.allowed) {
    res.status(429).json({
      error: `Daily chatbot limit reached (${chatLimitResult.limit} messages/day on Free plan). It resets at midnight UTC.`,
      chatQuota: {
        used: chatLimitResult.used,
        limit: chatLimitResult.limit,
        remaining: 0,
      },
    });
    return;
  }

  const quota = getExportQuota(user.uid, user.email);
  let tempFramePath: string | undefined;

  try {
    if (parsed.data.analyzeCurrentFrame && parsed.data.sourceFileId) {
      const record = getState().media[parsed.data.sourceFileId];
      if (record && (record.ownerId === user.uid || user.isAdmin)) {
        const videoPath = resolveSafeMediaPath(record.ownerId, record.storedFileName);
        if (fs.existsSync(videoPath)) {
          tempFramePath = resolveSafeMediaPath(user.uid, `frame_${crypto.randomUUID()}.jpg`);
          await extractFrameJpeg(videoPath, parsed.data.playheadSec ?? 0.5, tempFramePath);
        }
      }
    }

    const result = await runEditraChat({
      message: parsed.data.message,
      history: parsed.data.history ?? [],
      projectContext: {
        ...parsed.data.projectContext,
        freeExportsRemaining: quota.remaining,
      },
      frameJpegPath: tempFramePath,
    });

    res.json({
      reply: result.reply,
      suggestedEdit: result.suggestedEdit,
      analyzedFrame: Boolean(tempFramePath),
      chatQuota: {
        used: chatLimitResult.used,
        limit: chatLimitResult.limit,
        remaining: Math.max(0, chatLimitResult.limit - chatLimitResult.used),
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Chatbot request failed';
    res.status(502).json({ error: msg });
  } finally {
    if (tempFramePath && fs.existsSync(tempFramePath)) {
      try {
        fs.unlinkSync(tempFramePath);
      } catch {
        // ignore cleanup error
      }
    }
  }
});

// Admin RBAC overview
app.get('/api/admin/overview', requireAuth, requireAdmin, async (_req: Request, res: Response) => {
  const state = getState();
  const accounts = Object.values(state.accounts);
  const jobs = Object.values(state.jobs).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const ff = await checkFfmpegAvailable();

  const totalUsers = accounts.length;
  const activeSubscribers = accounts.filter((a) => a.plan !== 'free').length;
  const revenueUsd = accounts.reduce((sum, a) => {
    if (a.plan === 'creator') return sum + state.limits.creatorPriceUsd;
    if (a.plan === 'pro') return sum + state.limits.proPriceUsd;
    if (a.plan === 'enterprise') return sum + state.limits.enterprisePriceUsd;
    return sum;
  }, 0);
  const totalTrialExportsConsumed = accounts.reduce((sum, a) => sum + a.completedExports, 0);
  const completedJobs = jobs.filter((j) => j.status === 'completed').length;
  const failedJobs = jobs.filter((j) => j.status === 'failed').length;
  const processingJobs = jobs.filter((j) => j.status === 'queued' || j.status === 'processing').length;

  res.json({
    metrics: {
      totalUsers,
      activeSubscribers,
      monthlyRevenueUsd: revenueUsd,
      freeTrialExportsConsumed: totalTrialExportsConsumed,
      completedJobs,
      failedJobs,
      processingJobs,
      storageBytesTotal: getTotalServerStorageBytes(),
    },
    accounts: accounts.map((a) => ({
      uid: a.uid,
      emailMasked: a.emailMasked,
      plan: a.plan,
      completedExports: a.completedExports,
      lastSeenAt: a.lastSeenAt,
      createdAt: a.createdAt,
    })),
    jobs: jobs.slice(0, 50).map((j) => ({
      jobId: j.jobId,
      projectTitle: j.projectTitle,
      ownerId: j.ownerId.slice(0, 8),
      status: j.status,
      aspectRatio: j.aspectRatio,
      quality: j.quality,
      progressPct: j.progressPct,
      outputBytes: j.outputBytes ?? 0,
      errorMessage: j.errorMessage ?? '',
      createdAt: j.createdAt,
    })),
    limits: state.limits,
    integrations: buildIntegrationsStatus(ff.available),
  });
});

const adminLimitsSchema = z.object({
  freeExportsLimit: z.number().int().min(0).max(100),
  freeChatDailyLimit: z.number().int().min(1).max(5000),
  creatorPriceUsd: z.number().min(0).max(10000),
  proPriceUsd: z.number().min(0).max(10000),
  enterprisePriceUsd: z.number().min(0).max(50000),
  maxUploadMb: z.number().int().min(0).max(1048576),
});

app.patch('/api/admin/limits', requireAuth, requireAdmin, (req: Request, res: Response) => {
  const parsed = adminLimitsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid limits payload.' });
    return;
  }
  const state = getState();
  state.limits = { ...parsed.data, updatedAt: new Date().toISOString() };
  persistState();
  res.json({ limits: state.limits });
});

const adminPlanSchema = z.object({
  uid: z.string().min(1).max(128),
  plan: z.enum(['free', 'creator', 'pro', 'enterprise']),
});

app.post('/api/admin/account-plan', requireAuth, requireAdmin, (req: Request, res: Response) => {
  const parsed = adminPlanSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid plan update payload.' });
    return;
  }
  const state = getState();
  const acct = state.accounts[parsed.data.uid];
  if (!acct) {
    res.status(404).json({ error: 'Account not found on server.' });
    return;
  }
  acct.plan = parsed.data.plan;
  persistState();
  res.json({ ok: true, account: acct });
});

// Return clean JSON for API errors (multer, body-parser, payload too large)
app.use('/api', (err: Error & { status?: number; type?: string }, _req: Request, res: Response, _next: express.NextFunction) => {
  const status = err.type === 'entity.too.large' ? 413 : err.status || 400;
  res.status(status).json({ error: err.message || 'API request failed.' });
});

// Mount Vite dev middleware or serve static dist
async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EDITRA AI server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start EDITRA AI server:', err);
  process.exit(1);
});
