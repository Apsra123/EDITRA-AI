import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Upload,
  Undo2,
  Redo2,
  Save,
  Download,
  Film,
  Volume2,
  VolumeX,
  Columns2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RotateCcw,
  MessageSquare,
} from 'lucide-react';
import { formatBytes, formatTimecode, getAuthenticatedMediaUrl, type UploadProgress } from '../lib/api';
import {
  DEFAULT_EDIT_SETTINGS,
  type AspectRatio,
  type EditSettings,
  type ExportJob,
  type ExportQuality,
  type HistoryItem,
  type MediaMeta,
  type QuotaSummary,
  type StudioProject,
} from '../types';

const SAMPLE_CINEMA_THUMB = '/src/assets/images/sample_cinema_thumb_1798261389830.jpg';
const SAMPLE_PORTRAIT_THUMB = '/src/assets/images/sample_portrait_thumb_1798261390499.jpg';

const PRESETS: Array<{ name: string; values: Partial<EditSettings> }> = [
  {
    name: 'Original',
    values: { brightness: 0, contrast: 1, saturation: 1, warmth: 0, sharpness: 0, vignette: 0 },
  },
  {
    name: 'Cinema Balanced',
    values: { brightness: -0.02, contrast: 1.18, saturation: 0.96, warmth: -0.08, sharpness: 0.28, vignette: 0.3 },
  },
  {
    name: 'Warm Documentary',
    values: { brightness: 0.03, contrast: 1.1, saturation: 1.08, warmth: 0.26, sharpness: 0.18, vignette: 0.2 },
  },
  {
    name: 'Clean Portrait',
    values: { brightness: 0.04, contrast: 1.06, saturation: 1.02, warmth: 0.1, sharpness: 0.12, vignette: 0.12 },
  },
  {
    name: 'High-Contrast Noir',
    values: { brightness: -0.05, contrast: 1.42, saturation: 0.18, warmth: 0, sharpness: 0.35, vignette: 0.45 },
  },
];

