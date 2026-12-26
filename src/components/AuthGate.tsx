import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { Film, ArrowRight, ShieldCheck, Sliders, MessageSquare } from 'lucide-react';
import { auth, googleProvider } from '../firebase';

const HERO_IMG = '/src/assets/images/studio_hero_editor_1798261388127.jpg';

export function AuthGate({ onOpenPrivacy }: { onOpenPrivacy: () => void }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleGoogleSignIn() {
    setError('');
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in was cancelled or blocked.';
      setError(msg.replace('Firebase: ', ''));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0D12] text-[#F1F3F7] flex flex-col">
      {/* Top Bar Contract: 3 zones */}
      <header className="flex items-center justify-between gap-8 px-6 lg:px-12 h-16 border-b border-[#1C222E] shrink-0">
        <span className="text-lg font-bold tracking-tight font-display whitespace-nowrap shrink-0">
          EDITRA AI
        </span>
        <nav className="hidden md:flex items-center gap-8 text-sm text-[#8C96A8]">
          <a href="#capabilities" className="hover:text-[#F1F3F7] transition-colors whitespace-nowrap shrink-0">
            Capabilities
          </a>
          <a href="#pipeline" className="hover:text-[#F1F3F7] transition-colors whitespace-nowrap shrink-0">
            Rendering
          </a>
          <button
            type="button"
            onClick={onOpenPrivacy}
            className="hover:text-[#F1F3F7] transition-colors whitespace-nowrap shrink-0"
          >
            Privacy
          </button>
        </nav>
        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={loading}
          className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#3A82F6] text-white hover:bg-[#2F6FE0] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
        >
          {loading ? 'Signing in...' : 'Sign in with Google'}
        </button>
      </header>

      {/* Main Split Hero */}
      <main className="flex-1 flex flex-col justify-center max-w-[1360px] w-full mx-auto px-6 lg:px-12 py-12 lg:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <p className="text-xs font-medium tracking-wide text-[#8C96A8]">
              Your Video · Your Vision · AI Perfection
            </p>
            <h1 className="text-4xl lg:text-5xl font-semibold tracking-tight leading-[1.1] text-[#F1F3F7] [text-wrap:balance]">
              Professional AI video editing with real FFmpeg rendering.
            </h1>
            <p className="text-base text-[#9AA4B5] leading-relaxed max-w-xl">
              Upload footage, direct edits through the built-in Gemini chatbot in English or Hinglish, inspect real audio waveforms, compare before and after, and export verified MP4 masters in 16:9, 9:16, or 1:1.
            </p>

            <div className="pt-2 flex flex-col sm:flex-row sm:items-center gap-4">
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={loading}
                className="inline-flex items-center justify-center gap-2.5 px-6 py-3 text-sm font-semibold rounded-lg bg-[#3A82F6] text-white hover:bg-[#2F6FE0] disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                {loading ? 'Connecting account...' : 'Open Editing Studio'}
                <ArrowRight className="w-4 h-4" />
              </button>
              <span className="text-xs text-[#8C96A8]">
                Includes 5 free completed exports per account
              </span>
            </div>

            {error && (
              <p className="text-sm text-rose-400 bg-rose-950/40 border border-rose-800/60 rounded-lg px-4 py-2.5">
                {error}
              </p>
            )}
          </div>

          <div className="lg:col-span-6">
            <div className="relative h-full min-h-[300px] lg:min-h-[420px] rounded-xl overflow-hidden border border-[#232A38] bg-[#13161F]">
              <img
                src={HERO_IMG}
                alt="Minimalist film color grading and video editing studio desk"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0B0D12]/80 via-[#0B0D12]/10 to-transparent" />
              <div className="absolute bottom-5 left-5 right-5 flex items-end justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-[#F1F3F7]">Calibrated Studio Pipeline</p>
                  <p className="text-xs text-[#C5CCD8]">
                    H.264 MP4 output · 720p, 1080p, 4K · Audio waveform & before/after
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Full-width 3-column capability row */}
        <section id="capabilities" className="mt-16 pt-10 border-t border-[#1C222E] grid grid-cols-1 md:grid-cols-3 gap-8">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-[#F1F3F7]">
              <MessageSquare className="w-4 h-4 text-[#3A82F6]" />
              <h2 className="text-sm font-semibold">Gemini Editing Chatbot</h2>
            </div>
            <p className="text-sm text-[#8C96A8] leading-relaxed">
              Ask for cinematic color grades, pacing changes, Reels framing, or frame-by-frame critique and apply suggested edits with one click.
            </p>
          </div>
          <div id="pipeline" className="space-y-2">
            <div className="flex items-center gap-2 text-[#F1F3F7]">
              <Sliders className="w-4 h-4 text-[#3A82F6]" />
              <h2 className="text-sm font-semibold">Real Backend FFmpeg Engine</h2>
            </div>
            <p className="text-sm text-[#8C96A8] leading-relaxed">
              Every export renders an actual verified MP4 file on the server with progress tracking, aspect ratio conversion, and audio cleanup.
            </p>
          </div>
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-[#F1F3F7]">
              <ShieldCheck className="w-4 h-4 text-[#3A82F6]" />
              <h2 className="text-sm font-semibold">Private Storage & Trial Guard</h2>
            </div>
            <p className="text-sm text-[#8C96A8] leading-relaxed">
              Uploaded clips stay isolated to your account with server-enforced export quotas, project deletion controls, and role-based admin oversight.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#1C222E] px-6 lg:px-12 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#7B8597]">
        <div className="flex items-center gap-2">
          <Film className="w-3.5 h-3.5" />
          <span>EDITRA AI · Private cloud-ready video studio</span>
        </div>
        <button
          type="button"
          onClick={onOpenPrivacy}
          className="hover:text-[#F1F3F7] transition-colors"
        >
          Privacy Policy & Terms
        </button>
      </footer>
    </div>
  );
}
