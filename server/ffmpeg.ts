import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface MediaProbeInfo {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  bitrateKbps: number;
  sizeBytes: number;
  videoCodec: string;
  audioCodec: string;
  pixFmt: string;
  formatName: string;
}

export interface VideoEditParams {
  inputPath: string;
  outputPath: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  quality: '720p' | '1080p' | '4k';
  trimStart: number;
  trimEnd: number;
  sourceDurationSec: number;
  brightness: number; // -1 to 1
  contrast: number;   // 0.2 to 2.5
  saturation: number; // 0 to 3
  warmth: number;     // -1 to 1
  sharpness: number;  // 0 to 2
  vignette: number;   // 0 to 1
  speed: number;      // 0.5 to 2.0
  volume: number;     // 0 to 2.0
  muted: boolean;
  denoiseAudio: boolean;
  fadeInSec: number;
  fadeOutSec: number;
  hasAudio: boolean;
}

function runBin(bin: 'ffmpeg' | 'ffprobe', args: string[], timeoutMs = 120000): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`${bin} timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    proc.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`${bin} exited with code ${code}: ${stderr.slice(-400)}`));
      }
    });
  });
}

function parseFraction(value?: string): number {
  if (!value) return 30;
  const parts = value.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (den > 0 && Number.isFinite(num)) return Math.round((num / den) * 100) / 100;
  }
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 30;
}

export async function checkFfmpegAvailable(): Promise<{ available: boolean; version: string }> {
  try {
    const { stdout } = await runBin('ffmpeg', ['-version'], 5000);
    const firstLine = stdout.split('\n')[0]?.trim() || 'FFmpeg available';
    return { available: true, version: firstLine };
  } catch {
    return { available: false, version: 'Unavailable' };
  }
}

export async function probeMedia(filePath: string): Promise<MediaProbeInfo> {
  const stat = fs.statSync(filePath);
  const { stdout } = await runBin('ffprobe', [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath,
  ], 45000);

  const data = JSON.parse(stdout) as {
    format?: { duration?: string; bit_rate?: string; format_name?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      pix_fmt?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
    }>;
  };

  const streams = data.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  if (!videoStream) {
    throw new Error('This file does not contain a readable video stream.');
  }

  const durationSec = Math.max(0.1, Number(data.format?.duration ?? 0) || 0);
  const bitrateKbps = Math.round((Number(data.format?.bit_rate ?? 0) || 0) / 1000);

  return {
    durationSec: Math.round(durationSec * 100) / 100,
    width: Number(videoStream?.width ?? 1280) || 1280,
    height: Number(videoStream?.height ?? 720) || 720,
    fps: parseFraction(videoStream?.avg_frame_rate || videoStream?.r_frame_rate),
    hasAudio: Boolean(audioStream),
    bitrateKbps,
    sizeBytes: stat.size,
    videoCodec: (videoStream?.codec_name || '').toLowerCase(),
    audioCodec: (audioStream?.codec_name || '').toLowerCase(),
    pixFmt: (videoStream?.pix_fmt || '').toLowerCase(),
    formatName: (data.format?.format_name || '').toLowerCase(),
  };
}

/**
 * Ensures an uploaded video plays instantaneously inside HTML5 <video> across Chrome, Safari, Firefox, and mobile.
 * - H.264 / yuv420p MP4/MOV with compatible audio: lossless remux with -movflags +faststart (~0.3s)
 * - WebM with VP8/VP9/AV1: kept as-is (native browser playback)
 * - HEVC/H.265, MKV, AVI, 3GP, FLV, WMV, 10-bit HDR, etc.: fast H.264/AAC MP4 transcode with +faststart
 */
export async function ensureBrowserPlayableVideo(
  inputPath: string,
  probe: MediaProbeInfo,
  outPathMp4: string
): Promise<{ finalPath: string; mimeType: string; probe: MediaProbeInfo; converted: boolean }> {
  const ext = path.extname(inputPath).toLowerCase();
  const isWebm = ext === '.webm' && ['vp8', 'vp9', 'av1'].includes(probe.videoCodec);
  if (isWebm) {
    return { finalPath: inputPath, mimeType: 'video/webm', probe, converted: false };
  }

  const isBrowserH264 =
    probe.videoCodec === 'h264' &&
    (probe.pixFmt === 'yuv420p' || probe.pixFmt === 'yuvj420p' || !probe.pixFmt);
  const isBrowserAudio = !probe.hasAudio || probe.audioCodec === 'aac' || probe.audioCodec === 'mp3';
  const isMp4Family = ext === '.mp4' || ext === '.m4v' || probe.formatName.includes('mp4');

  // If already browser-safe H.264 + AAC/MP3 in MP4 container:
  // - For very large files (>400 MB), use directly so we don't double disk usage or stall loading.
  // - For smaller files, do a fast lossless remux to guarantee +faststart.
  if (isBrowserH264 && isBrowserAudio && isMp4Family) {
    if (probe.sizeBytes > 400 * 1024 * 1024) {
      return { finalPath: inputPath, mimeType: 'video/mp4', probe, converted: false };
    }
    try {
      await runBin('ffmpeg', [
        '-y',
        '-i', inputPath,
        '-c', 'copy',
        '-movflags', '+faststart',
        outPathMp4,
      ], 120000);
      if (fs.existsSync(outPathMp4) && fs.statSync(outPathMp4).size > 1024) {
        const nextProbe = await probeMedia(outPathMp4);
        return { finalPath: outPathMp4, mimeType: 'video/mp4', probe: nextProbe, converted: true };
      }
    } catch {
      // Fall through to returning original MP4 if remux fails
    }
    return { finalPath: inputPath, mimeType: 'video/mp4', probe, converted: false };
  }

  // Otherwise transcode to universally playable H.264 + AAC MP4
  const isLong = probe.durationSec > 180;
  const maxWidth = probe.durationSec > 600 ? 1280 : 1920;
  const timeoutMs = Math.max(120000, Math.min(7200000, Math.round(probe.durationSec * 6000)));
  const scaleFilter = probe.width > maxWidth ? `scale=${maxWidth}:-2,format=yuv420p` : 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p';

  const args: string[] = ['-y', '-i', inputPath];
  if (isBrowserH264) {
    // Video is already H.264 — copy video stream, only transcode audio / container!
    args.push('-c:v', 'copy');
  } else {
    args.push(
      '-vf', scaleFilter,
      '-c:v', 'libx264',
      '-preset', isLong ? 'ultrafast' : 'veryfast',
      '-crf', '23',
      '-pix_fmt', 'yuv420p'
    );
  }
  if (probe.hasAudio) {
    if (isBrowserAudio && !isBrowserH264) {
      args.push('-c:a', 'aac', '-b:a', '128k');
    } else if (isBrowserAudio) {
      args.push('-c:a', 'copy');
    } else {
      args.push('-c:a', 'aac', '-b:a', '128k');
    }
  } else {
    args.push('-an');
  }
  args.push('-movflags', '+faststart', outPathMp4);

  try {
    await runBin('ffmpeg', args, timeoutMs);
    if (fs.existsSync(outPathMp4) && fs.statSync(outPathMp4).size > 1024) {
      const nextProbe = await probeMedia(outPathMp4);
      return { finalPath: outPathMp4, mimeType: 'video/mp4', probe: nextProbe, converted: true };
    }
  } catch (err) {
    // If transcoding fails, keep original file so user can still attempt FFmpeg export
    console.warn('Browser compatibility conversion skipped:', err instanceof Error ? err.message : err);
  }
  return {
    finalPath: inputPath,
    mimeType: ext === '.mov' ? 'video/quicktime' : ext === '.webm' ? 'video/webm' : 'video/mp4',
    probe,
    converted: false,
  };
}

export async function extractWaveformPeaks(filePath: string, bars = 80): Promise<number[]> {
  return new Promise((resolve) => {
    const fallback = Array.from({ length: bars }, (_, i) => {
      const wave = 0.25 + 0.35 * Math.abs(Math.sin(i * 0.28)) + 0.2 * Math.abs(Math.cos(i * 0.71));
      return Math.round(wave * 100) / 100;
    });

    const proc = spawn(
      'ffmpeg',
      ['-v', 'error', '-i', filePath, '-ac', '1', '-ar', '4000', '-f', 's16le', 'pipe:1'],
      { shell: false, stdio: ['ignore', 'pipe', 'ignore'] }
    );

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const maxBytes = 1024 * 1024 * 4; // cap waveform buffer at 4 MB

    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve(fallback);
    }, 10000);

    proc.stdout.on('data', (chunk: Buffer) => {
      if (totalBytes < maxBytes) {
        chunks.push(chunk);
        totalBytes += chunk.length;
      }
    });

    proc.on('error', () => {
      clearTimeout(timer);
      resolve(fallback);
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || totalBytes < 200) {
        resolve(fallback);
        return;
      }
      const buf = Buffer.concat(chunks);
      const sampleCount = Math.floor(buf.length / 2);
      const bucketSize = Math.max(1, Math.floor(sampleCount / bars));
      const peaks: number[] = [];
      let maxPeak = 0.01;
      for (let b = 0; b < bars; b++) {
        const start = b * bucketSize;
        const end = Math.min(sampleCount, start + bucketSize);
        let peak = 0;
        for (let i = start; i < end; i++) {
          const val = Math.abs(buf.readInt16LE(i * 2)) / 32768;
          if (val > peak) peak = val;
        }
        peaks.push(peak);
        if (peak > maxPeak) maxPeak = peak;
      }
      resolve(peaks.map((p) => Math.max(0.06, Math.round((p / maxPeak) * 100) / 100)));
    });
  });
}

export async function extractFrameJpeg(filePath: string, timestampSec: number, outputPath: string): Promise<void> {
  const safeTs = Math.max(0, Number.isFinite(timestampSec) ? timestampSec : 0);
  await runBin('ffmpeg', [
    '-y',
    '-ss', safeTs.toFixed(2),
    '-i', filePath,
    '-frames:v', '1',
    '-q:v', '3',
    '-vf', 'scale=640:-2',
    outputPath,
  ], 15000);
}

/**
 * Generates a real 6-second 720p H.264 MP4 starter clip with subtle cinema Ken Burns motion
 * and warm stereo ambient tone from the bundled studio still image.
 */
export async function createStarterSampleVideo(sourceImagePath: string, outputPath: string): Promise<void> {
  const hasImage = fs.existsSync(sourceImagePath);
  if (hasImage) {
    await runBin('ffmpeg', [
      '-y',
      '-loop', '1',
      '-i', sourceImagePath,
      '-f', 'lavfi',
      '-i', 'sine=frequency=196:duration=6',
      '-f', 'lavfi',
      '-i', 'sine=frequency=293.66:duration=6',
      '-filter_complex',
      [
        "[0:v]scale=1600:900,zoompan=z='min(zoom+0.0009,1.14)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=180:s=1280x720:fps=30,format=yuv420p[v]",
        "[1:a]volume=0.05,afade=t=in:st=0:d=1.2,afade=t=out:st=4.5:d=1.5[a1]",
        "[2:a]volume=0.035,afade=t=in:st=0.4:d=1.4,afade=t=out:st=4.5:d=1.5[a2]",
        "[a1][a2]amix=inputs=2:duration=shortest[a]",
      ].join(';'),
      '-map', '[v]',
      '-map', '[a]',
      '-t', '6',
      '-c:v', 'libx264',
      '-preset', 'ultrafast',
      '-crf', '24',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-movflags', '+faststart',
      outputPath,
    ], 45000);
  } else {
    await runBin('ffmpeg', [
      '-y',
      '-f', 'lavfi',
      '-i', 'testsrc2=size=1280x720:rate=30:duration=6',
      '-f', 'lavfi',
      '-i', 'sine=frequency=220:duration=6',
      '-c:v', 'libx264',
      '-preset', 'ultrafast',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-movflags', '+faststart',
      outputPath,
    ], 30000);
  }
}

function getTargetDimensions(aspectRatio: '16:9' | '9:16' | '1:1', quality: '720p' | '1080p' | '4k'): { w: number; h: number } {
  const shortSide = quality === '4k' ? 1440 : quality === '1080p' ? 1080 : 720;
  if (aspectRatio === '9:16') {
    const h = quality === '4k' ? 2560 : quality === '1080p' ? 1920 : 1280;
    const w = shortSide;
    return { w, h };
  }
  if (aspectRatio === '1:1') {
    return { w: shortSide, h: shortSide };
  }
  const w = quality === '4k' ? 2560 : quality === '1080p' ? 1920 : 1280;
  return { w, h: shortSide };
}

function clamp(num: number, min: number, max: number): number {
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, num));
}

function buildAtempoChain(speed: number): string[] {
  const filters: string[] = [];
  let remaining = clamp(speed, 0.5, 2.0);
  while (remaining > 2.0) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  while (remaining < 0.5) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1.0) > 0.01) {
    filters.push(`atempo=${remaining.toFixed(3)}`);
  }
  return filters;
}

export async function renderVideoJob(
  params: VideoEditParams,
  onProgress?: (pct: number, stage: string) => void
): Promise<MediaProbeInfo> {
  const start = clamp(params.trimStart, 0, Math.max(0, params.sourceDurationSec - 0.2));
  const rawEnd = params.trimEnd > start ? params.trimEnd : params.sourceDurationSec;
  const end = clamp(rawEnd, start + 0.2, Math.max(start + 0.2, params.sourceDurationSec));
  const inputSegmentDur = Math.max(0.2, end - start);
  const speed = clamp(params.speed, 0.5, 2.0);
  const expectedOutDur = inputSegmentDur / speed;

  const { w, h } = getTargetDimensions(params.aspectRatio, params.quality);

  const vf: string[] = [];
  // Smart aspect-ratio fill & centered crop so subjects remain balanced across 16:9, 9:16, and 1:1
  vf.push(`scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1`);

  // Speed adjustment
  if (Math.abs(speed - 1.0) > 0.01) {
    vf.push(`setpts=${(1 / speed).toFixed(4)}*PTS`);
  }

  // Primary color grading via FFmpeg eq
  const brightness = clamp(params.brightness, -0.6, 0.6);
  const contrast = clamp(params.contrast, 0.3, 2.2);
  const saturation = clamp(params.saturation, 0, 2.8);
  vf.push(`eq=brightness=${brightness.toFixed(3)}:contrast=${contrast.toFixed(3)}:saturation=${saturation.toFixed(3)}`);

  // Color temperature / warmth via subtle RGB balance
  const warmth = clamp(params.warmth, -1, 1);
  if (Math.abs(warmth) > 0.02) {
    const rm = (warmth * 0.14).toFixed(3);
    const bm = (-warmth * 0.14).toFixed(3);
    vf.push(`colorbalance=rm=${rm}:bm=${bm}:rh=${(warmth * 0.08).toFixed(3)}:bh=${(-warmth * 0.08).toFixed(3)}`);
  }

  // Optical sharpness
  const sharpness = clamp(params.sharpness, 0, 2);
  if (sharpness > 0.05) {
    const amount = (sharpness * 1.1).toFixed(2);
    vf.push(`unsharp=5:5:${amount}:5:5:0.0`);
  }

  // Lens vignette
  const vignette = clamp(params.vignette, 0, 1);
  if (vignette > 0.05) {
    const angle = (0.18 + vignette * 0.48).toFixed(3);
    vf.push(`vignette=angle=${angle}`);
  }

  // Fade in / out on video
  const fadeIn = clamp(params.fadeInSec, 0, Math.min(3, expectedOutDur * 0.4));
  const fadeOut = clamp(params.fadeOutSec, 0, Math.min(3, expectedOutDur * 0.4));
  if (fadeIn > 0.05) {
    vf.push(`fade=t=in:st=0:d=${fadeIn.toFixed(2)}`);
  }
  if (fadeOut > 0.05) {
    const st = Math.max(0, expectedOutDur - fadeOut);
    vf.push(`fade=t=out:st=${st.toFixed(2)}:d=${fadeOut.toFixed(2)}`);
  }

  vf.push('format=yuv420p');

  const args: string[] = [
    '-y',
    '-ss', start.toFixed(2),
    '-t', inputSegmentDur.toFixed(2),
    '-i', params.inputPath,
    '-vf', vf.join(','),
    '-c:v', 'libx264',
    '-preset', expectedOutDur > 90 ? 'veryfast' : 'fast',
    '-crf', params.quality === '4k' ? '20' : params.quality === '1080p' ? '22' : '24',
  ];

  if (params.hasAudio && !params.muted) {
    const af: string[] = [];
    if (params.denoiseAudio) {
      af.push('highpass=f=80', 'lowpass=f=12000');
    }
    af.push(...buildAtempoChain(speed));
    const vol = clamp(params.volume, 0, 2.0);
    if (Math.abs(vol - 1.0) > 0.01) {
      af.push(`volume=${vol.toFixed(2)}`);
    }
    if (fadeIn > 0.05) {
      af.push(`afade=t=in:st=0:d=${fadeIn.toFixed(2)}`);
    }
    if (fadeOut > 0.05) {
      const st = Math.max(0, expectedOutDur - fadeOut);
      af.push(`afade=t=out:st=${st.toFixed(2)}:d=${fadeOut.toFixed(2)}`);
    }
    if (af.length > 0) {
      args.push('-af', af.join(','));
    }
    args.push('-c:a', 'aac', '-b:a', '128k');
  } else {
    args.push('-an');
  }

  args.push('-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', params.outputPath);

  fs.mkdirSync(path.dirname(params.outputPath), { recursive: true });
  onProgress?.(10, 'Preparing FFmpeg pipeline');

  await new Promise<void>((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    // Dynamic timeout scales with video length so long-form videos can finish encoding cleanly
    const timeoutMs = Math.max(180000, Math.min(3600000, Math.round(expectedOutDur * 10000)));
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`Video render timed out after ${Math.round(timeoutMs / 60000)} minutes`));
    }, timeoutMs);

    proc.stdout.on('data', (chunk: Buffer) => {
      const lines = chunk.toString('utf8').split('\n');
      for (const line of lines) {
        const match = line.match(/^out_time_ms=(\d+)$/);
        if (match) {
          const outSec = Number(match[1]) / 1_000_000;
          const pct = Math.max(12, Math.min(95, Math.round((outSec / expectedOutDur) * 90) + 5));
          onProgress?.(pct, 'Encoding H.264 MP4');
        }
      }
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg render failed (code ${code}): ${stderr.slice(-360)}`));
    });
  });

  onProgress?.(97, 'Verifying rendered MP4 output');

  if (!fs.existsSync(params.outputPath)) {
    throw new Error('Rendered MP4 file was not created on disk.');
  }
  const probed = await probeMedia(params.outputPath);
  if (probed.sizeBytes < 1024) {
    throw new Error('Rendered output file is unexpectedly empty.');
  }
  onProgress?.(100, 'Export verified');
  return probed;
}

