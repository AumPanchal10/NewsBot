import React, { useMemo, useState } from 'react';
import { ExternalLink, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import type { PrimaryCategory, RegionCode, SourceGroupCode, SourceRecord } from '../shared/types';

interface SourceLibraryProps {
  sources: SourceRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const GROUP_TITLES: Record<SourceGroupCode, string> = {
  A: 'Group A — AI Companies & Research Laboratories',
  B: 'Group B — Academic Research & Scientific Discoveries',
  C: 'Group C — Global Technology & Business News',
  D: 'Group D — Media & Entertainment AI (Special Priority)',
  E: 'Group E — AI Products, Confluence & Developer Tools',
  F: 'Group F — Major Studios & Entertainment Giants (Paramount, Warner Bros, Skydance, Disney)',
};

export const SourceLibrary: React.FC<SourceLibraryProps> = ({
  sources,
  onRefresh,
  onNotify,
}) => {
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState<'ALL' | SourceGroupCode>('ALL');
  const [validatingId, setValidatingId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);

  // Add custom feed state
  const [newName, setNewName] = useState('');
  const [newSite, setNewSite] = useState('');
  const [newEndpoint, setNewEndpoint] = useState('');
  const [newGroup, setNewGroup] = useState<SourceGroupCode>('E');
  const [newCategory, setNewCategory] = useState<PrimaryCategory>('AI Products & Developer Tools');
  const [newRegion, setNewRegion] = useState<RegionCode>('WORLDWIDE');
  const [newTier, setNewTier] = useState<1 | 2 | 3>(3);
  const [saving, setSaving] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sources.filter((s) => {
      if (groupFilter !== 'ALL' && s.sourceGroup !== groupFilter) return false;
      if (!q) return true;
      return (
        s.sourceName.toLowerCase().includes(q) ||
        s.endpointUrl.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.region.toLowerCase().includes(q)
      );
    });
  }, [sources, search, groupFilter]);

  const handleToggle = async (source: SourceRecord) => {
    try {
      await api.updateSource(source.sourceId, { active: !source.active });
      await onRefresh();
      onNotify(`${source.sourceName} ${source.active ? 'disabled' : 'enabled'}.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to toggle source.', 'error');
    }
  };

  const handleValidate = async (source: SourceRecord) => {
    setValidatingId(source.sourceId);
    try {
      const res = await api.validateSource({
        sourceId: source.sourceId,
        sourceName: source.sourceName,
        endpointUrl: source.endpointUrl,
      });
      await onRefresh();
      onNotify(
        res.valid
          ? `${source.sourceName}: Valid (${res.detectedFormat}, ${res.sampleCount} items)`
          : `${source.sourceName}: ${res.error || 'Validation failed'}`,
        res.valid ? 'success' : 'error'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Validation request failed.', 'error');
    } finally {
      setValidatingId(null);
    }
  };

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.addSource({
        sourceName: newName,
        websiteUrl: newSite || newEndpoint,
        endpointUrl: newEndpoint,
        sourceGroup: newGroup,
        category: newCategory,
        region: newRegion,
        sourceTier: newTier,
      });
      setNewName('');
      setNewSite('');
      setNewEndpoint('');
      setShowAddForm(false);
      await onRefresh();
      onNotify('Custom HTTPS source added. Click Validate to test feed parsing.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add source.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (source: SourceRecord) => {
    try {
      await api.deleteSource(source.sourceId);
      await onRefresh();
      onNotify(`Removed ${source.sourceName}.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove source.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#182235]">Source Library</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Verified direct RSS/Atom feeds, arXiv API, and regional Google News RSS fallbacks across credibility Tiers 1–3.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddForm((prev) => !prev)}
          className="inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-4 py-2 text-sm font-semibold text-white hover:bg-[#5446E6] whitespace-nowrap"
        >
          <Plus className="h-4 w-4" />
          Add Custom RSS Feed
        </button>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleAddSource}
          className="rounded-xl border border-[#E5EAF2] bg-white p-5 space-y-4"
        >
          <div className="text-sm font-semibold text-[#182235]">
            Register Custom HTTPS RSS / Atom Endpoint
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#64748B]">Source Name</label>
              <input
                type="text"
                required
                placeholder="e.g. Stability AI Blog"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#64748B]">RSS / Atom HTTPS URL</label>
              <input
                type="url"
                required
                placeholder="https://example.com/feed.xml"
                value={newEndpoint}
                onChange={(e) => setNewEndpoint(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#64748B]">Website URL</label>
              <input
                type="url"
                placeholder="https://example.com"
                value={newSite}
                onChange={(e) => setNewSite(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#64748B]">Source Group</label>
              <select
                value={newGroup}
                onChange={(e) => setNewGroup(e.target.value as SourceGroupCode)}
                className="mt-1 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm"
              >
                <option value="A">Group A — AI Companies &amp; Labs</option>
                <option value="B">Group B — Academic Research</option>
                <option value="C">Group C — Global Tech &amp; Business</option>
                <option value="D">Group D — Media &amp; Entertainment AI</option>
                <option value="E">Group E — Products, Confluence &amp; Dev Tools</option>
                <option value="F">Group F — Major Studios (Paramount, Warner, Disney)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#64748B]">Primary Category</label>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as PrimaryCategory)}
                className="mt-1 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm"
              >
                <option value="AI Companies & Labs">AI Companies &amp; Labs</option>
                <option value="AI Research & Academia">AI Research &amp; Academia</option>
                <option value="Global AI & Technology News">Global AI &amp; Technology News</option>
                <option value="Media & Entertainment AI">Media &amp; Entertainment AI</option>
                <option value="Major Studios & Entertainment Giants">Major Studios &amp; Entertainment Giants</option>
                <option value="AI Products & Developer Tools">AI Products &amp; Developer Tools</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-[#64748B]">Region</label>
                <select
                  value={newRegion}
                  onChange={(e) => setNewRegion(e.target.value as RegionCode)}
                  className="mt-1 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm"
                >
                  <option value="WORLDWIDE">Worldwide</option>
                  <option value="US">US</option>
                  <option value="UK">UK</option>
                  <option value="IN">India</option>
                  <option value="CA">Canada</option>
                  <option value="AU">Australia</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#64748B]">Credibility Tier</label>
                <select
                  value={newTier}
                  onChange={(e) => setNewTier(Number(e.target.value) as 1 | 2 | 3)}
                  className="mt-1 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm"
                >
                  <option value={1}>Tier 1 (Official)</option>
                  <option value={2}>Tier 2 (Press)</option>
                  <option value={3}>Tier 3 (Community)</option>
                </select>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-[#64748B]">
              Tip: Public LinkedIn Pulse/Posts and Atlassian Confluence news are built in. For a public Confluence space RSS feed, paste its{' '}
              <span className="font-mono-tabular">/wiki/createrssfeed.action</span> HTTPS URL above.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="rounded-lg border border-[#E5EAF2] px-4 py-2 text-xs font-medium text-[#182235]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[#6558F5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5446E6]"
              >
                {saving ? 'Saving…' : 'Save Source'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Search & Group Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5EAF2] bg-white p-4">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search sources, URLs, categories, or regions…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-[#E5EAF2] pl-9 pr-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(['ALL', 'A', 'B', 'C', 'D', 'E', 'F'] as const).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGroupFilter(g)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                groupFilter === g
                  ? 'bg-white text-[#182235] shadow-sm'
                  : 'text-[#64748B] hover:text-[#182235]'
              }`}
            >
              {g === 'ALL' ? 'All Groups' : `Group ${g}`}
            </button>
          ))}
        </div>
      </div>

      {/* Grouped Source Tables */}
      {(['A', 'B', 'C', 'D', 'E', 'F'] as SourceGroupCode[]).map((groupCode) => {
        const items = filtered.filter((s) => s.sourceGroup === groupCode);
        if (items.length === 0) return null;
        return (
          <div key={groupCode} className="overflow-hidden rounded-xl border border-[#E5EAF2] bg-white">
            <div className="border-b border-[#E5EAF2] bg-[#F8FAFC] px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold text-[#182235]">
                {GROUP_TITLES[groupCode]}
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E5EAF2] text-[#64748B]">
                    <th className="px-5 py-3 font-semibold">Source &amp; Endpoint</th>
                    <th className="px-4 py-3 font-semibold">Format / Region</th>
                    <th className="px-4 py-3 font-semibold">Tier</th>
                    <th className="px-4 py-3 font-semibold">Validation</th>
                    <th className="px-4 py-3 font-semibold text-right">Discovered</th>
                    <th className="px-5 py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF2]">
                  {items.map((src) => (
                    <tr key={src.sourceId} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2 font-semibold text-[#182235]">
                          <span>{src.sourceName}</span>
                          <a
                            href={src.websiteUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Open ${src.sourceName} website`}
                            className="text-slate-400 hover:text-[#6558F5]"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>
                        <div className="mt-0.5 max-w-md truncate font-mono-tabular text-[11px] text-[#64748B]">
                          {src.endpointUrl}
                        </div>
                        {src.errorDetails && (
                          <div className="mt-1 text-[11px] text-[#DC5555]">{src.errorDetails}</div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-[#334155] whitespace-nowrap">
                        {src.endpointFormat} · {src.region}
                      </td>
                      <td className="px-4 py-3.5 font-mono-tabular text-[#334155] whitespace-nowrap">
                        Tier {src.sourceTier}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            src.validationStatus === 'Valid'
                              ? 'text-[#21A67A]'
                              : src.validationStatus === 'Failed'
                                ? 'text-[#DC5555]'
                                : src.validationStatus === 'Warning'
                                  ? 'text-[#D97706]'
                                  : 'text-[#64748B]'
                          }`}
                        >
                          {src.validationStatus}
                        </span>
                        {src.lastSuccessfulFetch && (
                          <div className="font-mono-tabular mt-0.5 text-[11px] text-[#64748B]">
                            {new Date(src.lastSuccessfulFetch).toLocaleDateString()}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono-tabular font-semibold text-[#182235]">
                        {src.articlesDiscovered}
                      </td>
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleValidate(src)}
                            disabled={validatingId === src.sourceId}
                            className="inline-flex items-center gap-1 rounded-md border border-[#E5EAF2] bg-white px-2.5 py-1.5 text-xs font-medium text-[#182235] hover:bg-slate-50 disabled:opacity-60"
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${validatingId === src.sourceId ? 'animate-spin' : ''}`}
                            />
                            Validate
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggle(src)}
                            className={`rounded-md px-2.5 py-1.5 text-xs font-medium ${
                              src.active
                                ? 'bg-emerald-50 text-[#21A67A] hover:bg-emerald-100'
                                : 'bg-slate-100 text-[#64748B] hover:bg-slate-200'
                            }`}
                          >
                            {src.active ? 'Enabled' : 'Disabled'}
                          </button>
                          {src.sourceId.startsWith('SRC-CUSTOM-') && (
                            <button
                              type="button"
                              onClick={() => handleDelete(src)}
                              aria-label={`Delete ${src.sourceName}`}
                              className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-[#DC5555]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
};
