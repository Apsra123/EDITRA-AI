import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Plus,
  Camera,
  Check,
  Copy,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  SlidersHorizontal,
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import { formatBytes, formatTimecode, getAuthenticatedMediaUrl, type UploadProgress } from '../lib/api';
import type {
  ChatItem,
  ChatQuotaSummary,
  EditSettings,
  ExportJob,
  MediaMeta,
  QuotaSummary,
  StudioProject,
  SuggestedEdit,
} from '../types';

interface ChatGptWorkspaceProps {
  messages: ChatItem[];
  sending: boolean;
  error: string;
  chatQuota: ChatQuotaSummary;
  quota: QuotaSummary;
  project: StudioProject;
  settings: EditSettings;
  mediaMeta: MediaMeta | null;
  activeJob: ExportJob | null;
  uploading: boolean;
  uploadProgress: UploadProgress | null;
  uploadError: string;
  localPreviewUrl: string;
  matchingReference: boolean;
  generatingSample: boolean;
  onSend: (text: string, analyzeFrame: boolean) => void;
  onApplyEdit: (messageId: string, edit: SuggestedEdit, openStudio?: boolean) => void;
  onUploadFile: (file: File, kind: 'source' | 'reference') => void;
  onUploadPhoto: (file: File) => void;
  onMatchReferenceFile: (file: File) => void;
  onOpenCamera: () => void;
  onOpenThumbnail: () => void;
  onLoadSample: (variant: 'cinema' | 'portrait') => void;
  onStartExport: () => void;
  onOpenStudio: () => void;
  onOpenBilling: () => void;
}

const STARTER_CARDS = [
  {
    title: 'Match Reference Video',
    subtitle: 'Upload a sample edit and copy its color & framing',
    action: 'reference',
  },
  {
    title: 'Long or Short Video Edit',
    subtitle: '16:9 YouTube, 9:16 Reels, or 1:1 — any video size',
    prompt: 'Isko cinematic 9:16 Reel ke liye frame karo with balanced highlights and natural skin tones.',
  },
  {
    title: 'Generate HD Thumbnail',
    subtitle: 'Extract frames, AI viral titles & download PNG',
    action: 'thumbnail',
  },
  {
    title: 'Camera / Photo to Video',
    subtitle: 'Record fresh footage or turn photos into clips',
    action: 'camera',
  },
];

function summarizeEdit(edit: SuggestedEdit): string {
  const parts: string[] = [];
  if (edit.aspectRatio) parts.push(edit.aspectRatio);
  if (edit.quality) parts.push(edit.quality);
  if (edit.contrast !== undefined) parts.push(`Contrast ${edit.contrast.toFixed(2)}`);
  if (edit.warmth !== undefined) parts.push(`Warmth ${edit.warmth > 0 ? '+' : ''}${edit.warmth.toFixed(2)}`);
  if (edit.saturation !== undefined) parts.push(`Sat ${edit.saturation.toFixed(2)}`);
  if (edit.brightness !== undefined) parts.push(`Bright ${edit.brightness > 0 ? '+' : ''}${edit.brightness.toFixed(2)}`);
  if (edit.speed !== undefined) parts.push(`${edit.speed.toFixed(2)}x`);
  if (edit.vignette !== undefined && edit.vignette > 0) parts.push(`Vignette ${Math.round(edit.vignette * 100)}%`);
  if (edit.denoiseAudio) parts.push('Audio cleanup');
  if (edit.trimStart !== undefined || edit.trimEnd !== undefined) {
    parts.push(`Trim ${edit.trimStart ?? 0}s–${edit.trimEnd ?? 'end'}s`);
  }
  return parts.join(' · ') || 'Timeline adjustment';
}

