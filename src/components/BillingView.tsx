import React, { useState } from 'react';
import { CheckCircle2, Info, ShieldCheck } from 'lucide-react';
import type { ChatQuotaSummary, PlanId, PlatformLimits, QuotaSummary } from '../types';

interface BillingViewProps {
  quota: QuotaSummary;
  chatQuota: ChatQuotaSummary;
  limits: PlatformLimits;
  stripeLive: boolean;
  onSubmitPlanRequest: (plan: PlanId, note: string) => Promise<void>;
}

export function BillingView({
  quota,
  chatQuota,
  limits,
  stripeLive,
  onSubmitPlanRequest,
}: BillingViewProps) {
  const [selectedPlan, setSelectedPlan] = useState<PlanId | null>(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedMsg, setSubmittedMsg] = useState('');

  const plans: Array<{
    id: PlanId;
    name: string;
    audience: string;
    price: string;
    features: string[];
  }> = [
    {
      id: 'free',
      name: 'Free Trial',
      audience: 'For evaluating the studio',
      price: '$0',
      features: [
        `${limits.freeExportsLimit} completed MP4 exports per account`,
        `${limits.freeChatDailyLimit} Gemini chatbot turns per day`,
        '720p, 1080p, and 4K export test access',
        'Before/after comparison & real waveforms',
      ],
    },
    {
      id: 'creator',
      name: 'Creator',
      audience: 'For solo video creators',
      price: `$${limits.creatorPriceUsd}/mo`,
      features: [
        'Unlimited MP4 exports',
        'Priority FFmpeg render queue',
        'Extended daily Gemini assistant quota',
        'Saved project history & reference videos',
      ],
    },
    {
      id: 'pro',
      name: 'Studio Pro',
      audience: 'For agencies & editors',
      price: `$${limits.proPriceUsd}/mo`,
      features: [
        'Unlimited 4K MP4 exports',
        'Team-ready admin & review workflows',
        'Speech-to-text captions (when API configured)',
        'Dedicated support priority',
      ],
    },
    {
      id: 'enterprise',
      name: 'Enterprise',
      audience: 'For high-volume studios',
      price: `$${limits.enterprisePriceUsd}/mo`,
      features: [
        'Private GCS/S3 bucket routing',
        'Dedicated GPU worker integration',
        'Custom retention & privacy agreements',
        'SLA onboarding support',
      ],
    },
  ];

  async function handleConfirmRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPlan || selectedPlan === 'free') return;
    setSubmitting(true);
    setSubmittedMsg('');
    try {
      await onSubmitPlanRequest(selectedPlan, note);
      setSubmittedMsg(`Upgrade request for ${selectedPlan.toUpperCase()} submitted for review. No payment has been charged.`);
      setSelectedPlan(null);
      setNote('');
    } finally {
      setSubmitting(false);
    }
  }

  const pct = quota.limit > 0 ? Math.min(100, Math.round((quota.used / quota.limit) * 100)) : 0;

  return (
    <div className="h-full overflow-y-auto bg-[#0B0D12] p-6 lg:p-8">
      <div className="max-w-6xl mx-auto space-y-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F1F3F7]">Plans & Export Quota</h1>
          <p className="text-sm text-[#8C96A8] mt-1">
            Every new account receives 5 free completed video exports. You are never charged without explicit confirmation.
          </p>
        </div>

        {/* Usage Summary Bar */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-[#10131B] border border-[#1E2433] rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[#F1F3F7]">Completed Video Exports</span>
              <span className="text-xs font-mono tabular-nums text-[#C5CCD8]">
                {quota.plan === 'free' ? `${quota.used} / ${quota.limit} used` : `${quota.used} exported`}
              </span>
            </div>
            {quota.plan === 'free' && (
              <div className="h-2 bg-[#1A202E] rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${quota.remaining === 0 ? 'bg-amber-500' : 'bg-[#3A82F6]'}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            )}
            <p className="text-xs text-[#8C96A8]">
              {quota.plan === 'free'
                ? quota.remaining === 0
                  ? 'Your 5 free exports are complete. Select a plan below to request activation. The Gemini editing chatbot remains free within daily limits.'
                  : `${quota.remaining} free exports remaining on your account.`
                : `Active plan: ${quota.plan.toUpperCase()} — unlimited exports enabled.`}
            </p>
          </div>

          <div className="bg-[#10131B] border border-[#1E2433] rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[#F1F3F7]">Gemini Editing Chatbot</span>
              <span className="text-xs font-mono tabular-nums text-[#C5CCD8]">
                {chatQuota.used} / {chatQuota.limit} today
              </span>
            </div>
            <p className="text-xs text-[#8C96A8]">
              Chatbot guidance, Hinglish editing prompts, and frame analysis remain available even after your 5 free exports are completed.
            </p>
          </div>
        </div>

        {/* Honest Stripe Status Note */}
        <div className="flex items-start gap-3 rounded-xl border border-[#263147] bg-[#111722] p-4 text-xs text-[#C5CCD8]">
          <Info className="w-4 h-4 text-[#60A5FA] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold text-[#F1F3F7]">
              {stripeLive ? 'Stripe Live Billing Connected' : 'Payment Processing Interface Ready (No Live Charges)'}
            </p>
            <p className="text-[#9AA4B5] leading-relaxed">
              {stripeLive
                ? 'Select a plan below to review confirmation details before proceeding.'
                : 'Stripe credentials (STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET) are not configured yet in this environment. Submitting a plan sends an explicit upgrade request to the Admin Dashboard — no card is collected or charged.'}
            </p>
          </div>
        </div>

        {submittedMsg && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-800/60 bg-[#101C16] px-4 py-3 text-xs text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{submittedMsg}</span>
          </div>
        )}

        {/* Pricing Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
          {plans.map((plan) => {
            const isCurrent = quota.plan === plan.id;
            return (
              <div
                key={plan.id}
                className={`rounded-xl border p-5 flex flex-col justify-between gap-5 ${
                  isCurrent
                    ? 'border-[#3A82F6] bg-[#121927]'
                    : 'border-[#1E2433] bg-[#10131B]'
                }`}
              >
                <div className="space-y-4">
                  <div>
                    <h2 className="text-base font-semibold text-[#F1F3F7]">{plan.name}</h2>
                    <p className="text-xs text-[#8C96A8] mt-0.5">{plan.audience}</p>
                  </div>
                  <p className="text-3xl font-semibold font-mono tabular-nums text-[#F1F3F7]">{plan.price}</p>
                  <ul className="space-y-2 text-xs text-[#C5CCD8]">
                    {plan.features.map((feat) => (
                      <li key={feat} className="leading-snug">
                        · {feat}
                      </li>
                    ))}
                  </ul>
                </div>

                {isCurrent ? (
                  <button
                    type="button"
                    disabled
                    className="w-full py-2 text-xs font-medium rounded-lg border border-[#2C3A52] text-[#93C5FD]"
                  >
                    Current Plan
                  </button>
                ) : plan.id === 'free' ? (
                  <span className="text-center text-xs text-[#7B8597] py-2">Default trial tier</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSelectedPlan(plan.id)}
                    className="w-full py-2 text-xs font-semibold rounded-lg bg-[#3A82F6] text-white hover:bg-[#2F6FE0] transition-colors"
                  >
                    Request {plan.name}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Explicit User Confirmation Form */}
        {selectedPlan && (
          <form
            onSubmit={handleConfirmRequest}
            className="rounded-xl border border-[#3A82F6]/60 bg-[#121826] p-6 space-y-4 max-w-xl"
          >
            <div className="flex items-center gap-2 text-[#F1F3F7]">
              <ShieldCheck className="w-4 h-4 text-[#3A82F6]" />
              <h3 className="text-sm font-semibold">
                Confirm Upgrade Request: {selectedPlan.toUpperCase()}
              </h3>
            </div>
            <p className="text-xs text-[#9AA4B5] leading-relaxed">
              This submits a manual plan activation request to EDITRA AI administrators. No payment will be charged without a verified checkout session.
            </p>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder="Optional note (e.g., expected monthly video volume or workflow requirements)..."
              className="w-full bg-[#0D1119] border border-[#232A38] focus:border-[#3A82F6] focus:outline-none rounded-lg px-3 py-2 text-xs text-[#F1F3F7] placeholder:text-[#667085]"
            />
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#3A82F6] text-white hover:bg-[#2F6FE0] disabled:opacity-50"
              >
                {submitting ? 'Submitting...' : 'Confirm Request (No Charge)'}
              </button>
              <button
                type="button"
                onClick={() => setSelectedPlan(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-[#232A38] text-[#C5CCD8] hover:text-white"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
