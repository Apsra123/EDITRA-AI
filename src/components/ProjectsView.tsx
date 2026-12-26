import React, { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Trash2,
  Pencil,
  Check,
  X,
  Download,
  Play,
  Film,
  Image as ImageIcon,
} from 'lucide-react';
import { formatBytes, formatTimecode, getAuthenticatedMediaUrl } from '../lib/api';
import type { ExportJob, StudioProject } from '../types';

const THUMB_CINEMA = '/src/assets/images/sample_cinema_thumb_1798261389830.jpg';
const THUMB_PORTRAIT = '/src/assets/images/sample_portrait_thumb_1798261390499.jpg';
const THUMB_SQUARE = '/src/assets/images/sample_square_thumb_1798261391086.jpg';

interface ProjectsViewProps {
  projects: StudioProject[];
  exportJobs: ExportJob[];
  activeProjectId: string;
  loading: boolean;
  onResumeProject: (project: StudioProject) => void;
  onNewProject: (category: 'editing' | 'reference' | 'generated_image') => void;
  onRenameProject: (projectId: string, newTitle: string) => void;
  onDeleteProject: (project: StudioProject) => void;
}

type FilterTab = 'all' | 'draft' | 'saved' | 'exported' | 'reference' | 'generated_image';

export function ProjectsView({
  projects,
  exportJobs,
  activeProjectId,
  loading,
  onResumeProject,
  onNewProject,
  onRenameProject,
  onDeleteProject,
}: ProjectsViewProps) {
  const [filter, setFilter] = useState<FilterTab>('all');
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (q && !p.title.toLowerCase().includes(q)) return false;
      if (filter === 'all') return true;
      if (filter === 'reference') return p.category === 'reference' || Boolean(p.referenceFileId);
      if (filter === 'generated_image') return p.category === 'generated_image';
      return p.status === filter;
    });
  }, [projects, filter, search]);

  async function handleDownloadExport(job: ExportJob) {
    if (!job.outputFileId) return;
    const url = await getAuthenticatedMediaUrl(job.outputFileId, true);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${job.projectTitle.replace(/[^a-zA-Z0-9_-]/g, '_')}.mp4`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  return (
    <div className="h-full overflow-y-auto bg-[#0B0D12] p-6 lg:p-8">
      <div className="max-w-6xl mx-auto space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#F1F3F7]">My Projects</h1>
            <p className="text-sm text-[#8C96A8] mt-1">
              Resume saved edits, inspect reference clips, manage drafts, and download verified MP4 exports.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNewProject('editing')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#3A82F6] text-white hover:bg-[#2F6FE0] whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Editing Project
            </button>
          </div>
        </div>

        {/* Controls row */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-[#1E2433]">
          <div className="flex items-center gap-1 flex-wrap">
            {(
              [
                ['all', 'All'],
                ['draft', 'Drafts'],
                ['saved', 'Saved'],
                ['exported', 'Exported'],
                ['reference', 'References'],
                ['generated_image', 'Images'],
              ] as Array<[FilterTab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  filter === key
                    ? 'bg-[#1C2332] text-[#F1F3F7]'
                    : 'text-[#8C96A8] hover:text-[#F1F3F7]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-64">
            <Search className="w-3.5 h-3.5 text-[#7B8597] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#131722] border border-[#232A38] focus:border-[#3A82F6] focus:outline-none rounded-lg text-[#F1F3F7] placeholder:text-[#667085]"
            />
          </div>
        </div>

        {/* Projects Grid */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-56 rounded-xl bg-[#12161F] border border-[#1E2433] animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="border border-[#1E2433] bg-[#10131B] rounded-xl p-10 text-center space-y-3">
            <Film className="w-8 h-8 text-[#475569] mx-auto" />
            <p className="text-sm font-medium text-[#F1F3F7]">
              {filter === 'generated_image'
                ? 'Generated studio images require a paid Gemini image generation tier'
                : 'No projects in this view yet'}
            </p>
            <p className="text-xs text-[#8C96A8] max-w-md mx-auto">
              {filter === 'generated_image'
                ? 'Runtime image generation is wired as an upgradeable module in Architecture & Integrations. Below are curated studio reference frames.'
                : 'Create a new editing project or load a starter cinema clip directly in the studio.'}
            </p>
            {filter === 'generated_image' ? (
              <div className="grid grid-cols-3 gap-3 max-w-md mx-auto pt-3">
                {[THUMB_CINEMA, THUMB_PORTRAIT, THUMB_SQUARE].map((src, i) => (
                  <div key={i} className="aspect-square rounded-lg overflow-hidden border border-[#232A38]">
                    <img src={src} alt="Studio reference frame" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                  </div>
                ))}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onNewProject('editing')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#3A82F6] text-white hover:bg-[#2F6FE0]"
              >
                <Plus className="w-3.5 h-3.5" />
                Start First Project
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filtered.map((proj) => {
              const isActive = proj.id === activeProjectId;
              const isEditing = editingId === proj.id;
              const fallbackThumb =
                proj.aspectRatio === '9:16'
                  ? THUMB_PORTRAIT
                  : proj.aspectRatio === '1:1'
                    ? THUMB_SQUARE
                    : THUMB_CINEMA;

              return (
                <article
                  key={proj.id}
                  className={`rounded-xl overflow-hidden border bg-[#10131B] flex flex-col transition-colors ${
                    isActive ? 'border-[#3A82F6]/70' : 'border-[#1E2433] hover:border-[#2C3548]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onResumeProject(proj)}
                    className="relative aspect-video w-full overflow-hidden bg-[#080A0E] text-left group"
                  >
                    <img
                      src={proj.thumbnailUrl || fallbackThumb}
                      alt={proj.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition-opacity"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent flex items-end justify-between p-3">
                      <span className="text-[11px] font-mono tabular-nums text-white/90">
                        {proj.aspectRatio} · {proj.quality} · {formatTimecode(proj.durationSec)}
                      </span>
                      <span className="h-7 w-7 rounded-full bg-white/15 backdrop-blur-sm flex items-center justify-center text-white">
                        <Play className="w-3.5 h-3.5 ml-0.5" />
                      </span>
                    </div>
                  </button>

                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                    <div className="space-y-1">
                      {isEditing ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={draftTitle}
                            onChange={(e) => setDraftTitle(e.target.value)}
                            autoFocus
                            className="flex-1 bg-[#161B26] border border-[#3A82F6] rounded px-2 py-1 text-xs text-white focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (draftTitle.trim()) onRenameProject(proj.id, draftTitle.trim());
                              setEditingId(null);
                            }}
                            className="p-1 text-emerald-400 hover:bg-[#1C2332] rounded"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="p-1 text-[#8C96A8] hover:bg-[#1C2332] rounded"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <h3 className="text-sm font-semibold text-[#F1F3F7] truncate">{proj.title}</h3>
                      )}

                      <p className="text-xs text-[#8C96A8] capitalize">
                        {proj.status} · {proj.presetName || 'Original'}
                        {proj.referenceFileId ? ' · Reference attached' : ''}
                      </p>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-[#1C222E]">
                      <button
                        type="button"
                        onClick={() => onResumeProject(proj)}
                        className="text-xs font-medium text-[#60A5FA] hover:text-[#93C5FD]"
                      >
                        Resume Editing
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(proj.id);
                            setDraftTitle(proj.title);
                          }}
                          aria-label="Rename project"
                          className="p-1.5 text-[#8C96A8] hover:text-white rounded"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {confirmDeleteId === proj.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteProject(proj);
                              setConfirmDeleteId(null);
                            }}
                            className="px-2 py-1 text-[11px] font-medium rounded bg-rose-600 text-white hover:bg-rose-500"
                          >
                            Confirm
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(proj.id)}
                            aria-label="Delete project"
                            className="p-1.5 text-[#8C96A8] hover:text-rose-400 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Exported Videos Table */}
        <section className="space-y-3 pt-4 border-t border-[#1E2433]">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#F1F3F7]">Recent Rendered Exports</h2>
            <span className="text-xs text-[#8C96A8] font-mono tabular-nums">{exportJobs.length} jobs</span>
          </div>

          {exportJobs.length === 0 ? (
            <p className="text-xs text-[#7B8597] py-4">
              Completed MP4 exports appear here with verified file sizes and instant downloads.
            </p>
          ) : (
            <div className="overflow-x-auto border border-[#1E2433] rounded-xl bg-[#10131B]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#1E2433] text-[#8C96A8]">
                    <th className="py-2.5 px-4 font-medium">Project</th>
                    <th className="py-2.5 px-4 font-medium">Format</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">Size</th>
                    <th className="py-2.5 px-4 font-medium text-right">Download</th>
                  </tr>
                </thead>
                <tbody>
                  {exportJobs.map((job) => (
                    <tr key={job.jobId} className="border-b border-[#1A202C] last:border-none hover:bg-[#141925]">
                      <td className="py-3 px-4 font-medium text-[#F1F3F7]">{job.projectTitle}</td>
                      <td className="py-3 px-4 font-mono tabular-nums text-[#9AA4B5]">
                        {job.aspectRatio} · {job.quality} MP4
                      </td>
                      <td className="py-3 px-4 capitalize text-[#C5CCD8]">
                        {job.status === 'completed'
                          ? 'Verified Complete'
                          : job.status === 'failed'
                            ? `Failed${job.errorMessage ? `: ${job.errorMessage.slice(0, 48)}` : ''}`
                            : `${job.status} (${job.progressPct}%)`}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-right text-[#9AA4B5]">
                        {job.outputBytes ? formatBytes(job.outputBytes) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {job.status === 'completed' && job.outputFileId ? (
                          <button
                            type="button"
                            onClick={() => handleDownloadExport(job)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#60A5FA] hover:text-[#93C5FD]"
                          >
                            <Download className="w-3.5 h-3.5" />
                            MP4
                          </button>
                        ) : (
                          <span className="text-[#64748B]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Reference Library note */}
        <section className="pt-2 flex items-center gap-3 text-xs text-[#7B8597]">
          <ImageIcon className="w-4 h-4 shrink-0" />
          <span>
            Reference videos attached in the Studio Export tab remain linked privately to their project and are deleted when the project is removed.
          </span>
        </section>
      </div>
    </div>
  );
}
