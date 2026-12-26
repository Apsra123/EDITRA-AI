import React from 'react';
import { CheckCircle2, KeyRound, ShieldCheck, ArrowLeft } from 'lucide-react';
import type { IntegrationItem } from '../types';

export function ArchitectureView({ integrations }: { integrations: IntegrationItem[] }) {
  const live = integrations.filter((i) => i.status === 'live' || i.status === 'configured');
  const pending = integrations.filter((i) => i.status !== 'live' && i.status !== 'configured');

  return (
    <div className="h-full overflow-y-auto bg-[#0B0D12] p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F1F3F7]">
            System Capabilities & Integrations
          </h1>
          <p className="text-sm text-[#8C96A8] mt-1">
            Transparent separation between features live right now versus modular services awaiting external API credentials or paid tiers.
          </p>
        </div>

        <section className="space-y-4">
          <h2 className="text-sm font-semibold text-emerald-400">Implemented & Live Now</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {live.map((item) => (
              <div key={item.id} className="bg-[#10131B] border border-[#1E2433] rounded-xl p-5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 text-[#F1F3F7]">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <h3 className="text-sm font-semibold">{item.name}</h3>
                  </div>
                  <span className="text-[11px] text-[#8C96A8] shrink-0">{item.category}</span>
                </div>
                <p className="text-xs text-[#9AA4B5] leading-relaxed">{item.description}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-4">
          <h2 className="text-sm font-semibold text-amber-300">
            Modular Interfaces Requiring External API Credentials
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {pending.map((item) => (
              <div key={item.id} className="bg-[#10131B] border border-[#1E2433] rounded-xl p-5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 text-[#F1F3F7]">
                    <KeyRound className="w-4 h-4 text-amber-400 shrink-0" />
                    <h3 className="text-sm font-semibold">{item.name}</h3>
                  </div>
                  <span className="text-[11px] text-[#8C96A8] shrink-0">{item.category}</span>
                </div>
                <p className="text-xs text-[#9AA4B5] leading-relaxed">{item.description}</p>
                {item.requiredEnv && (
                  <p className="text-[11px] font-mono text-[#7B8597] pt-1">
                    Required config: {item.requiredEnv}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

export function PrivacyView({ onBack }: { onBack?: () => void }) {
  return (
    <div className="h-full overflow-y-auto bg-[#0B0D12] p-6 lg:p-8 text-[#E6EBF5]">
      <div className="max-w-3xl mx-auto space-y-6">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#8C96A8] hover:text-white"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back
          </button>
        )}
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-5 h-5 text-[#3A82F6]" />
          <h1 className="text-2xl font-semibold tracking-tight">Privacy Policy & Terms of Use</h1>
        </div>

        <div className="space-y-5 text-sm text-[#9AA4B5] leading-relaxed">
          <section className="space-y-2 border-t border-[#1E2433] pt-5">
            <h2 className="text-base font-semibold text-[#F1F3F7]">1. Private Video Storage by Default</h2>
            <p>
              Uploaded source footage, reference videos, and rendered MP4 exports are stored privately in an account-isolated directory and streamed strictly through verified Firebase Auth checks. Other users cannot view, stream, or download your media.
            </p>
          </section>

          <section className="space-y-2 border-t border-[#1E2433] pt-5">
            <h2 className="text-base font-semibold text-[#F1F3F7]">2. No Model Training Without Explicit Permission</h2>
            <p>
              EDITRA AI never uses your uploaded videos, frames, audio tracks, or editing prompts to train foundation models without your explicit opt-in consent. Single-turn Gemini chatbot requests are submitted with server-side retention disabled.
            </p>
          </section>

          <section className="space-y-2 border-t border-[#1E2433] pt-5">
            <h2 className="text-base font-semibold text-[#F1F3F7]">3. Deletion & Account Rights</h2>
            <p>
              Deleting a project from My Projects removes its metadata from Firestore and permanently deletes associated source, reference, and rendered video files from server storage.
            </p>
          </section>

          <section className="space-y-2 border-t border-[#1E2433] pt-5">
            <h2 className="text-base font-semibold text-[#F1F3F7]">4. Free Trial & Transparent Billing</h2>
            <p>
              Each verified account receives 5 free completed video exports. Server-side anti-abuse controls prevent duplicate trial creation. You are never billed automatically; upgrade requests require explicit user confirmation.
            </p>
          </section>

          <section className="space-y-2 border-t border-[#1E2433] pt-5">
            <h2 className="text-base font-semibold text-[#F1F3F7]">5. API Key & Security Safeguards</h2>
            <p>
              All AI and rendering credentials stay strictly on the backend server. Administrator actions require verified role-based authorization on both the API server and Firestore security rules.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
