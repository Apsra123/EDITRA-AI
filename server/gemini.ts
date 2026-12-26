import { GoogleGenAI } from '@google/genai';
import fs from 'node:fs';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

export interface StudioEditSuggestion {
  label: string;
  aspectRatio?: '16:9' | '9:16' | '1:1';
  quality?: '720p' | '1080p' | '4k';
  trimStart?: number;
  trimEnd?: number;
  brightness?: number;
  contrast?: number;
  saturation?: number;
  warmth?: number;
  sharpness?: number;
  vignette?: number;
  speed?: number;
  volume?: number;
  muted?: boolean;
  denoiseAudio?: boolean;
  fadeInSec?: number;
  fadeOutSec?: number;
  presetName?: string;
}

export interface ProjectContextForAi {
  title: string;
  durationSec: number;
  width: number;
  height: number;
  aspectRatio: '16:9' | '9:16' | '1:1';
  quality: '720p' | '1080p' | '4k';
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
  freeExportsRemaining: number;
}

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  text: string;
}

export interface ChatResponsePayload {
  reply: string;
  suggestedEdit: StudioEditSuggestion | null;
}

const SYSTEM_INSTRUCTION = `You are EDITRA Assistant, the built-in AI video editing co-pilot inside EDITRA AI ("Your Video. Your Vision. AI Perfection.").
You understand natural language editing requests in English, Hindi, and Hinglish (e.g., "bhai isko cinematic bana do", "reels ke liye 9:16 kar do", "thoda warm glow aur sharp karo").

Honesty & Real Capabilities Rule (STRICT):
- Currently live in EDITRA AI right now: FFmpeg MP4 trimming, aspect ratio conversion (16:9, 9:16, 1:1), color grading (brightness, contrast, saturation, warmth/temperature, sharpness, vignette), playback speed (0.5x-2.0x), audio volume/mute/fade/highpass-lowpass cleanup, frame visual analysis via Gemini, and MP4 export (720p, 1080p, 4k).
- NOT yet connected (require external paid API keys): AI generative video replacement (Veo/Omni Flash), face-swap/body-reshaping, automated Whisper/Deepgram transcription, AI music generation, cloud GCS/S3 storage, and live Stripe billing.
- Always be transparent: if a user asks for an edit that is NOT live yet, politely explain what is live vs. what requires an external API key, and offer the closest real FFmpeg/grading improvement.
- Always prioritize natural skin tones and original face/body preservation (avoid extreme contrast/saturation spikes unless explicitly requested).

Output Format:
Return strictly valid JSON matching the provided schema:
- "reply": Friendly, concise, expert video editor response (2-4 sentences). Mirror the user's language (English or Hinglish/Hindi).
- "hasEdit": true ONLY when the user asks to modify the video's look, framing, pacing, audio, trim, or export format, and false for pure Q&A.
- "suggestedEdit": when hasEdit is true, populate only the fields that should change, keeping values strictly inside safe bounds:
  - brightness: -0.4 to 0.4
  - contrast: 0.6 to 1.6
  - saturation: 0 to 2.0
  - warmth: -0.8 to 0.8
  - sharpness: 0 to 1.4
  - vignette: 0 to 0.8
  - speed: 0.5 to 2.0
  - volume: 0 to 1.8
  - fadeInSec / fadeOutSec: 0 to 2.5
  - trimStart / trimEnd: within 0 to durationSec (trimEnd > trimStart + 0.5)
  - label: short plain-English description of the edit (e.g., "Apply Warm Cinema Reel Grade (9:16)")`;

