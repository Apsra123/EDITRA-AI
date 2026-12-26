import React, { useEffect, useState } from 'react';
import { RefreshCw, Save, ShieldCheck, AlertCircle } from 'lucide-react';
import {
  fetchAdminOverview,
  formatBytes,
  updateAdminAccountPlan,
  updateAdminLimits,
  type AdminOverviewResponse,
} from '../lib/api';
import { listAllSupportRequests, updateSupportTicketStatus } from '../lib/firestoreService';
import type { PlanId, SupportTicket } from '../types';

export function AdminView() {
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingLimits, setSavingLimits] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');

  const [limitsDraft, setLimitsDraft] = useState({
    freeExportsLimit: 5,
    freeChatDailyLimit: 30,
    creatorPriceUsd: 19,
    proPriceUsd: 49,
    enterprisePriceUsd: 149,
    maxUploadMb: 0,
  });

  async function loadAll() {
    setLoading(true);
    setError('');
    try {
      const [data, sup] = await Promise.all([fetchAdminOverview(), listAllSupportRequests()]);
      setOverview(data);
      setTickets(sup);
      setLimitsDraft({
        freeExportsLimit: data.limits.freeExportsLimit,
        freeChatDailyLimit: data.limits.freeChatDailyLimit,
        creatorPriceUsd: data.limits.creatorPriceUsd,
        proPriceUsd: data.limits.proPriceUsd,
        enterprisePriceUsd: data.limits.enterprisePriceUsd,
        maxUploadMb: data.limits.maxUploadMb,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin metrics.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleSaveLimits(e: React.FormEvent) {
    e.preventDefault();
    setSavingLimits(true);
    setSavedNotice('');
    try {
      await updateAdminLimits(limitsDraft);
      setSavedNotice('Limits & pricing updated on the server.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save limits.');
    } finally {
      setSavingLimits(false);
    }
  }

  async function handlePlanChange(uid: string, plan: PlanId) {
    try {
      await updateAdminAccountPlan(uid, plan);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update account plan.');
    }
  }

  async function handleTicketStatus(id: string, status: SupportTicket['status']) {
    try {
      await updateSupportTicketStatus(id, status);
      setTickets((prev) => prev.map((t) => (t.id === id ? { ...t, status } : t)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update ticket status.');
    }
  }

  return (
    <div className="h-full overflow-y-auto bg-[#0B0D12] p-6 lg:p-8">
      <div className="max-w-6xl mx-auto space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#3A82F6]" />
              <h1 className="text-2xl font-semibold tracking-tight text-[#F1F3F7]">Admin Dashboard</h1>
            </div>
            <p className="text-sm text-[#8C96A8]">
              Role-protected telemetry from the live FFmpeg server and Firestore support queue.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#232A38] bg-[#131722] text-[#E6EBF5] hover:bg-[#1A2030] whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Data
          </button>
        </div>

        {error && (
          <div className="flex items-center gap-2 text-xs text-rose-300 bg-rose-950/40 border border-rose-800/60 rounded-lg px-4 py-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {overview && (
          <>
            {/* KPI Grid */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { label: 'Registered Users', value: overview.metrics.totalUsers },
                { label: 'Active Subscribers', value: overview.metrics.activeSubscribers },
                { label: 'Est. Monthly Revenue', value: `$${overview.metrics.monthlyRevenueUsd}` },
                { label: 'Trial Exports Used', value: overview.metrics.freeTrialExportsConsumed },
                { label: 'Completed Jobs', value: overview.metrics.completedJobs },
                { label: 'Active Queue Jobs', value: overview.metrics.processingJobs },
                { label: 'Failed Jobs', value: overview.metrics.failedJobs },
                { label: 'Storage Used', value: formatBytes(overview.metrics.storageBytesTotal) },
              ].map((stat) => (
                <div key={stat.label} className="bg-[#10131B] border border-[#1E2433] rounded-xl p-4">
                  <p className="text-xs text-[#8C96A8]">{stat.label}</p>
                  <p className="text-2xl font-semibold font-mono tabular-nums text-[#F1F3F7] mt-1">
                    {stat.value}
                  </p>
                </div>
              ))}
            </div>

            {/* Limits & Pricing Management */}
            <form
              onSubmit={handleSaveLimits}
              className="bg-[#10131B] border border-[#1E2433] rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#F1F3F7]">Plans, Pricing & Usage Limits</h2>
                {savedNotice && <span className="text-xs text-emerald-400">{savedNotice}</span>}
              </div>

              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  { key: 'freeExportsLimit', label: 'Free Exports' },
                  { key: 'freeChatDailyLimit', label: 'Daily Chat Limit' },
                  { key: 'creatorPriceUsd', label: 'Creator ($)' },
                  { key: 'proPriceUsd', label: 'Pro ($)' },
                  { key: 'enterprisePriceUsd', label: 'Enterprise ($)' },
                  { key: 'maxUploadMb', label: 'Max Upload MB (0 = Unlimited)' },
                ].map((f) => (
                  <label key={f.key} className="space-y-1 text-xs">
                    <span className="text-[#8C96A8] block">{f.label}</span>
                    <input
                      type="number"
                      min={0}
                      value={limitsDraft[f.key as keyof typeof limitsDraft]}
                      onChange={(e) =>
                        setLimitsDraft((prev) => ({
                          ...prev,
                          [f.key]: Number(e.target.value),
                        }))
                      }
                      className="w-full bg-[#161B26] border border-[#232A38] focus:border-[#3A82F6] focus:outline-none rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[#F1F3F7]"
                    />
                  </label>
                ))}
              </div>

              <button
                type="submit"
                disabled={savingLimits}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#3A82F6] text-white hover:bg-[#2F6FE0] disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingLimits ? 'Saving...' : 'Save Limits & Pricing'}
              </button>
            </form>

            {/* User Subscription Table */}
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-[#F1F3F7]">Accounts & Subscription Management</h2>
              <div className="overflow-x-auto border border-[#1E2433] rounded-xl bg-[#10131B]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#1E2433] text-[#8C96A8]">
                      <th className="py-2.5 px-4 font-medium">Account</th>
                      <th className="py-2.5 px-4 font-medium text-right">Exports Used</th>
                      <th className="py-2.5 px-4 font-medium">Last Active</th>
                      <th className="py-2.5 px-4 font-medium text-right">Plan Tier</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.accounts.map((acct) => (
                      <tr key={acct.uid} className="border-b border-[#1A202C] last:border-none">
                        <td className="py-2.5 px-4 text-[#F1F3F7] font-mono">{acct.emailMasked}</td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#C5CCD8]">
                          {acct.completedExports}
                        </td>
                        <td className="py-2.5 px-4 text-[#8C96A8]">
                          {new Date(acct.lastSeenAt).toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <select
                            value={acct.plan}
                            onChange={(e) => handlePlanChange(acct.uid, e.target.value as PlanId)}
                            className="bg-[#161B26] border border-[#232A38] rounded px-2 py-1 text-xs text-[#F1F3F7]"
                          >
                            <option value="free">Free</option>
                            <option value="creator">Creator</option>
                            <option value="pro">Pro</option>
                            <option value="enterprise">Enterprise</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Support & Billing Requests */}
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-[#F1F3F7]">User Support & Upgrade Requests</h2>
              {tickets.length === 0 ? (
                <p className="text-xs text-[#7B8597]">No open support or billing requests.</p>
              ) : (
                <div className="overflow-x-auto border border-[#1E2433] rounded-xl bg-[#10131B]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#1E2433] text-[#8C96A8]">
                        <th className="py-2.5 px-4 font-medium">User</th>
                        <th className="py-2.5 px-4 font-medium">Type</th>
                        <th className="py-2.5 px-4 font-medium">Subject</th>
                        <th className="py-2.5 px-4 font-medium text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tickets.map((t) => (
                        <tr key={t.id} className="border-b border-[#1A202C] last:border-none">
                          <td className="py-2.5 px-4 text-[#C5CCD8] font-mono">{t.userEmail}</td>
                          <td className="py-2.5 px-4 capitalize text-[#8C96A8]">{t.type.replace('_', ' ')}</td>
                          <td className="py-2.5 px-4 text-[#F1F3F7]">
                            <p className="font-medium">{t.subject}</p>
                            <p className="text-[11px] text-[#8C96A8] line-clamp-1">{t.message}</p>
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <select
                              value={t.status}
                              onChange={(e) => handleTicketStatus(t.id, e.target.value as SupportTicket['status'])}
                              className="bg-[#161B26] border border-[#232A38] rounded px-2 py-1 text-xs text-[#F1F3F7]"
                            >
                              <option value="open">Open</option>
                              <option value="in_review">In Review</option>
                              <option value="resolved">Resolved</option>
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Recent Render Jobs */}
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-[#F1F3F7]">Video Processing Queue</h2>
              {overview.jobs.length === 0 ? (
                <p className="text-xs text-[#7B8597]">No render jobs processed yet.</p>
              ) : (
                <div className="overflow-x-auto border border-[#1E2433] rounded-xl bg-[#10131B]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#1E2433] text-[#8C96A8]">
                        <th className="py-2.5 px-4 font-medium">Project</th>
                        <th className="py-2.5 px-4 font-medium">Format</th>
                        <th className="py-2.5 px-4 font-medium">Status</th>
                        <th className="py-2.5 px-4 font-medium text-right">Output</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.jobs.map((j) => (
                        <tr key={j.jobId} className="border-b border-[#1A202C] last:border-none">
                          <td className="py-2.5 px-4 text-[#F1F3F7] font-medium">{j.projectTitle}</td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-[#8C96A8]">
                            {j.aspectRatio} · {j.quality}
                          </td>
                          <td className="py-2.5 px-4 capitalize text-[#C5CCD8]">
                            {j.status}
                            {j.errorMessage ? ` — ${j.errorMessage.slice(0, 60)}` : ''}
                          </td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#9AA4B5]">
                            {j.outputBytes ? formatBytes(j.outputBytes) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
