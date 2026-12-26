import React, { useEffect, useRef, useState } from 'react';
import {
  Send,
  Camera,
  Check,
  Loader2,
  X,
  MessageSquare,
  SlidersHorizontal,
} from 'lucide-react';
import type { ChatItem, ChatQuotaSummary, EditSettings, SuggestedEdit } from '../types';

interface ChatbotPanelProps {
  messages: ChatItem[];
  sending: boolean;
  error: string;
  chatQuota: ChatQuotaSummary;
  hasVideo: boolean;
  onSend: (text: string, analyzeFrame: boolean) => void;
  onApplyEdit: (messageId: string, edit: SuggestedEdit) => void;
  onCloseMobile?: () => void;
  editSettings: EditSettings;
}

const QUICK_PROMPTS = [
  'Make it a cinematic 9:16 Reel with warm highlights',
  'Isko moody documentary grade aur subtle vignette do',
  'Clean background audio and fade in/out smoothly',
  'Analyze this frame lighting and suggest natural skin-safe edits',
];

function summarizeEdit(edit: SuggestedEdit): string {
  const parts: string[] = [];
  if (edit.aspectRatio) parts.push(edit.aspectRatio);
  if (edit.quality) parts.push(edit.quality);
  if (edit.contrast !== undefined) parts.push(`contrast ${edit.contrast.toFixed(2)}`);
  if (edit.warmth !== undefined) parts.push(`warmth ${edit.warmth > 0 ? '+' : ''}${edit.warmth.toFixed(2)}`);
  if (edit.saturation !== undefined) parts.push(`sat ${edit.saturation.toFixed(2)}`);
  if (edit.brightness !== undefined) parts.push(`bright ${edit.brightness > 0 ? '+' : ''}${edit.brightness.toFixed(2)}`);
  if (edit.speed !== undefined) parts.push(`${edit.speed.toFixed(2)}x speed`);
  if (edit.vignette !== undefined && edit.vignette > 0) parts.push(`vignette ${Math.round(edit.vignette * 100)}%`);
  if (edit.denoiseAudio) parts.push('audio cleanup');
  if (edit.trimStart !== undefined || edit.trimEnd !== undefined) {
    parts.push(`trim ${edit.trimStart ?? 0}s-${edit.trimEnd ?? 'end'}s`);
  }
  return parts.join(' · ') || 'Studio adjustments';
}

export function ChatbotPanel({
  messages,
  sending,
  error,
  chatQuota,
  hasVideo,
  onSend,
  onApplyEdit,
  onCloseMobile,
}: ChatbotPanelProps) {
  const [input, setInput] = useState('');
  const [includeFrame, setIncludeFrame] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    onSend(trimmed, includeFrame && hasVideo);
    setInput('');
  }

  return (
    <aside className="flex flex-col h-full bg-[#10131B] border-l border-[#1E2433]">
      {/* Header */}
      <div className="px-4 h-12 border-b border-[#1E2433] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 text-[#3A82F6] shrink-0" />
          <span className="text-sm font-semibold text-[#F1F3F7] truncate">EDITRA Assistant</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] font-mono tabular-nums text-[#8C96A8]">
            {chatQuota.remaining}/{chatQuota.limit} left
          </span>
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close chatbot"
              className="p-1 text-[#8C96A8] hover:text-[#F1F3F7] lg:hidden"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Conversation list */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {messages.length === 0 ? (
          <div className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <p className="text-sm font-medium text-[#F1F3F7]">Direct your edit in plain language</p>
              <p className="text-xs text-[#8C96A8] leading-relaxed">
                Ask in English or Hinglish. I can critique your video frame, keep skin tones natural, and suggest real FFmpeg adjustments you apply in one click.
              </p>
            </div>
            <div className="space-y-2">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={sending}
                  onClick={() => onSend(prompt, prompt.toLowerCase().includes('frame') && hasVideo)}
                  className="w-full text-left text-xs text-[#C5CCD8] bg-[#161B26] hover:bg-[#1C2332] border border-[#232A38] rounded-lg px-3 py-2.5 transition-colors leading-snug"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col gap-1.5 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-[13px] leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-[#3A82F6] text-white'
                    : 'bg-[#161B26] text-[#E6EBF5] border border-[#232A38]'
                }`}
              >
                {msg.analyzedFrame && (
                  <p className="text-[11px] text-[#93C5FD] mb-1">Analyzed active video frame</p>
                )}
                <p className="whitespace-pre-wrap break-words">{msg.text}</p>
              </div>

              {msg.role === 'assistant' && msg.suggestedEdit && (
                <div className="w-[92%] bg-[#131823] border border-[#263147] rounded-lg p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#F1F3F7] truncate">
                        {msg.suggestedEdit.label}
                      </p>
                      <p className="text-[11px] text-[#8C96A8] font-mono tabular-nums mt-0.5">
                        {summarizeEdit(msg.suggestedEdit)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={msg.applied}
                    onClick={() => onApplyEdit(msg.id, msg.suggestedEdit!)}
                    className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      msg.applied
                        ? 'bg-[#1C2A22] text-emerald-400 border border-emerald-800/50 cursor-default'
                        : 'bg-[#3A82F6] text-white hover:bg-[#2F6FE0]'
                    }`}
                  >
                    {msg.applied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Applied to timeline
                      </>
                    ) : (
                      <>
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        Apply edit to project
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          ))
        )}

        {sending && (
          <div className="flex items-center gap-2 text-xs text-[#8C96A8] px-1">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3A82F6]" />
            <span>EDITRA Assistant is analyzing...</span>
          </div>
        )}
        {error && (
          <p className="text-xs text-rose-400 bg-rose-950/40 border border-rose-800/60 rounded-lg px-3 py-2">
            {error}
          </p>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input box */}
      <form onSubmit={handleSubmit} className="p-3 border-t border-[#1E2433] space-y-2 shrink-0">
        {hasVideo && (
          <button
            type="button"
            onClick={() => setIncludeFrame((v) => !v)}
            className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-md border transition-colors ${
              includeFrame
                ? 'bg-[#1B2B44] border-[#3A82F6]/60 text-[#93C5FD]'
                : 'bg-[#161B26] border-[#232A38] text-[#8C96A8] hover:text-[#F1F3F7]'
            }`}
          >
            <Camera className="w-3 h-3" />
            {includeFrame ? 'Frame attached for critique' : 'Attach current frame'}
          </button>
        )}

        <div className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit(e);
              }
            }}
            rows={2}
            placeholder="Describe an edit (e.g. warm 9:16 reel, boost contrast)..."
            className="flex-1 resize-none bg-[#161B26] border border-[#232A38] focus:border-[#3A82F6] focus:outline-none rounded-lg px-3 py-2 text-xs text-[#F1F3F7] placeholder:text-[#667085]"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            aria-label="Send message"
            className="h-9 w-9 shrink-0 rounded-lg bg-[#3A82F6] text-white hover:bg-[#2F6FE0] disabled:opacity-40 flex items-center justify-center transition-colors"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </form>
    </aside>
  );
}