interface StudioEditorProps {
  project: StudioProject;
  settings: EditSettings;
  mediaMeta: MediaMeta | null;
  history: HistoryItem[];
  quota: QuotaSummary;
  activeJob: ExportJob | null;
  canUndo: boolean;
  canRedo: boolean;
  uploading: boolean;
  uploadProgress: UploadProgress | null;
  localPreviewUrl: string;
  generatingSample: boolean;
  saving: boolean;
  errorBanner: string;
  onTitleChange: (title: string) => void;
  onUpdateSettings: (patch: Partial<EditSettings>, recordUndo?: boolean, label?: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onResetEdits: () => void;
  onUploadFile: (file: File, kind: 'source' | 'reference') => void;
  onLoadSample: (variant: 'cinema' | 'portrait') => void;
  onSaveProject: () => void;
  onStartExport: () => void;
  onOpenBilling: () => void;
  onToggleChatMobile: () => void;
  onPlayheadChange: (sec: number) => void;
}

export function StudioEditor({
  project,
  settings,
  mediaMeta,
  history,
  quota,
  activeJob,
  canUndo,
  canRedo,
  uploading,
  uploadProgress,
  localPreviewUrl,
  generatingSample,
  saving,
  errorBanner,
  onTitleChange,
  onUpdateSettings,
  onUndo,
  onRedo,
  onResetEdits,
  onUploadFile,
  onLoadSample,
  onSaveProject,
  onStartExport,
  onOpenBilling,
  onToggleChatMobile,
  onPlayheadChange,
}: StudioEditorProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const beforeVideoRef = useRef<HTMLVideoElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const refInputRef = useRef<HTMLInputElement>(null);
  const retriedTokenRef = useRef(false);
  const [videoUrl, setVideoUrl] = useState('');
  const [videoLoadFailed, setVideoLoadFailed] = useState(false);
  const [exportDownloadUrl, setExportDownloadUrl] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [compareMode, setCompareMode] = useState(false);
  const [splitPct, setSplitPct] = useState(50);
  const [inspectorTab, setInspectorTab] = useState<'grade' | 'audio' | 'export' | 'history'>('grade');

  const duration = Math.max(0.5, mediaMeta?.durationSec || project.durationSec || 6);

  useEffect(() => {
    let cancelled = false;
    retriedTokenRef.current = false;
    setVideoLoadFailed(false);
    if (!project.sourceFileId) {
      setVideoUrl('');
      return;
    }
    getAuthenticatedMediaUrl(project.sourceFileId, false)
      .then((url) => {
        if (!cancelled) setVideoUrl(url);
      })
      .catch(() => {
        if (!cancelled) {
          setVideoUrl('');
          setVideoLoadFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [project.sourceFileId]);

  const effectiveVideoUrl = localPreviewUrl || videoUrl;

  function handleVideoError() {
    if (localPreviewUrl) {
      setVideoLoadFailed(true);
      return;
    }
    if (!retriedTokenRef.current && project.sourceFileId) {
      retriedTokenRef.current = true;
      getAuthenticatedMediaUrl(project.sourceFileId, false, true)
        .then((freshUrl) => {
          setVideoLoadFailed(false);
          setVideoUrl(freshUrl);
        })
        .catch(() => setVideoLoadFailed(true));
    } else {
      setVideoLoadFailed(true);
    }
  }

  useEffect(() => {
    let cancelled = false;
    if (activeJob?.status === 'completed' && activeJob.outputFileId) {
      getAuthenticatedMediaUrl(activeJob.outputFileId, true)
        .then((url) => {
          if (!cancelled) setExportDownloadUrl(url);
        })
        .catch(() => {
          if (!cancelled) setExportDownloadUrl('');
        });
    } else {
      setExportDownloadUrl('');
    }
    return () => {
      cancelled = true;
    };
  }, [activeJob?.status, activeJob?.outputFileId]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.playbackRate = settings.speed;
    v.volume = Math.min(1, Math.max(0, settings.volume));
    v.muted = settings.muted;
    const bv = beforeVideoRef.current;
    if (bv) bv.playbackRate = settings.speed;
  }, [settings.speed, settings.volume, settings.muted, compareMode]);

  useEffect(() => {
    const bv = beforeVideoRef.current;
    const v = videoRef.current;
    if (!compareMode || !bv || !v) return;
    if (Math.abs(bv.currentTime - v.currentTime) > 0.12) {
      bv.currentTime = v.currentTime;
    }
    if (isPlaying) {
      void bv.play().catch(() => undefined);
    } else {
      bv.pause();
    }
  }, [compareMode, isPlaying, currentTime]);

  const filterCss = useMemo(() => {
    const b = 1 + settings.brightness * 0.9;
    const c = settings.contrast;
    const s = settings.saturation;
    const sepia = settings.warmth > 0 ? settings.warmth * 0.28 : 0;
    const hue = settings.warmth < 0 ? settings.warmth * 16 : 0;
    return `brightness(${b.toFixed(3)}) contrast(${c.toFixed(3)}) saturate(${s.toFixed(3)}) sepia(${sepia.toFixed(3)}) hue-rotate(${hue.toFixed(1)}deg)`;
  }, [settings.brightness, settings.contrast, settings.saturation, settings.warmth]);

  const aspectFrameClass =
    settings.aspectRatio === '9:16'
      ? 'aspect-[9/16] max-h-[380px] mx-auto'
      : settings.aspectRatio === '1:1'
        ? 'aspect-square max-h-[380px] mx-auto'
        : 'aspect-video w-full max-w-[780px] mx-auto';

  const waveform = mediaMeta?.waveformPeaks?.length
    ? mediaMeta.waveformPeaks
    : Array.from({ length: 64 }, (_, i) => 0.22 + 0.35 * Math.abs(Math.sin(i * 0.32)));

  function togglePlay() {
    const v = videoRef.current;
    if (!v || !effectiveVideoUrl) return;
    if (v.paused) {
      if (v.currentTime < settings.trimStart || v.currentTime >= settings.trimEnd - 0.1) {
        v.currentTime = settings.trimStart;
      }
      void v.play();
      setIsPlaying(true);
    } else {
      v.pause();
      setIsPlaying(false);
    }
  }

  function handleTimeUpdate() {
    const v = videoRef.current;
    if (!v) return;
    setCurrentTime(v.currentTime);
    onPlayheadChange(v.currentTime);
    if (v.currentTime >= settings.trimEnd && !v.paused) {
      v.pause();
      setIsPlaying(false);
    }
  }

  function handleSeekClick(e: React.MouseEvent<HTMLDivElement>) {
    const v = videoRef.current;
    if (!v || !duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const target = pct * duration;
    v.currentTime = target;
    setCurrentTime(target);
    onPlayheadChange(target);
  }

  const isExporting = activeJob?.status === 'queued' || activeJob?.status === 'processing';
  const playheadPct = Math.max(0, Math.min(100, (currentTime / duration) * 100));
  const trimStartPct = Math.max(0, Math.min(100, (settings.trimStart / duration) * 100));
  const trimEndPct = Math.max(0, Math.min(100, (settings.trimEnd / duration) * 100));

  return (
    <div className="flex flex-col h-full min-h-0 overflow-hidden bg-[#0B0D12]">
      {/* Studio Toolbar */}
      <div className="px-4 h-12 border-b border-[#1E2433] flex items-center justify-between gap-3 shrink-0 bg-[#0E1118]">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <input
            type="text"
            value={project.title}
            onChange={(e) => onTitleChange(e.target.value)}
            aria-label="Project title"
            className="bg-transparent border border-transparent hover:border-[#232A38] focus:border-[#3A82F6] focus:outline-none rounded-md px-2 py-1 text-sm font-semibold text-[#F1F3F7] truncate max-w-[260px]"
          />
          <span className="hidden xl:inline text-xs text-[#7B8597] font-mono tabular-nums whitespace-nowrap shrink-0">
            {quota.plan === 'free' ? `${quota.remaining}/${quota.limit} free exports left` : `${quota.plan} plan`}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo"
            className="p-1.5 rounded-md border border-[#232A38] text-[#C5CCD8] hover:bg-[#181D27] disabled:opacity-35 transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo"
            className="p-1.5 rounded-md border border-[#232A38] text-[#C5CCD8] hover:bg-[#181D27] disabled:opacity-35 transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onSaveProject}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#232A38] text-[#E6EBF5] hover:bg-[#181D27] disabled:opacity-50 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : 'Save'}
          </button>
          <button
            type="button"
            onClick={quota.canExport ? onStartExport : onOpenBilling}
            disabled={isExporting || (!project.sourceFileId && quota.canExport)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[#3A82F6] text-white hover:bg-[#2F6FE0] disabled:opacity-45 whitespace-nowrap"
          >
            {isExporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            {quota.canExport ? (isExporting ? 'Rendering...' : 'Export MP4') : 'Upgrade to Export'}
          </button>
          <button
            type="button"
            onClick={onToggleChatMobile}
            className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#232A38] text-[#E6EBF5]"
            aria-label="Open chatbot"
          >
            <MessageSquare className="w-3.5 h-3.5 text-[#3A82F6]" />
            AI
          </button>
        </div>
      </div>

      {errorBanner && (
        <div className="mx-4 mt-3 flex items-center gap-2 text-xs text-rose-300 bg-rose-950/40 border border-rose-800/60 rounded-lg px-3 py-2 shrink-0">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="break-words">{errorBanner}</span>
        </div>
      )}

      {uploading && uploadProgress && (
        <div className="mx-4 mt-3 bg-[#141A26] border border-[#2C3A52] rounded-lg px-3 py-2 shrink-0 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-2 text-[#E6EBF5] font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3A82F6]" />
              {uploadProgress.stage}
            </span>
            <span className="font-mono tabular-nums text-[#8C96A8]">
              {uploadProgress.pct}% · {formatBytes(uploadProgress.loadedBytes)} / {formatBytes(uploadProgress.totalBytes)}
            </span>
          </div>
          <div className="h-1.5 w-full bg-[#21293B] rounded-full overflow-hidden">
            <div
              className="h-full bg-[#3A82F6] transition-all duration-200"
              style={{ width: `${Math.max(3, uploadProgress.pct)}%` }}
            />
          </div>
        </div>
      )}

      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm,.mkv,.m4v,.avi,.3gp,.wmv,.flv,.ts,.mts,.mpeg,.mpg,.ogv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadFile(f, 'source');
          e.target.value = '';
        }}
      />
      <input
        ref={refInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm,.mkv,.m4v,.avi,.3gp,.wmv,.flv,.ts,.mts,.mpeg,.mpg,.ogv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadFile(f, 'reference');
          e.target.value = '';
        }}
      />

      {/* Main Split: Preview Monitor + Timeline on Left | Inspector on Right */}
      <div className="flex-1 min-h-0 flex flex-col xl:flex-row overflow-y-auto xl:overflow-hidden">
        {/* Left: Monitor + Timeline */}
        <div className="flex-1 min-w-0 flex flex-col justify-between p-4 gap-4 xl:overflow-y-auto">
          {/* Preview Canvas */}
          <div className="flex-1 flex flex-col items-center justify-center min-h-[280px] bg-[#080A0E] border border-[#1C222E] rounded-xl p-4 relative">
            {!project.sourceFileId && !localPreviewUrl ? (
              <div className="max-w-lg w-full text-center space-y-5 py-6">
                <div className="mx-auto w-12 h-12 rounded-xl bg-[#131823] border border-[#232A38] flex items-center justify-center text-[#3A82F6]">
                  <Film className="w-6 h-6" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-lg font-semibold text-[#F1F3F7]">Load footage to begin editing</h2>
                  <p className="text-xs text-[#8C96A8] leading-relaxed">
                    Upload a long or short video of any size (MP4, MOV, WebM, MKV, AVI, 3GP), or generate a real 6-second H.264 starter reel with FFmpeg to test grading, trimming, audio waveforms, and downloads.
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    disabled={uploading || generatingSample}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#3A82F6] text-white hover:bg-[#2F6FE0] disabled:opacity-50"
                  >
                    {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    {uploading ? 'Uploading...' : 'Upload Video'}
                  </button>
                  <button
                    type="button"
                    disabled={uploading || generatingSample}
                    onClick={() => onLoadSample('cinema')}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-[#2A3244] bg-[#141822] text-[#E6EBF5] hover:bg-[#1C2230] disabled:opacity-50"
                  >
                    {generatingSample ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Film className="w-3.5 h-3.5 text-[#3A82F6]" />}
                    {generatingSample ? 'Building Sample...' : 'Load Starter Cinema Clip'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2 max-w-sm mx-auto">
                  <button
                    type="button"
                    disabled={generatingSample || uploading}
                    onClick={() => onLoadSample('cinema')}
                    className="group relative aspect-video rounded-lg overflow-hidden border border-[#232A38] hover:border-[#3A82F6]/60 transition-colors"
                  >
                    <img
                      src={SAMPLE_CINEMA_THUMB}
                      alt="Coastal mountain highway starter clip"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent flex items-end p-2">
                      <span className="text-[11px] font-medium text-white">16:9 Coastal Reel</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={generatingSample || uploading}
                    onClick={() => onLoadSample('portrait')}
                    className="group relative aspect-video rounded-lg overflow-hidden border border-[#232A38] hover:border-[#3A82F6]/60 transition-colors"
                  >
                    <img
                      src={SAMPLE_PORTRAIT_THUMB}
                      alt="Studio filmmaker portrait starter clip"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover object-top"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent flex items-end p-2">
                      <span className="text-[11px] font-medium text-white">Portrait Subject</span>
                    </div>
                  </button>
                </div>
              </div>
            ) : (
              <div className="w-full flex flex-col gap-3">
                <div className={`relative overflow-hidden rounded-lg bg-black border border-[#232A38] ${aspectFrameClass}`}>
                  {effectiveVideoUrl && !videoLoadFailed ? (
                    <>
                      {/* Graded (Edited) Video */}
                      <video
                        key={effectiveVideoUrl}
                        ref={videoRef}
                        src={effectiveVideoUrl}
                        playsInline
                        preload="metadata"
                        onError={handleVideoError}
                        onTimeUpdate={handleTimeUpdate}
                        onEnded={() => setIsPlaying(false)}
                        onClick={togglePlay}
                        style={{ filter: filterCss }}
                        className="w-full h-full object-cover cursor-pointer"
                      />

                      {/* Before/After raw comparison layer via CSS clip */}
                      {compareMode && (
                        <div
                          className="absolute inset-0 pointer-events-none"
                          style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                        >
                          <video
                            key={`raw_${effectiveVideoUrl}`}
                            ref={beforeVideoRef}
                            src={effectiveVideoUrl}
                            muted
                            playsInline
                            preload="metadata"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}

                      {/* Vignette overlay preview */}
                      {settings.vignette > 0.02 && (
                        <div
                          className="absolute inset-0 pointer-events-none"
                          style={{
                            background: `radial-gradient(ellipse at center, transparent 48%, rgba(0,0,0,${(settings.vignette * 0.72).toFixed(2)}) 100%)`,
                          }}
                        />
                      )}

                      {compareMode && (
                        <>
                          <div
                            className="absolute top-0 bottom-0 w-px bg-white/90 pointer-events-none"
                            style={{ left: `${splitPct}%` }}
                          />
                          <div className="absolute top-2.5 left-2.5 text-[10px] font-medium px-2 py-0.5 rounded bg-black/70 text-white">
                            Before
                          </div>
                          <div className="absolute top-2.5 right-2.5 text-[10px] font-medium px-2 py-0.5 rounded bg-black/70 text-white">
                            After
                          </div>
                          <input
                            type="range"
                            min={10}
                            max={90}
                            value={splitPct}
                            aria-label="Before and after split position"
                            onChange={(e) => setSplitPct(Number(e.target.value))}
                            className="absolute bottom-3 left-3 right-3 studio-slider opacity-90"
                          />
                        </>
                      )}
                    </>
                  ) : videoLoadFailed ? (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-3 px-6 text-center bg-[#0C0F16]">
                      <AlertCircle className="w-6 h-6 text-amber-400" />
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-[#F1F3F7]">Video preview could not load</p>
                        <p className="text-xs text-[#8C96A8]">
                          The file may have been cleared from server storage or uses an unsupported codec. Upload it again to auto-optimize for playback.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-md bg-[#3A82F6] text-white hover:bg-[#2F6FE0]"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Upload Video Again
                      </button>
                    </div>
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-xs text-[#8C96A8]">
                      <Loader2 className="w-4 h-4 animate-spin mr-2" />
                      Loading private video stream...
                    </div>
                  )}
                </div>

                {/* Transport controls */}
                <div className="flex flex-wrap items-center justify-between gap-3 px-1">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={togglePlay}
                      className="h-8 w-8 rounded-md bg-[#181D27] border border-[#232A38] hover:border-[#3A82F6] text-[#F1F3F7] flex items-center justify-center transition-colors"
                      aria-label={isPlaying ? 'Pause' : 'Play'}
                    >
                      {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ muted: !settings.muted }, false)}
                      className="h-8 w-8 rounded-md bg-[#181D27] border border-[#232A38] text-[#C5CCD8] hover:text-white flex items-center justify-center"
                      aria-label={settings.muted ? 'Unmute' : 'Mute'}
                    >
                      {settings.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                    </button>
                    <span className="text-xs font-mono tabular-nums text-[#C5CCD8] ml-1">
                      {formatTimecode(currentTime)} / {formatTimecode(duration)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCompareMode((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                        compareMode
                          ? 'bg-[#1B2B44] border-[#3A82F6]/60 text-[#93C5FD]'
                          : 'bg-[#141822] border-[#232A38] text-[#C5CCD8] hover:text-white'
                      }`}
                    >
                      <Columns2 className="w-3.5 h-3.5" />
                      Before / After
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-[#232A38] bg-[#141822] text-[#C5CCD8] hover:text-white"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Replace Clip
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Export Status Strip */}
          {activeJob && (
            <div
              className={`rounded-lg border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                activeJob.status === 'completed'
                  ? 'bg-[#101C16] border-emerald-800/60'
                  : activeJob.status === 'failed'
                    ? 'bg-rose-950/35 border-rose-800/60'
                    : 'bg-[#121722] border-[#263147]'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                {activeJob.status === 'completed' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : activeJob.status === 'failed' ? (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                ) : (
                  <Loader2 className="w-4 h-4 text-[#3A82F6] animate-spin shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#F1F3F7]">
                    {activeJob.status === 'completed'
                      ? `MP4 Export Verified · ${formatBytes(activeJob.outputBytes || 0)}`
                      : activeJob.status === 'failed'
                        ? 'Render Failed'
                        : `${activeJob.stage || 'Encoding video...'} (${activeJob.progressPct}%)`}
                  </p>
                  {activeJob.status === 'failed' && activeJob.errorMessage && (
                    <p className="text-[11px] text-rose-300 truncate">{activeJob.errorMessage}</p>
                  )}
                  {(activeJob.status === 'queued' || activeJob.status === 'processing') && (
                    <div className="mt-1.5 h-1.5 w-48 sm:w-64 bg-[#1E2534] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#3A82F6] transition-all duration-300"
                        style={{ width: `${Math.max(5, activeJob.progressPct)}%` }}
                      />
                    </div>
                  )}
                </div>
              </div>

              {activeJob.status === 'completed' && exportDownloadUrl && (
                <a
                  href={exportDownloadUrl}
                  download
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-500 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download MP4
                </a>
              )}
            </div>
          )}

          {/* Timeline & Audio Waveform */}
          <div className="bg-[#0F131C] border border-[#1E2433] rounded-xl p-3.5 space-y-3 shrink-0">
            <div className="flex items-center justify-between text-[11px] text-[#8C96A8]">
              <span className="font-medium text-[#C5CCD8]">Timeline & Audio Waveform</span>
              <span className="font-mono tabular-nums">
                In {formatTimecode(settings.trimStart)} · Out {formatTimecode(settings.trimEnd)} · Output{' '}
                {formatTimecode(Math.max(0.2, (settings.trimEnd - settings.trimStart) / settings.speed))}
              </span>
            </div>

            <div
              onClick={handleSeekClick}
              className="relative h-14 bg-[#0A0D13] border border-[#232A38] rounded-lg overflow-hidden cursor-pointer select-none flex items-center px-2 gap-[2px]"
            >
              {/* Excluded trim overlays */}
              <div
                className="absolute top-0 bottom-0 left-0 bg-black/65 border-r border-[#3A82F6]"
                style={{ width: `${trimStartPct}%` }}
              />
              <div
                className="absolute top-0 bottom-0 right-0 bg-black/65 border-l border-[#3A82F6]"
                style={{ width: `${Math.max(0, 100 - trimEndPct)}%` }}
              />

              {/* Real FFmpeg audio waveform bars */}
              {waveform.map((peak, idx) => (
                <div
                  key={idx}
                  className="flex-1 rounded-sm bg-[#3A82F6]/60"
                  style={{ height: `${Math.max(10, Math.round(peak * 86))}%` }}
                />
              ))}

              {/* Playhead indicator */}
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-white pointer-events-none"
                style={{ left: `${playheadPct}%` }}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <label className="space-y-1">
                <div className="flex justify-between text-[11px] text-[#8C96A8]">
                  <span>Trim Start</span>
                  <span className="font-mono tabular-nums">{settings.trimStart.toFixed(1)}s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.2, duration - 0.5)}
                  step={0.1}
                  value={Math.min(settings.trimStart, duration - 0.5)}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onUpdateSettings({ trimStart: Math.min(next, settings.trimEnd - 0.4) }, true, 'Trim Start');
                  }}
                  className="studio-slider"
                />
              </label>
              <label className="space-y-1">
                <div className="flex justify-between text-[11px] text-[#8C96A8]">
                  <span>Trim End</span>
                  <span className="font-mono tabular-nums">{settings.trimEnd.toFixed(1)}s</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={duration}
                  step={0.1}
                  value={Math.max(0.5, Math.min(duration, settings.trimEnd))}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onUpdateSettings({ trimEnd: Math.max(next, settings.trimStart + 0.4) }, true, 'Trim End');
                  }}
                  className="studio-slider"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Right: Inspector Panel */}
        <div className="w-full xl:w-[290px] border-t xl:border-t-0 xl:border-l border-[#1E2433] bg-[#0F121A] flex flex-col shrink-0">
          {/* Segmented Tabs */}
          <div className="grid grid-cols-4 border-b border-[#1E2433] shrink-0">
            {(['grade', 'audio', 'export', 'history'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setInspectorTab(tab)}
                className={`py-2.5 text-[11px] font-medium capitalize transition-colors border-b-2 ${
                  inspectorTab === tab
                    ? 'border-[#3A82F6] text-[#F1F3F7]'
                    : 'border-transparent text-[#8C96A8] hover:text-[#C5CCD8]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {inspectorTab === 'grade' && (
              <>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#F1F3F7]">Look Presets</span>
                    <button
                      type="button"
                      onClick={onResetEdits}
                      className="inline-flex items-center gap-1 text-[11px] text-[#8C96A8] hover:text-[#F1F3F7]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {PRESETS.map((preset) => (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => onUpdateSettings({ ...preset.values, presetName: preset.name }, true, `Preset: ${preset.name}`)}
                        className={`text-left text-[11px] px-2.5 py-1.5 rounded-md border transition-colors truncate ${
                          settings.presetName === preset.name
                            ? 'bg-[#1B2B44] border-[#3A82F6]/70 text-[#F1F3F7]'
                            : 'bg-[#151923] border-[#232A38] text-[#9AA4B5] hover:text-white'
                        }`}
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3.5 pt-2 border-t border-[#1E2433]">
                  {[
                    { key: 'brightness', label: 'Exposure', min: -0.5, max: 0.5, step: 0.02, val: settings.brightness },
                    { key: 'contrast', label: 'Contrast', min: 0.5, max: 1.8, step: 0.02, val: settings.contrast },
                    { key: 'saturation', label: 'Saturation', min: 0, max: 2.2, step: 0.02, val: settings.saturation },
                    { key: 'warmth', label: 'Warmth', min: -0.8, max: 0.8, step: 0.02, val: settings.warmth },
                    { key: 'sharpness', label: 'Sharpness', min: 0, max: 1.5, step: 0.05, val: settings.sharpness },
                    { key: 'vignette', label: 'Vignette', min: 0, max: 0.85, step: 0.05, val: settings.vignette },
                    { key: 'speed', label: 'Speed', min: 0.5, max: 2.0, step: 0.05, val: settings.speed, suffix: 'x' },
                  ].map((ctrl) => (
                    <label key={ctrl.key} className="block space-y-1.5">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[#C5CCD8]">{ctrl.label}</span>
                        <span className="font-mono tabular-nums text-[#8C96A8]">
                          {ctrl.val.toFixed(2)}{ctrl.suffix ?? ''}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={ctrl.min}
                        max={ctrl.max}
                        step={ctrl.step}
                        value={ctrl.val}
                        onChange={(e) =>
                          onUpdateSettings({ [ctrl.key]: Number(e.target.value), presetName: 'Custom' }, true, ctrl.label)
                        }
                        className="studio-slider"
                      />
                    </label>
                  ))}
                </div>
              </>
            )}

            {inspectorTab === 'audio' && (
              <div className="space-y-4">
                <label className="block space-y-1.5">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[#C5CCD8]">Volume Gain</span>
                    <span className="font-mono tabular-nums text-[#8C96A8]">{Math.round(settings.volume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={settings.volume}
                    onChange={(e) => onUpdateSettings({ volume: Number(e.target.value) }, true, 'Volume')}
                    className="studio-slider"
                  />
                </label>

                <label className="block space-y-1.5">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[#C5CCD8]">Fade In</span>
                    <span className="font-mono tabular-nums text-[#8C96A8]">{settings.fadeInSec.toFixed(1)}s</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={3}
                    step={0.1}
                    value={settings.fadeInSec}
                    onChange={(e) => onUpdateSettings({ fadeInSec: Number(e.target.value) }, true, 'Fade In')}
                    className="studio-slider"
                  />
                </label>

                <label className="block space-y-1.5">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[#C5CCD8]">Fade Out</span>
                    <span className="font-mono tabular-nums text-[#8C96A8]">{settings.fadeOutSec.toFixed(1)}s</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={3}
                    step={0.1}
                    value={settings.fadeOutSec}
                    onChange={(e) => onUpdateSettings({ fadeOutSec: Number(e.target.value) }, true, 'Fade Out')}
                    className="studio-slider"
                  />
                </label>

                <div className="space-y-2.5 pt-2 border-t border-[#1E2433]">
                  <label className="flex items-center justify-between text-xs text-[#C5CCD8] cursor-pointer">
                    <span>Mute Audio Track</span>
                    <input
                      type="checkbox"
                      checked={settings.muted}
                      onChange={(e) => onUpdateSettings({ muted: e.target.checked }, true, 'Toggle Mute')}
                      className="accent-[#3A82F6]"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-[#C5CCD8] cursor-pointer">
                    <span>Rumble & Hiss Cleanup</span>
                    <input
                      type="checkbox"
                      checked={settings.denoiseAudio}
                      onChange={(e) => onUpdateSettings({ denoiseAudio: e.target.checked }, true, 'Audio Cleanup')}
                      className="accent-[#3A82F6]"
                    />
                  </label>
                  <p className="text-[11px] text-[#7B8597] leading-relaxed">
                    Applies real FFmpeg high-pass (80 Hz) and low-pass (12 kHz) voice cleanup during MP4 export.
                  </p>
                </div>
              </div>
            )}

            {inspectorTab === 'export' && (
              <div className="space-y-5">
                <div className="space-y-2">
                  <span className="text-xs font-semibold text-[#F1F3F7]">Aspect Ratio</span>
                  <div className="grid grid-cols-3 gap-2">
                    {(['16:9', '9:16', '1:1'] as AspectRatio[]).map((ratio) => (
                      <button
                        key={ratio}
                        type="button"
                        onClick={() => onUpdateSettings({ aspectRatio: ratio }, true, `Aspect ${ratio}`)}
                        className={`py-2 text-xs font-mono rounded-md border transition-colors ${
                          settings.aspectRatio === ratio
                            ? 'bg-[#1B2B44] border-[#3A82F6] text-white'
                            : 'bg-[#151923] border-[#232A38] text-[#9AA4B5] hover:text-white'
                        }`}
                      >
                        {ratio}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-semibold text-[#F1F3F7]">Output Quality (MP4)</span>
                  <div className="grid grid-cols-3 gap-2">
                    {(['720p', '1080p', '4k'] as ExportQuality[]).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => onUpdateSettings({ quality: q }, true, `Quality ${q}`)}
                        className={`py-2 text-xs font-mono rounded-md border transition-colors ${
                          settings.quality === q
                            ? 'bg-[#1B2B44] border-[#3A82F6] text-white'
                            : 'bg-[#151923] border-[#232A38] text-[#9AA4B5] hover:text-white'
                        }`}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-[#1E2433]">
                  <span className="text-xs font-semibold text-[#F1F3F7]">Reference Video</span>
                  <button
                    type="button"
                    onClick={() => refInputRef.current?.click()}
                    disabled={uploading}
                    className="w-full inline-flex items-center justify-center gap-2 py-2 text-xs font-medium rounded-md border border-[#232A38] bg-[#151923] text-[#C5CCD8] hover:text-white"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {project.referenceFileId ? 'Replace Reference Video' : 'Attach Reference Video'}
                  </button>
                  {project.referenceFileId && (
                    <p className="text-[11px] text-emerald-400">Reference clip saved to project.</p>
                  )}
                </div>

                {mediaMeta && (
                  <div className="space-y-1.5 pt-2 border-t border-[#1E2433] text-[11px]">
                    <p className="font-semibold text-[#C5CCD8]">Source Specs</p>
                    <p className="text-[#8C96A8] font-mono tabular-nums">
                      {mediaMeta.width}x{mediaMeta.height} · {mediaMeta.fps} fps
                    </p>
                    <p className="text-[#8C96A8] font-mono tabular-nums">
                      {formatBytes(mediaMeta.sizeBytes)} · {mediaMeta.hasAudio ? 'Audio present' : 'Video only'}
                    </p>
                  </div>
                )}

                {quota.plan === 'free' && quota.remaining === 0 && (
                  <div className="p-3 rounded-lg bg-amber-950/35 border border-amber-800/50 space-y-2">
                    <p className="text-xs font-medium text-amber-300">5 free exports completed</p>
                    <button
                      type="button"
                      onClick={onOpenBilling}
                      className="w-full py-1.5 text-xs font-semibold rounded-md bg-amber-500 text-black hover:bg-amber-400"
                    >
                      View Subscription Plans
                    </button>
                  </div>
                )}
              </div>
            )}

            {inspectorTab === 'history' && (
              <div className="space-y-2.5">
                <span className="text-xs font-semibold text-[#F1F3F7]">Editing History</span>
                {history.length === 0 ? (
                  <p className="text-xs text-[#7B8597]">Changes you apply manually or via the chatbot appear here.</p>
                ) : (
                  <div className="space-y-2">
                    {history.map((item) => (
                      <div key={item.id} className="border-b border-[#1C222E] pb-2 space-y-0.5">
                        <p className="text-xs text-[#E6EBF5]">{item.summary}</p>
                        <p className="text-[10px] text-[#7B8597] capitalize">
                          {item.source} · {new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export { DEFAULT_EDIT_SETTINGS };