export async function runEditraChat(params: {
  message: string;
  history: ChatTurnInput[];
  projectContext: ProjectContextForAi;
  frameJpegPath?: string;
}): Promise<ChatResponsePayload> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Gemini API key is not configured on the server. Please check Settings > Secrets.');
  }

  const contextSummary = [
    `Active project: "${params.projectContext.title}"`,
    `Has uploaded video: ${params.projectContext.hasVideo ? 'yes' : 'no'}`,
    `Duration: ${params.projectContext.durationSec}s | Source: ${params.projectContext.width}x${params.projectContext.height}`,
    `Current export target: ${params.projectContext.aspectRatio} @ ${params.projectContext.quality}`,
    `Trim: ${params.projectContext.trimStart}s to ${params.projectContext.trimEnd}s | Speed: ${params.projectContext.speed}x`,
    `Grade: brightness=${params.projectContext.brightness}, contrast=${params.projectContext.contrast}, saturation=${params.projectContext.saturation}, warmth=${params.projectContext.warmth}, sharpness=${params.projectContext.sharpness}, vignette=${params.projectContext.vignette}`,
    `Audio: volume=${params.projectContext.volume}, muted=${params.projectContext.muted}, denoise=${params.projectContext.denoiseAudio}`,
    `User free exports remaining: ${params.projectContext.freeExportsRemaining}`,
  ].join('\n');

  const recentTurns = params.history
    .slice(-8)
    .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.text.slice(0, 600)}`)
    .join('\n');

  const promptText = [
    'CURRENT EDITOR STATE:',
    contextSummary,
    recentTurns ? `\nRECENT CONVERSATION:\n${recentTurns}` : '',
    `\nUSER MESSAGE:\n${params.message}`,
  ].join('\n');

  const inputBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
  > = [];

  if (params.frameJpegPath && fs.existsSync(params.frameJpegPath)) {
    const imgBuf = fs.readFileSync(params.frameJpegPath);
    if (imgBuf.length > 0 && imgBuf.length < 3_500_000) {
      inputBlocks.push({
        type: 'image',
        mime_type: 'image/jpeg',
        data: imgBuf.toString('base64'),
      });
    }
  }
  inputBlocks.push({ type: 'text', text: promptText });

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction: SYSTEM_INSTRUCTION,
    input: inputBlocks,
    store: false,
    generation_config: {
      thinking_level: 'low',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          reply: { type: 'string' },
          hasEdit: { type: 'boolean' },
          suggestedEdit: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              aspectRatio: { type: 'string', enum: ['16:9', '9:16', '1:1'] },
              quality: { type: 'string', enum: ['720p', '1080p', '4k'] },
              trimStart: { type: 'number' },
              trimEnd: { type: 'number' },
              brightness: { type: 'number' },
              contrast: { type: 'number' },
              saturation: { type: 'number' },
              warmth: { type: 'number' },
              sharpness: { type: 'number' },
              vignette: { type: 'number' },
              speed: { type: 'number' },
              volume: { type: 'number' },
              muted: { type: 'boolean' },
              denoiseAudio: { type: 'boolean' },
              fadeInSec: { type: 'number' },
              fadeOutSec: { type: 'number' },
              presetName: { type: 'string' },
            },
            required: ['label'],
          },
        },
        required: ['reply', 'hasEdit'],
      },
    },
  });

  const rawText = interaction.output_text?.trim() || '';
  if (!rawText) {
    throw new Error('Gemini returned an empty response.');
  }

  let parsed: { reply?: string; hasEdit?: boolean; suggestedEdit?: StudioEditSuggestion | null };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { reply: rawText, suggestedEdit: null };
  }

  const reply = typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim() : 'I analyzed your request.';
  let suggestedEdit: StudioEditSuggestion | null = null;

  if (parsed.hasEdit && parsed.suggestedEdit && typeof parsed.suggestedEdit.label === 'string') {
    const e = parsed.suggestedEdit;
    const clampOpt = (val: unknown, min: number, max: number): number | undefined => {
      if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
      return Math.round(Math.max(min, Math.min(max, val)) * 100) / 100;
    };
    const maxDur = Math.max(0.5, params.projectContext.durationSec || 6);
    const tStart = clampOpt(e.trimStart, 0, Math.max(0, maxDur - 0.5));
    const tEnd = clampOpt(e.trimEnd, 0.5, maxDur);

    suggestedEdit = {
      label: e.label.slice(0, 120),
      aspectRatio: e.aspectRatio && ['16:9', '9:16', '1:1'].includes(e.aspectRatio) ? e.aspectRatio : undefined,
      quality: e.quality && ['720p', '1080p', '4k'].includes(e.quality) ? e.quality : undefined,
      trimStart: tStart,
      trimEnd: tEnd !== undefined && tStart !== undefined && tEnd <= tStart + 0.3 ? undefined : tEnd,
      brightness: clampOpt(e.brightness, -0.5, 0.5),
      contrast: clampOpt(e.contrast, 0.5, 1.8),
      saturation: clampOpt(e.saturation, 0, 2.2),
      warmth: clampOpt(e.warmth, -0.8, 0.8),
      sharpness: clampOpt(e.sharpness, 0, 1.6),
      vignette: clampOpt(e.vignette, 0, 0.85),
      speed: clampOpt(e.speed, 0.5, 2.0),
      volume: clampOpt(e.volume, 0, 2.0),
      muted: typeof e.muted === 'boolean' ? e.muted : undefined,
      denoiseAudio: typeof e.denoiseAudio === 'boolean' ? e.denoiseAudio : undefined,
      fadeInSec: clampOpt(e.fadeInSec, 0, 3),
      fadeOutSec: clampOpt(e.fadeOutSec, 0, 3),
      presetName: typeof e.presetName === 'string' ? e.presetName.slice(0, 64) : undefined,
    };
  }

  return { reply, suggestedEdit };
}

export async function matchReferenceVideoStyle(params: {
  referenceFramePaths: string[];
  sourceFramePath?: string;
  refMeta: { width: number; height: number; durationSec: number; fps: number };
  sourceMeta: { width: number; height: number; durationSec: number; fps: number };
  refColorStats: { avgLuma: number; minLuma: number; maxLuma: number; avgSaturation: number; warmthDelta: number };
  userNote?: string;
}): Promise<{
  reply: string;
  styleBreakdown: string[];
  suggestedEdit: StudioEditSuggestion;
}> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Gemini API key is not configured on the server.');
  }

  const inputBlocks: Array<{ type: 'text'; text: string } | { type: 'image'; mime_type: string; data: string }> = [];

  for (const fp of params.referenceFramePaths.slice(0, 2)) {
    if (fs.existsSync(fp)) {
      const buf = fs.readFileSync(fp);
      if (buf.length > 0 && buf.length < 3_500_000) {
        inputBlocks.push({ type: 'image', mime_type: 'image/jpeg', data: buf.toString('base64') });
      }
    }
  }
  if (params.sourceFramePath && fs.existsSync(params.sourceFramePath)) {
    const buf = fs.readFileSync(params.sourceFramePath);
    if (buf.length > 0 && buf.length < 3_500_000) {
      inputBlocks.push({ type: 'image', mime_type: 'image/jpeg', data: buf.toString('base64') });
    }
  }

  const refAspect: '16:9' | '9:16' | '1:1' =
    params.refMeta.height > params.refMeta.width * 1.15
      ? '9:16'
      : Math.abs(params.refMeta.width - params.refMeta.height) < params.refMeta.width * 0.15
        ? '1:1'
        : '16:9';

  inputBlocks.push({
    type: 'text',
    text: [
      'You are an expert senior colorist and editor matching a SOURCE video to a REFERENCE video.',
      'The first 1-2 images are keyframes from the REFERENCE VIDEO. The final image (if present) is from the SOURCE VIDEO.',
      `Reference specs: ${params.refMeta.width}x${params.refMeta.height} (${refAspect}), ${params.refMeta.fps}fps, ${params.refMeta.durationSec}s`,
      `Reference FFmpeg signalstats: avgLuma=${params.refColorStats.avgLuma}/255, minLuma=${params.refColorStats.minLuma}, maxLuma=${params.refColorStats.maxLuma}, avgSaturation=${params.refColorStats.avgSaturation}, warmthDelta=${params.refColorStats.warmthDelta}`,
      `Source specs: ${params.sourceMeta.width}x${params.sourceMeta.height}, ${params.sourceMeta.fps}fps, ${params.sourceMeta.durationSec}s`,
      params.userNote ? `User instruction: ${params.userNote}` : '',
      'Analyze the reference look carefully (exposure, contrast, saturation, warmth/color balance, vignette, crispness, pacing, aspect ratio) while keeping natural face/skin tones preserved.',
      'Respond in concise friendly Hinglish/English JSON matching the schema.',
    ].join('\n'),
  });

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: inputBlocks,
    store: false,
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          reply: { type: 'string' },
          styleBreakdown: {
            type: 'array',
            items: { type: 'string' },
          },
          suggestedEdit: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              aspectRatio: { type: 'string', enum: ['16:9', '9:16', '1:1'] },
              brightness: { type: 'number' },
              contrast: { type: 'number' },
              saturation: { type: 'number' },
              warmth: { type: 'number' },
              sharpness: { type: 'number' },
              vignette: { type: 'number' },
              speed: { type: 'number' },
              presetName: { type: 'string' },
            },
            required: ['label', 'aspectRatio', 'brightness', 'contrast', 'saturation', 'warmth', 'sharpness', 'vignette'],
          },
        },
        required: ['reply', 'styleBreakdown', 'suggestedEdit'],
      },
    },
  });

  const raw = interaction.output_text?.trim() || '{}';
  const parsed = JSON.parse(raw) as {
    reply?: string;
    styleBreakdown?: string[];
    suggestedEdit?: StudioEditSuggestion;
  };
  const clamp = (v: unknown, min: number, max: number, fb: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(min, Math.min(max, v)) * 100) / 100 : fb;

  const se = parsed.suggestedEdit;
  const suggestedEdit: StudioEditSuggestion = {
    label: (se?.label || `Matched Reference Look (${refAspect})`).slice(0, 120),
    aspectRatio: se?.aspectRatio && ['16:9', '9:16', '1:1'].includes(se.aspectRatio) ? se.aspectRatio : refAspect,
    brightness: clamp(se?.brightness, -0.45, 0.45, 0),
    contrast: clamp(se?.contrast, 0.65, 1.65, 1.12),
    saturation: clamp(se?.saturation, 0.1, 2.0, 1.0),
    warmth: clamp(se?.warmth, -0.75, 0.75, 0),
    sharpness: clamp(se?.sharpness, 0, 1.4, 0.25),
    vignette: clamp(se?.vignette, 0, 0.8, 0.18),
    speed: se?.speed ? clamp(se.speed, 0.5, 2.0, 1) : undefined,
    presetName: (se?.presetName || 'Reference Match').slice(0, 64),
  };

  return {
    reply: (parsed.reply || 'Reference video ka style analyze karke exact color, framing aur look settings ready kar di hain. Apply Edit click karke apply karo.').trim(),
    styleBreakdown: Array.isArray(parsed.styleBreakdown) ? parsed.styleBreakdown.slice(0, 5).map(String) : [],
    suggestedEdit,
  };
}

export async function generateThumbnailCopy(params: {
  frameJpegPath?: string;
  title: string;
  style?: string;
}): Promise<{
  headlines: string[];
  subtitle: string;
  accentColor: string;
}> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Gemini API key is not configured on the server.');
  }

  const inputBlocks: Array<{ type: 'text'; text: string } | { type: 'image'; mime_type: string; data: string }> = [];
  if (params.frameJpegPath && fs.existsSync(params.frameJpegPath)) {
    const buf = fs.readFileSync(params.frameJpegPath);
    if (buf.length > 0 && buf.length < 3_500_000) {
      inputBlocks.push({ type: 'image', mime_type: 'image/jpeg', data: buf.toString('base64') });
    }
  }
  inputBlocks.push({
    type: 'text',
    text: `Inspect this video frame and project title "${params.title}" (style: ${params.style || 'Cinematic YouTube / Reel'}). Generate 4 short, punchy high-click thumbnail headlines (2-4 words max each), 1 short subtitle (3-6 words), and 1 high-contrast hex accent color.`,
  });

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: inputBlocks,
    store: false,
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          headlines: { type: 'array', items: { type: 'string' } },
          subtitle: { type: 'string' },
          accentColor: { type: 'string' },
        },
        required: ['headlines', 'subtitle', 'accentColor'],
      },
    },
  });

  const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as {
    headlines?: string[];
    subtitle?: string;
    accentColor?: string;
  };
  return {
    headlines: Array.isArray(parsed.headlines) && parsed.headlines.length > 0
      ? parsed.headlines.slice(0, 4).map((h) => String(h).slice(0, 42))
      : [params.title.slice(0, 28).toUpperCase() || 'WATCH NOW'],
    subtitle: String(parsed.subtitle || 'Cinema Grade Cut').slice(0, 48),
    accentColor: /^#[0-9a-fA-F]{6}$/.test(parsed.accentColor || '') ? parsed.accentColor! : '#F59E0B',
  };
}

