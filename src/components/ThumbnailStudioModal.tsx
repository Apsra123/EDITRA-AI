import React, { useEffect, useRef, useState } from 'react';
import { X, Download, Image as ImageIcon, Loader2, Upload, Wand2 } from 'lucide-react';
import { fetchThumbnailCopy, fetchThumbnailFrames } from '../lib/api';
import type { AspectRatio, EditSettings } from '../types';

interface ThumbnailStudioModalProps {
  sourceFileId?: string;
  projectTitle: string;
  settings: EditSettings;
  onClose: () => void;
  onApplyCover?: (dataUrl: string) => void;
}

const ACCENTS = ['#F59E0B', '#3A82F6', '#EF4444', '#10B981', '#F8FAFC'];

export function ThumbnailStudioModal({
  sourceFileId,
  projectTitle,
  settings,
  onClose,
  onApplyCover,
}: ThumbnailStudioModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const [frames, setFrames] = useState<Array<{ timestampSec: number; dataUrl: string }>>([]);
  const [selectedFrame, setSelectedFrame] = useState<string>('');
  const [selectedTs, setSelectedTs] = useState(0.5);
  const [loadingFrames, setLoadingFrames] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [error, setError] = useState('');

  const [ratio, setRatio] = useState<AspectRatio>('16:9');
  const [headline, setHeadline] = useState((projectTitle || 'CINEMATIC CUT').toUpperCase().slice(0, 32));
  const [subtitle, setSubtitle] = useState('EDITRA AI MASTER');
  const [accentColor, setAccentColor] = useState('#F59E0B');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [darken, setDarken] = useState(0.42);
  const [fontScale, setFontScale] = useState(1.0);

  useEffect(() => {
    if (!sourceFileId) return;
    let cancelled = false;
    setLoadingFrames(true);
    setError('');
    fetchThumbnailFrames(sourceFileId)
      .then((res) => {
        if (cancelled) return;
        setFrames(res.frames);
        if (res.frames[0]) {
          setSelectedFrame(res.frames[0].dataUrl);
          setSelectedTs(res.frames[0].timestampSec);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not extract frames.');
      })
      .finally(() => {
        if (!cancelled) setLoadingFrames(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sourceFileId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = ratio === '9:16' ? 720 : 1280;
    const height = ratio === '9:16' ? 1280 : ratio === '1:1' ? 1280 : 720;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const drawOverlay = () => {
      // Measured dark contrast scrim
      const grad = ctx.createLinearGradient(0, height * 0.28, 0, height);
      grad.addColorStop(0, `rgba(10,12,18,${(darken * 0.2).toFixed(2)})`);
      grad.addColorStop(1, `rgba(10,12,18,${Math.min(0.92, darken + 0.35).toFixed(2)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Clean accent rule bar
      const pad = Math.round(width * 0.06);
      const bottomY = height - pad;

      // Subtitle
      if (subtitle.trim()) {
        const subSize = Math.round((ratio === '9:16' ? 32 : 34) * fontScale);
        ctx.font = `600 ${subSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillStyle = accentColor;
        ctx.fillText(subtitle.trim().toUpperCase(), pad, bottomY - Math.round((ratio === '9:16' ? 132 : 124) * fontScale));
      }

      // Main Headline with wrap (max 2 lines)
      const headSize = Math.round((ratio === '9:16' ? 76 : 92) * fontScale);
      ctx.font = `700 ${headSize}px "Outfit", system-ui, sans-serif`;
      ctx.fillStyle = '#FFFFFF';
      ctx.shadowColor = 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;

      const words = headline.trim().split(/\s+/).filter(Boolean);
      const maxWidth = width - pad * 2;
      const lines: string[] = [];
      let current = '';
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        if (ctx.measureText(test).width > maxWidth && current) {
          lines.push(current);
          current = word;
        } else {
          current = test;
        }
      }
      if (current) lines.push(current);
      const finalLines = lines.slice(-2);
      finalLines.forEach((line, idx) => {
        const y = bottomY - (finalLines.length - 1 - idx) * Math.round(headSize * 1.06);
        ctx.fillText(line, pad, y);
      });
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
    };

    if (!selectedFrame) {
      ctx.fillStyle = '#14171F';
      ctx.fillRect(0, 0, width, height);
      drawOverlay();
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      ctx.save();
      const b = 1 + settings.brightness * 0.9;
      ctx.filter = `brightness(${b.toFixed(3)}) contrast(${settings.contrast.toFixed(3)}) saturate(${settings.saturation.toFixed(3)})`;
      // Cover-crop onto canvas
      const imgRatio = img.width / img.height;
      const canvasRatio = width / height;
      let sx = 0;
      let sy = 0;
      let sw = img.width;
      let sh = img.height;
      if (imgRatio > canvasRatio) {
        sw = img.height * canvasRatio;
        sx = (img.width - sw) / 2;
      } else {
        sh = img.width / canvasRatio;
        sy = (img.height - sh) / 2;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);
      ctx.restore();
      drawOverlay();
    };
    img.src = selectedFrame;
  }, [selectedFrame, ratio, headline, subtitle, accentColor, darken, fontScale, settings.brightness, settings.contrast, settings.saturation]);

  function handleUploadCustomPhoto(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSelectedFrame(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSuggestHeadlines() {
    setAiLoading(true);
    setError('');
    try {
      const res = await fetchThumbnailCopy({
        fileId: sourceFileId,
        title: projectTitle,
        style: ratio === '9:16' ? 'Vertical Reel Cover' : 'YouTube Cinema Thumbnail',
        timestampSec: selectedTs,
      });
      setSuggestions(res.headlines);
      if (res.headlines[0]) setHeadline(res.headlines[0]);
      setSubtitle(res.subtitle);
      setAccentColor(res.accentColor);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI title suggestion failed.');
    } finally {
      setAiLoading(false);
    }
  }

  function handleDownloadPng() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${(projectTitle || 'editra_thumbnail').replace(/[^a-zA-Z0-9_-]/g, '_')}_${ratio.replace(':', 'x')}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (onApplyCover) onApplyCover(dataUrl);
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="w-full max-w-5xl max-h-[92vh] bg-[#14161B] border border-[#2A2F3B] rounded-2xl overflow-hidden flex flex-col">
        <div className="px-5 h-13 border-b border-[#232834] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F5F7FA]">
            <ImageIcon className="w-4 h-4 text-[#ECEFF4]" />
            <span>HD Thumbnail Generator</span>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 text-[#98A2B3] hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 min-h-0">
          {/* Preview Canvas */}
          <div className="lg:col-span-7 p-5 bg-[#0D0F13] flex flex-col items-center justify-center gap-4">
            <div className="w-full flex items-center justify-center">
              <canvas
                ref={canvasRef}
                className={`rounded-xl border border-[#2A2F3B] shadow-2xl max-h-[420px] w-auto max-w-full ${
                  ratio === '9:16' ? 'aspect-[9/16]' : ratio === '1:1' ? 'aspect-square' : 'aspect-video'
                }`}
              />
            </div>

            {/* Extracted frames strip */}
            <div className="w-full space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#98A2B3]">Source Frame</span>
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 text-xs text-[#ECEFF4] hover:underline"
                >
                  <Upload className="w-3 h-3" />
                  Upload Photo
                </button>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadCustomPhoto(f);
                    e.target.value = '';
                  }}
                />
              </div>

              {loadingFrames ? (
                <div className="flex items-center gap-2 text-xs text-[#98A2B3]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Extracting HD frames via FFmpeg...
                </div>
              ) : frames.length > 0 ? (
                <div className="grid grid-cols-3 gap-2">
                  {frames.map((fr) => (
                    <button
                      key={fr.timestampSec}
                      type="button"
                      onClick={() => {
                        setSelectedFrame(fr.dataUrl);
                        setSelectedTs(fr.timestampSec);
                      }}
                      className={`relative aspect-video rounded-lg overflow-hidden border transition-colors ${
                        selectedFrame === fr.dataUrl ? 'border-[#ECEFF4]' : 'border-[#262C38] opacity-70 hover:opacity-100'
                      }`}
                    >
                      <img src={fr.dataUrl} alt={`Frame at ${fr.timestampSec}s`} className="w-full h-full object-cover" />
                      <span className="absolute bottom-1 right-1 text-[10px] font-mono bg-black/70 text-white px-1.5 rounded">
                        {fr.timestampSec}s
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#7D8798]">Upload a photo above or load a video to pick a frame.</p>
              )}
            </div>
          </div>

          {/* Controls */}
          <div className="lg:col-span-5 p-5 space-y-4 border-t lg:border-t-0 lg:border-l border-[#232834]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#F5F7FA]">Format</span>
              <div className="flex gap-1.5">
                {(['16:9', '9:16', '1:1'] as AspectRatio[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRatio(r)}
                    className={`px-2.5 py-1 text-xs font-mono rounded-md border ${
                      ratio === r ? 'bg-[#ECEFF4] text-[#0F1115] border-[#ECEFF4]' : 'border-[#2A2F3B] text-[#98A2B3]'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              disabled={aiLoading}
              onClick={() => void handleSuggestHeadlines()}
              className="w-full inline-flex items-center justify-center gap-2 py-2 text-xs font-medium rounded-full bg-[#222733] hover:bg-[#2C3343] text-[#F5F7FA] border border-[#31384A] disabled:opacity-50"
            >
              {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
              {aiLoading ? 'Analyzing frame...' : 'AI Suggest Viral Headlines'}
            </button>

            {suggestions.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setHeadline(s)}
                    className="text-[11px] px-2.5 py-1 rounded-full bg-[#1C2028] border border-[#2F3543] text-[#E4E7EC] hover:border-[#ECEFF4]"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}

            <label className="block space-y-1">
              <span className="text-xs text-[#98A2B3]">Main Headline</span>
              <input
                type="text"
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                className="w-full bg-[#1C2028] border border-[#2E3442] focus:border-[#ECEFF4] focus:outline-none rounded-lg px-3 py-2 text-sm text-white"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs text-[#98A2B3]">Subtitle / Kicker</span>
              <input
                type="text"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                className="w-full bg-[#1C2028] border border-[#2E3442] focus:border-[#ECEFF4] focus:outline-none rounded-lg px-3 py-2 text-xs text-white"
              />
            </label>

            <div className="space-y-1.5">
              <span className="text-xs text-[#98A2B3]">Accent Color</span>
              <div className="flex gap-2">
                {ACCENTS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAccentColor(c)}
                    className={`w-7 h-7 rounded-full border-2 ${accentColor === c ? 'border-white scale-110' : 'border-transparent'}`}
                    style={{ backgroundColor: c }}
                    aria-label={`Select accent ${c}`}
                  />
                ))}
              </div>
            </div>

            <label className="block space-y-1">
              <div className="flex justify-between text-xs text-[#98A2B3]">
                <span>Text Size</span>
                <span className="font-mono">{Math.round(fontScale * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.65}
                max={1.35}
                step={0.05}
                value={fontScale}
                onChange={(e) => setFontScale(Number(e.target.value))}
                className="studio-slider"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-xs text-[#98A2B3]">
                <span>Scrim Contrast</span>
                <span className="font-mono">{Math.round(darken * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.1}
                max={0.8}
                step={0.05}
                value={darken}
                onChange={(e) => setDarken(Number(e.target.value))}
                className="studio-slider"
              />
            </label>

            {error && <p className="text-xs text-rose-400">{error}</p>}

            <button
              type="button"
              onClick={handleDownloadPng}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold rounded-full bg-[#ECEFF4] text-[#0F1115] hover:bg-white transition-colors"
            >
              <Download className="w-4 h-4" />
              Download HD Thumbnail PNG
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