export interface VideoColorStats {
  avgLuma: number;       // 0..255
  minLuma: number;
  maxLuma: number;
  avgSaturation: number; // 0..181 approx
  warmthDelta: number;   // VAVG - UAVG (positive = warmer)
}

/**
 * Converts a user-uploaded photo (JPG/PNG/WebP) into a real editable MP4 video clip
 * with smooth subtle Ken Burns motion and optional silent stereo track.
 */
export async function createVideoFromPhoto(
  imagePath: string,
  outputPath: string,
  durationSec = 6,
  aspectRatio: '16:9' | '9:16' | '1:1' = '16:9'
): Promise<void> {
  const dur = Math.max(2, Math.min(60, Math.round(durationSec)));
  const frames = dur * 30;
  const dims = aspectRatio === '9:16' ? { w: 1080, h: 1920 } : aspectRatio === '1:1' ? { w: 1080, h: 1080 } : { w: 1280, h: 720 };
  const preW = Math.round(dims.w * 1.15);
  const preH = Math.round(dims.h * 1.15);
  const step = (0.12 / Math.max(60, frames)).toFixed(6);

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  await runBin('ffmpeg', [
    '-y',
    '-loop', '1',
    '-i', imagePath,
    '-f', 'lavfi',
    '-i', `anullsrc=channel_layout=stereo:sample_rate=44100`,
    '-vf',
    `scale=${preW}:${preH}:force_original_aspect_ratio=increase,crop=${preW}:${preH},zoompan=z='min(zoom+${step},1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${dims.w}x${dims.h}:fps=30,format=yuv420p`,
    '-t', String(dur),
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-crf', '22',
    '-c:a', 'aac',
    '-b:a', '96k',
    '-shortest',
    '-movflags', '+faststart',
    outputPath,
  ], 60000);
}