export function ChatGptWorkspace({
  messages,
  sending,
  error,
  chatQuota,
  quota,
  project,
  settings,
  mediaMeta,
  activeJob,
  uploading,
  uploadProgress,
  uploadError,
  localPreviewUrl,
  matchingReference,
  generatingSample,
  onSend,
  onApplyEdit,
  onUploadFile,
  onUploadPhoto,
  onMatchReferenceFile,
  onOpenCamera,
  onOpenThumbnail,
  onLoadSample,
  onStartExport,
  onOpenStudio,
  onOpenBilling,
}: ChatGptWorkspaceProps) {
  const [input, setInput] = useState('');
  const [includeFrame, setIncludeFrame] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportUrl, setExportUrl] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [videoLoadFailed, setVideoLoadFailed] = useState(false);
  const retriedTokenRef = useRef(false);

  const videoInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const refInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const hasVideo = Boolean(project.sourceFileId) || Boolean(localPreviewUrl);
  const isExporting = activeJob?.status === 'queued' || activeJob?.status === 'processing';
  const busyUpload = uploading || matchingReference || generatingSample;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending, matchingReference, uploading, activeJob?.status]);

  useEffect(() => {
    let cancelled = false;
    retriedTokenRef.current = false;
    setVideoLoadFailed(false);
    if (!project.sourceFileId) {
      setPreviewUrl('');
      return;
    }
    getAuthenticatedMediaUrl(project.sourceFileId, false)
      .then((u) => {
        if (!cancelled) setPreviewUrl(u);
      })
      .catch(() => {
        if (!cancelled) {
          setPreviewUrl('');
          setVideoLoadFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [project.sourceFileId]);

  const effectivePreviewUrl = localPreviewUrl || previewUrl;

  function handlePreviewError() {
    if (localPreviewUrl) {
      setVideoLoadFailed(true);
      return;
    }
    if (!retriedTokenRef.current && project.sourceFileId) {
      retriedTokenRef.current = true;
      getAuthenticatedMediaUrl(project.sourceFileId, false, true)
        .then((freshUrl) => {
          setVideoLoadFailed(false);
          setPreviewUrl(freshUrl);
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
        .then((u) => {
          if (!cancelled) setExportUrl(u);
        })
        .catch(() => {
          if (!cancelled) setExportUrl('');
        });
    } else {
      setExportUrl('');
    }
    return () => {
      cancelled = true;
    };
  }, [activeJob?.status, activeJob?.outputFileId]);

  function autoResize(el: HTMLTextAreaElement) {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }

  function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    onSend(trimmed, includeFrame && hasVideo);
    setInput('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  }

  function handleCopy(id: string, text: string) {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1500);
  }

  const filterCss = `brightness(${(1 + settings.brightness * 0.9).toFixed(3)}) contrast(${settings.contrast.toFixed(3)}) saturate(${settings.saturation.toFixed(3)}) sepia(${(settings.warmth > 0 ? settings.warmth * 0.28 : 0).toFixed(3)}) hue-rotate(${(settings.warmth < 0 ? settings.warmth * 16 : 0).toFixed(1)}deg)`;

  return (
    <div className="h-full flex flex-col bg-[#14161B] text-[#ECEFF4] relative">
      {/* Hidden inputs for Video (Long/Short), Photo, and Reference Video */}
      <input
        ref={videoInputRef}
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
        ref={photoInputRef}
        type="file"
        accept="image/*,.jpg,.jpeg,.png,.webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadPhoto(f);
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
          if (f) onMatchReferenceFile(f);
          e.target.value = '';
        }}
      />

      {/* Scrollable Chat Thread */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6" onClick={() => setMenuOpen(false)}>
        <div className="max-w-3xl mx-auto py-8 pb-10 space-y-7">
          {messages.length === 0 && !hasVideo ? (
            <div className="pt-6 sm:pt-12 space-y-8">
              <div className="text-center space-y-2.5">
                <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-[#F5F7FA]">
                  What are we editing today?
                </h1>
                <p className="text-sm text-[#98A2B3]">
                  Long & short videos · Camera · Photo-to-Video · Reference Style Match · HD Thumbnails
                </p>
              </div>

              {/* Primary Quick Media Buttons */}
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  disabled={busyUpload}
                  onClick={() => videoInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full bg-[#ECEFF4] text-[#0F1115] hover:bg-white disabled:opacity-50 transition-colors"
                >
                  {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  {uploading ? 'Uploading...' : 'Upload Video'}
                </button>
                <button
                  type="button"
                  disabled={busyUpload}
                  onClick={onOpenCamera}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full bg-[#22262F] text-[#E4E7EC] border border-[#313643] hover:bg-[#2A2F3B] disabled:opacity-50 transition-colors"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Camera
                </button>
                <button
                  type="button"
                  disabled={busyUpload}
                  onClick={() => photoInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full bg-[#22262F] text-[#E4E7EC] border border-[#313643] hover:bg-[#2A2F3B] disabled:opacity-50 transition-colors"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  Photo
                </button>
                <button
                  type="button"
                  disabled={busyUpload}
                  onClick={() => onLoadSample('cinema')}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full bg-transparent text-[#B4BCC9] border border-[#2C313D] hover:text-white hover:border-[#424959] disabled:opacity-50 transition-colors"
                >
                  {generatingSample ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Film className="w-3.5 h-3.5" />}
                  {generatingSample ? 'Preparing...' : 'Starter Clip'}
                </button>
              </div>

              {/* 4 Smart Action Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                {STARTER_CARDS.map((card) => (
                  <button
                    key={card.title}
                    type="button"
                    disabled={sending || busyUpload}
                    onClick={() => {
                      if (card.action === 'reference') refInputRef.current?.click();
                      else if (card.action === 'thumbnail') onOpenThumbnail();
                      else if (card.action === 'camera') onOpenCamera();
                      else if (card.prompt) onSend(card.prompt, false);
                    }}
                    className="text-left p-4 rounded-2xl bg-[#1A1D24] hover:bg-[#22262F] border border-[#292E3A] transition-colors space-y-1"
                  >
                    <p className="text-sm font-medium text-[#F1F3F7]">{card.title}</p>
                    <p className="text-xs text-[#8E98A8] leading-snug">{card.subtitle}</p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* Active Video Card pinned at top of thread */}
              {hasVideo && (
                <div className="rounded-2xl bg-[#1B1E26] border border-[#2A2F3B] p-3.5 flex flex-col sm:flex-row gap-4 items-center">
                  <div className="relative w-full sm:w-48 aspect-video rounded-xl overflow-hidden bg-black shrink-0 border border-[#2F3543]">
                    {effectivePreviewUrl && !videoLoadFailed ? (
                      <video
                        key={effectivePreviewUrl}
                        src={effectivePreviewUrl}
                        style={{ filter: filterCss }}
                        muted
                        playsInline
                        controls
                        preload="metadata"
                        onError={handlePreviewError}
                        className="w-full h-full object-cover"
                      />
                    ) : videoLoadFailed ? (
                      <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 px-2 text-center bg-[#12151C]">
                        <AlertCircle className="w-4 h-4 text-amber-400" />
                        <p className="text-[10px] text-[#C7CDD8] leading-tight">Preview unavailable</p>
                        <button
                          type="button"
                          onClick={() => videoInputRef.current?.click()}
                          className="text-[10px] font-medium text-[#60A5FA] hover:underline"
                        >
                          Upload again
                        </button>
                      </div>
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#8C96A8]">
                        <Loader2 className="w-4 h-4 animate-spin" />
                      </div>
                    )}
                    {uploading && uploadProgress && (
                      <div className="absolute inset-x-0 bottom-0 bg-black/75 px-2 py-1 text-[10px] font-mono tabular-nums text-white flex items-center justify-between">
                        <span>Uploading...</span>
                        <span>{uploadProgress.pct}%</span>
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0 space-y-2.5 w-full">
                    <div>
                      <p className="text-sm font-semibold text-[#F5F7FA] truncate">{project.title}</p>
                      <p className="text-xs text-[#98A2B3] font-mono tabular-nums">
                        {uploading && uploadProgress
                          ? `${uploadProgress.stage} · ${formatBytes(uploadProgress.totalBytes)}`
                          : `${settings.aspectRatio} · ${settings.quality} · ${formatTimecode(mediaMeta?.durationSec || project.durationSec)} · ${settings.presetName}`}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => videoInputRef.current?.click()}
                        disabled={busyUpload}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full bg-[#262B36] text-[#F1F3F7] hover:bg-[#313745] disabled:opacity-50 transition-colors"
                      >
                        <Upload className="w-3 h-3" />
                        Replace Video
                      </button>
                      <button
                        type="button"
                        onClick={() => refInputRef.current?.click()}
                        disabled={matchingReference || uploading}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full bg-[#262B36] text-[#F1F3F7] hover:bg-[#313745] disabled:opacity-50 transition-colors"
                      >
                        {matchingReference ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                        {matchingReference ? 'Matching...' : 'Match Reference'}
                      </button>
                      <button
                        type="button"
                        onClick={onOpenThumbnail}
                        disabled={uploading}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full bg-[#262B36] text-[#F1F3F7] hover:bg-[#313745] disabled:opacity-50 transition-colors"
                      >
                        <ImageIcon className="w-3 h-3" />
                        Thumbnail
                      </button>
                      <button
                        type="button"
                        onClick={onOpenStudio}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full bg-[#262B36] text-[#F1F3F7] hover:bg-[#313745] transition-colors"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Timeline
                      </button>
                      <button
                        type="button"
                        disabled={isExporting || uploading || !project.sourceFileId}
                        onClick={quota.canExport ? onStartExport : onOpenBilling}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full bg-[#ECEFF4] text-[#0F1115] hover:bg-white disabled:opacity-50 transition-colors"
                      >
                        {isExporting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                        {quota.canExport ? (isExporting ? 'Rendering...' : 'Export MP4') : 'Upgrade'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Messages */}
              {messages.map((msg) =>
                msg.role === 'user' ? (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[82%] rounded-3xl bg-[#262A33] text-[#F5F7FA] px-5 py-3 text-[15px] leading-relaxed whitespace-pre-wrap break-words">
                      {msg.text}
                    </div>
                  </div>
                ) : (
                  <div key={msg.id} className="flex items-start gap-4">
                    <div className="w-8 h-8 rounded-full bg-[#ECEFF4] text-[#111318] font-display font-bold text-sm flex items-center justify-center shrink-0 mt-0.5 select-none">
                      E
                    </div>
                    <div className="flex-1 min-w-0 space-y-3">
                      {msg.analyzedFrame && (
                        <p className="text-xs text-[#93C5FD]">Analyzed visual frames</p>
                      )}
                      <div className="text-[15px] text-[#E6EAF2] leading-7 whitespace-pre-wrap break-words">
                        {msg.text}
                      </div>

                      {msg.suggestedEdit && (
                        <div className="rounded-2xl bg-[#1B1F27] border border-[#2C3240] p-4 space-y-3 max-w-lg">
                          <div className="space-y-0.5">
                            <p className="text-sm font-medium text-[#F5F7FA]">
                              {msg.suggestedEdit.label}
                            </p>
                            <p className="text-xs font-mono tabular-nums text-[#98A2B3]">
                              {summarizeEdit(msg.suggestedEdit)}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={msg.applied}
                              onClick={() => onApplyEdit(msg.id, msg.suggestedEdit!, false)}
                              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full transition-colors ${
                                msg.applied
                                  ? 'bg-[#17281F] text-emerald-400 border border-emerald-800/50'
                                  : 'bg-[#ECEFF4] text-[#0F1115] hover:bg-white'
                              }`}
                            >
                              {msg.applied ? <Check className="w-3.5 h-3.5" /> : <SlidersHorizontal className="w-3.5 h-3.5" />}
                              {msg.applied ? 'Applied' : 'Apply Edit'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (!msg.applied) onApplyEdit(msg.id, msg.suggestedEdit!, true);
                                else onOpenStudio();
                              }}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full bg-[#262B36] text-[#E4E7EC] hover:bg-[#313745] transition-colors"
                            >
                              Open in Studio
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="flex items-center gap-2 text-[#8E98A8]">
                        <button
                          type="button"
                          onClick={() => handleCopy(msg.id, msg.text)}
                          aria-label="Copy response"
                          className="p-1.5 rounded-lg hover:bg-[#22262F] hover:text-white transition-colors inline-flex items-center gap-1 text-xs"
                        >
                          {copiedId === msg.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedId === msg.id && <span className="text-emerald-400">Copied</span>}
                        </button>
                      </div>
                    </div>
                  </div>
                )
              )}

              {/* Export Job Status */}
              {activeJob && (
                <div className="flex items-start gap-4">
                  <div className="w-8 h-8 rounded-full bg-[#1E2534] text-[#60A5FA] flex items-center justify-center shrink-0">
                    {activeJob.status === 'completed' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    ) : activeJob.status === 'failed' ? (
                      <AlertCircle className="w-4 h-4 text-rose-400" />
                    ) : (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    )}
                  </div>
                  <div className="flex-1 rounded-2xl bg-[#1B1F27] border border-[#2C3240] p-4 space-y-2.5 max-w-lg">
                    <p className="text-sm font-medium text-[#F5F7FA]">
                      {activeJob.status === 'completed'
                        ? `MP4 Export Ready · ${formatBytes(activeJob.outputBytes || 0)}`
                        : activeJob.status === 'failed'
                          ? 'Render Failed'
                          : `${activeJob.stage || 'Rendering video...'} (${activeJob.progressPct}%)`}
                    </p>
                    {(activeJob.status === 'queued' || activeJob.status === 'processing') && (
                      <div className="h-1.5 w-full bg-[#262C39] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#3A82F6] transition-all duration-300"
                          style={{ width: `${Math.max(5, activeJob.progressPct)}%` }}
                        />
                      </div>
                    )}
                    {activeJob.status === 'failed' && activeJob.errorMessage && (
                      <p className="text-xs text-rose-300">{activeJob.errorMessage}</p>
                    )}
                    {activeJob.status === 'completed' && exportUrl && (
                      <a
                        href={exportUrl}
                        download
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-full bg-emerald-500 text-black hover:bg-emerald-400 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download Verified MP4
                      </a>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {(uploading || matchingReference) && uploadProgress && (
            <div className="rounded-2xl bg-[#1A202C] border border-[#2F3B52] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-2 text-[#E6EAF2] font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#60A5FA]" />
                  {uploadProgress.stage}
                </span>
                <span className="font-mono tabular-nums text-[#98A2B3]">
                  {uploadProgress.pct}% · {formatBytes(uploadProgress.loadedBytes)} / {formatBytes(uploadProgress.totalBytes)}
                </span>
              </div>
              <div className="h-1.5 w-full bg-[#262E3D] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#3A82F6] transition-all duration-200"
                  style={{ width: `${Math.max(3, uploadProgress.pct)}%` }}
                />
              </div>
            </div>
          )}

          {(sending || matchingReference) && (
            <div className="flex items-start gap-4">
              <div className="w-8 h-8 rounded-full bg-[#ECEFF4] text-[#111318] font-display font-bold text-sm flex items-center justify-center shrink-0">
                E
              </div>
              <div className="flex items-center gap-2 text-sm text-[#98A2B3] pt-1">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>
                  {matchingReference ? 'Analyzing reference video color & framing with FFmpeg + Gemini...' : 'Thinking...'}
                </span>
              </div>
            </div>
          )}

          {(error || uploadError) && (
            <div className="rounded-xl bg-rose-950/40 border border-rose-800/60 px-4 py-3 text-xs text-rose-300 flex items-center justify-between gap-3">
              <span className="break-words">{uploadError || error}</span>
              <button
                type="button"
                onClick={() => {
                  if (uploadError) videoInputRef.current?.click();
                  else onSend('Help me retry my last editing request.', false);
                }}
                className="inline-flex items-center gap-1 text-rose-200 hover:text-white shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                {uploadError ? 'Upload Again' : 'Retry'}
              </button>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Signature ChatGPT Floating Composer Pill with `+` Media Menu */}
      <div className="px-4 sm:px-6 pb-4 pt-2 shrink-0 bg-gradient-to-t from-[#14161B] via-[#14161B] to-transparent">
        <div className="max-w-3xl mx-auto relative">
          {/* Pop-up Attach Menu */}
          {menuOpen && (
            <div className="absolute bottom-full left-0 mb-2 w-72 rounded-2xl bg-[#1F232D] border border-[#323846] shadow-2xl p-1.5 z-30">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  videoInputRef.current?.click();
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-left rounded-xl hover:bg-[#2A2F3D] transition-colors"
              >
                <Upload className="w-4 h-4 text-[#ECEFF4] shrink-0" />
                <div>
                  <p className="text-xs font-medium text-[#F5F7FA]">Upload Video (Long / Short)</p>
                  <p className="text-[11px] text-[#8E98A8]">MP4, MOV, WebM, MKV, AVI — no fixed size limit</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenCamera();
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-left rounded-xl hover:bg-[#2A2F3D] transition-colors"
              >
                <Camera className="w-4 h-4 text-[#ECEFF4] shrink-0" />
                <div>
                  <p className="text-xs font-medium text-[#F5F7FA]">Camera Capture</p>
                  <p className="text-[11px] text-[#8E98A8]">Record video or snap photo directly</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  photoInputRef.current?.click();
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-left rounded-xl hover:bg-[#2A2F3D] transition-colors"
              >
                <ImageIcon className="w-4 h-4 text-[#ECEFF4] shrink-0" />
                <div>
                  <p className="text-xs font-medium text-[#F5F7FA]">Upload Photo to Video</p>
                  <p className="text-[11px] text-[#8E98A8]">Convert JPG/PNG/WebP to cinema clip</p>
                </div>
              </button>

              <div className="my-1 border-t border-[#2D3342]" />

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  refInputRef.current?.click();
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-left rounded-xl hover:bg-[#2A2F3D] transition-colors"
              >
                <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                <div>
                  <p className="text-xs font-medium text-[#F5F7FA]">Reference Video Style Match</p>
                  <p className="text-[11px] text-[#8E98A8]">Match color, look & aspect to sample</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenThumbnail();
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-left rounded-xl hover:bg-[#2A2F3D] transition-colors"
              >
                <Film className="w-4 h-4 text-[#60A5FA] shrink-0" />
                <div>
                  <p className="text-xs font-medium text-[#F5F7FA]">Generate HD Thumbnail</p>
                  <p className="text-[11px] text-[#8E98A8]">Frame picker + AI viral titles + PNG</p>
                </div>
              </button>
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="rounded-[28px] bg-[#1F222A] border border-[#303542] focus-within:border-[#4A5265] px-3 py-2.5 shadow-lg shadow-black/20 flex flex-col gap-2"
          >
            <textarea
              ref={textareaRef}
              value={input}
              rows={1}
              onChange={(e) => {
                setInput(e.target.value);
                autoResize(e.target);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder="Message EDITRA AI — upload long/short video, camera, photo, or reference..."
              className="w-full resize-none bg-transparent px-2 pt-1 text-[15px] text-[#F5F7FA] placeholder:text-[#8E98A8] focus:outline-none max-h-40"
            />

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busyUpload}
                  onClick={() => setMenuOpen((v) => !v)}
                  title="Add video, camera, photo, or reference"
                  className="h-8 w-8 rounded-full bg-[#2B303C] hover:bg-[#363C4B] text-[#ECEFF4] flex items-center justify-center transition-colors shrink-0"
                  aria-label="Add media"
                >
                  {busyUpload ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                </button>

                <button
                  type="button"
                  onClick={onOpenThumbnail}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-full text-[#C7CDD8] hover:bg-[#2B303C] hover:text-white transition-colors"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Thumbnail</span>
                </button>

                {hasVideo && (
                  <button
                    type="button"
                    onClick={() => setIncludeFrame((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-full transition-colors ${
                      includeFrame
                        ? 'bg-[#26344C] text-[#93C5FD]'
                        : 'text-[#C7CDD8] hover:bg-[#2B303C] hover:text-white'
                    }`}
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{includeFrame ? 'Frame On' : 'Frame'}</span>
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={sending || !input.trim()}
                aria-label="Send message"
                className="h-8 w-8 rounded-full bg-[#ECEFF4] text-[#0F1115] hover:bg-white disabled:bg-[#343946] disabled:text-[#6E7787] flex items-center justify-center transition-colors shrink-0"
              >
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowUp className="w-4 h-4 stroke-[2.5]" />}
              </button>
            </div>
          </form>
        </div>

        <p className="max-w-3xl mx-auto text-center text-[11px] text-[#7D8798] mt-2 font-mono tabular-nums">
          {quota.plan === 'free' ? `${quota.remaining}/${quota.limit} free exports left` : `${quota.plan.toUpperCase()} plan`}
          {' · '}
          {chatQuota.remaining}/{chatQuota.limit} chat turns left today
          {' · '}
          Any video size supported
        </p>
      </div>
    </div>
  );
}