/**
 * Extracts crisp HD JPEG candidate frames across the video timeline.
 */
export async function extractMultipleFrames(
  filePath: string,
  durationSec: number,
  timestamps: number[],
  outDir: string,
  prefix: string,
  width = 1280
): Promise<string[]> {
  fs.mkdirSync(outDir, { recursive: true });
  const results: string[] = [];
  const safeDur = Math.max(0.5, durationSec);
  for (let i = 0; i < timestamps.length; i++) {
    const ts = Math.max(0, Math.min(safeDur - 0.1, timestamps[i]));
    const outFile = path.resolve(outDir, `${prefix}_${i}.jpg`);
    try {
      await runBin('ffmpeg', [
        '-y',
        '-ss', ts.toFixed(2),
        '-i', filePath,
        '-frames:v', '1',
        '-q:v', '3',
        '-vf', `scale=${width}:-2`,
        outFile,
      ], 15000);
      if (fs.existsSync(outFile)) results.push(outFile);
    } catch {
      // skip frame if seek failed near end
    }
  }
  return results;
}

/**
 * Extracts objective color/luminance/saturation signal stats from a video using FFmpeg signalstats.
 */
export async function analyzeColorStats(filePath: string, durationSec: number): Promise<VideoColorStats> {
  const sampleAt = Math.max(0.1, Math.min(durationSec * 0.45, 5));
  try {
    const { stderr } = await runBin('ffmpeg', [
      '-ss', sampleAt.toFixed(2),
      '-i', filePath,
      '-frames:v', '12',
      '-vf', 'signalstats,metadata=mode=print:file=-',
      '-f', 'null',
      '-',
    ], 15000);
    const parseAvg = (key: string): number[] => {
      const re = new RegExp(`lavfi\\.signalstats\\.${key}=([0-9.]+)`, 'g');
      const vals: number[] = [];
      let m: RegExpExecArray | null;
      while ((m = re.exec(stderr)) !== null) {
        vals.push(Number(m[1]));
      }
      return vals;
    };
    const mean = (arr: number[], fallback: number) =>
      arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : fallback;

    const avgLuma = Math.round(mean(parseAvg('YAVG'), 118));
    const minLuma = Math.round(mean(parseAvg('YLOW'), 20));
    const maxLuma = Math.round(mean(parseAvg('YHIGH'), 225));
    const avgSaturation = Math.round(mean(parseAvg('SATAVG'), 28));
    const uAvg = mean(parseAvg('UAVG'), 128);
    const vAvg = mean(parseAvg('VAVG'), 128);
    return {
      avgLuma,
      minLuma,
      maxLuma,
      avgSaturation,
      warmthDelta: Math.round((vAvg - uAvg) * 10) / 10,
    };
  } catch {
    return { avgLuma: 118, minLuma: 20, maxLuma: 225, avgSaturation: 28, warmthDelta: 0 };
  }
}

