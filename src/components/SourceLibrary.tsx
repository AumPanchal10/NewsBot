import React, { useMemo, useState } from 'react';
import { ExternalLink, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { Badge, Button, Card, EmptyState } from './ui';
import type { PrimaryCategory, RegionCode, SourceGroupCode, SourceRecord } from '../shared/types';

interface SourceLibraryProps {
  sources: SourceRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const GROUP_SHORT: Record<SourceGroupCode, string> = {
  A: 'AI Labs',
  B: 'Research',
  C: 'Global Tech',
  D: 'Media & Ent.',
  E: 'Dev Tools',
  F: 'Major Studios',
};

const MONOGRAM_TONES = [
  'bg-[#EEF2FF] text-[#4338CA]',
  'bg-[#ECFDF5] text-[#047857]',
  'bg-[#FFFBEB] text-[#B45309]',
  'bg-[#ECFEFF] text-[#0E7490]',
  'bg-[#F1F5F9] text-[#334155]',
  'bg-[#FDF2F8] text-[#BE185D]',
];

function getSourceMonogram(name: string): { initials: string; tone: string } {
  const words = name
    .trim()
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0][0]}${words[1][0]}`.toUpperCase()
      : (words[0]?.slice(0, 3) || 'SRC').toUpperCase();
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) % MONOGRAM_TONES.length;
  }
  return { initials, tone: MONOGRAM_TONES[Math.abs(hash)] };
}

const INPUT_CLASS =
  'h-10 w-full rounded-lg border border-[var(--border-hairline)] bg-white px-3 text-sm text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary-ring)]';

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

  const activeCount = useMemo(() => sources.filter((s) => s.active).length, [sources]);

  const handleToggle = async (source: SourceRecord) => {
    try {
      await api.updateSource(source.sourceId, { active: !source.active });
      await onRefresh();
      onNotify(`${source.sourceName} ${source.active ? 'paused' : 'enabled'}.`, 'info');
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
      {/* Header with inline search & Add CTA (inspired by reference card layout) */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1">
          <h1 className="ds-page-title">Manage Your Sources</h1>
          <p className="ds-body max-w-xl">
            Curate verified RSS, Atom, and arXiv feeds across credibility tiers.{' '}
            <span className="font-mono-tabular font-medium text-[var(--text-primary)]">
              {activeCount}/{sources.length} active
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1 sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[var(--text-muted)]" />
            <input
              type="text"
              placeholder="Search by name or URL…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-10 w-full rounded-xl border border-[var(--border-hairline)] bg-white pl-9 pr-3 text-[13.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary-ring)]"
            />
          </div>
          <Button
            variant="primary"
            size="md"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => setShowAddForm((prev) => !prev)}
            className="h-10"
          >
            Add Source
          </Button>
        </div>
      </div>

      {/* Horizontal Group Filter Chips */}
      <div className="flex flex-wrap items-center gap-2">
        {(['ALL', 'A', 'B', 'C', 'D', 'E', 'F'] as const).map((g) => {
          const active = groupFilter === g;
          return (
            <button
              key={g}
              type="button"
              onClick={() => setGroupFilter(g)}
              className={`h-8.5 rounded-full px-4 text-[12.5px] font-semibold transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary-ring)] ${
                active
                  ? 'bg-[var(--accent-primary)] text-white shadow-sm'
                  : 'border border-[var(--border-hairline)] bg-white text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)] hover:text-[var(--text-primary)]'
              }`}
            >
              {g === 'ALL' ? 'All Sources' : GROUP_SHORT[g]}
            </button>
          );
        })}
      </div>

      {showAddForm && (
        <Card as="div" padding="lg">
          <form onSubmit={handleAddSource} className="space-y-4">
            <div className="font-display text-[17px] font-semibold text-[var(--text-primary)]">
              Register Custom HTTPS RSS / Atom Endpoint
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <label className="block text-[12.5px] font-semibold text-[var(--text-primary)]">
                  Source Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Stability AI Blog"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-[12.5px] font-semibold text-[var(--text-primary)]">
                  RSS / Atom HTTPS URL
                </label>
                <input
                  type="url"
                  required
                  placeholder="https://example.com/feed.xml"
                  value={newEndpoint}
                  onChange={(e) => setNewEndpoint(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-[12.5px] font-semibold text-[var(--text-primary)]">
                  Website URL
                </label>
                <input
                  type="url"
                  placeholder="https://example.com"
                  value={newSite}
                  onChange={(e) => setNewSite(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-[12.5px] font-semibold text-[var(--text-primary)]">
                  Source Group
                </label>
                <select
                  value={newGroup}
                  onChange={(e) => setNewGroup(e.target.value as SourceGroupCode)}
                  className={INPUT_CLASS}
                >
                  <option value="A">Group A — AI Companies &amp; Labs</option>
                  <option value="B">Group B — Academic Research</option>
                  <option value="C">Group C — Global Tech &amp; Business</option>
                  <option value="D">Group D — Media &amp; Entertainment AI</option>
                  <option value="E">Group E — Products, Confluence &amp; Dev Tools</option>
                  <option value="F">Group F — Major Studios (Paramount, Warner, Disney)</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="block text-[12.5px] font-semibold text-[var(--text-primary)]">
                  Primary Category
                </label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as PrimaryCategory)}
                  className={INPUT_CLASS}
                >
                  <option value="AI Companies & Labs">AI Companies &amp; Labs</option>
                  <option value="AI Research & Academia">AI Research &amp; Academia</option>
                  <option value="Global AI & Technology News">Global AI &amp; Technology News</option>
                  <option value="Media & Entertainment AI">Media &amp; Entertainment AI</option>
                  <option value="Major Studios & Entertainment Giants">Major Studios &amp; Entertainment Giants</option>
                  <option value="AI Products & Developer Tools">AI Products &amp; Developer Tools</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-[12.5px] font-semibold text-[var(--text-primary)]">
                    Region
                  </label>
                  <select
                    value={newRegion}
                    onChange={(e) => setNewRegion(e.target.value as RegionCode)}
                    className={INPUT_CLASS}
                  >
                    <option value="WORLDWIDE">Worldwide</option>
                    <option value="US">US</option>
                    <option value="UK">UK</option>
                    <option value="IN">India</option>
                    <option value="CA">Canada</option>
                    <option value="AU">Australia</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[12.5px] font-semibold text-[var(--text-primary)]">
                    Tier
                  </label>
                  <select
                    value={newTier}
                    onChange={(e) => setNewTier(Number(e.target.value) as 1 | 2 | 3)}
                    className={INPUT_CLASS}
                  >
                    <option value={1}>Tier 1</option>
                    <option value={2}>Tier 2</option>
                    <option value={3}>Tier 3</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-4">
              <p className="ds-meta">
                For a public Confluence space RSS feed, paste its{' '}
                <span className="font-mono-tabular">/wiki/createrssfeed.action</span> HTTPS URL above.
              </p>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" size="md" onClick={() => setShowAddForm(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="md" loading={saving}>
                  {saving ? 'Saving…' : 'Save Source'}
                </Button>
              </div>
            </div>
          </form>
        </Card>
      )}

      {/* Spacious 3-Column Source Card Grid */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<Search className="h-5 w-5" />}
          title="No sources match your filter"
          description="Try another search query or switch back to All Sources."
          action={
            <Button
              variant="secondary"
              size="md"
              onClick={() => {
                setSearch('');
                setGroupFilter('ALL');
              }}
            >
              Show all sources
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((src) => {
            const { initials, tone } = getSourceMonogram(src.sourceName);
            const validationTone =
              src.validationStatus === 'Valid'
                ? 'success'
                : src.validationStatus === 'Failed'
                  ? 'danger'
                  : src.validationStatus === 'Warning'
                    ? 'warning'
                    : 'neutral';

            return (
              <Card
                key={src.sourceId}
                as="article"
                padding="md"
                interactive
                className={`flex flex-col justify-between gap-4 ${
                  src.active ? '' : 'opacity-75'
                }`}
              >
                <div className="space-y-3.5">
                  {/* Top Row: Monogram Tile + Active Switch */}
                  <div className="flex items-start justify-between gap-3">
                    <div
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-display text-[13px] font-bold tracking-tight ${tone}`}
                      aria-hidden="true"
                    >
                      {initials}
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={src.active}
                      aria-label={`${src.active ? 'Disable' : 'Enable'} ${src.sourceName}`}
                      onClick={() => handleToggle(src)}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary-ring)] ${
                        src.active ? 'bg-[var(--accent-primary)]' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow-sm transition-transform ${
                          src.active ? 'translate-x-5.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Title & Clean Metadata */}
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <h2 className="font-display text-[16px] font-semibold text-[var(--text-primary)] truncate">
                        {src.sourceName}
                      </h2>
                      <a
                        href={src.websiteUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open ${src.sourceName} website`}
                        className="shrink-0 text-[var(--text-muted)] hover:text-[var(--accent-primary)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                    <div className="ds-meta font-medium uppercase tracking-wide text-[11.5px]">
                      {src.endpointFormat} · {GROUP_SHORT[src.sourceGroup]} · Tier {src.sourceTier} · {src.region}
                    </div>
                    <div className="truncate font-mono-tabular text-[12px] text-[var(--text-muted)]">
                      {src.endpointUrl}
                    </div>
                    {src.errorDetails && (
                      <div className="pt-0.5 text-[12px] leading-snug text-[var(--status-danger)] line-clamp-2">
                        {src.errorDetails}
                      </div>
                    )}
                  </div>
                </div>

                {/* Footer: Status left · Actions right */}
                <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <Badge tone={validationTone} dot>
                      {src.validationStatus}
                    </Badge>
                    <span className="ds-meta font-mono-tabular">
                      · {src.articlesDiscovered} items
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={validatingId === src.sourceId}
                      icon={<RefreshCw className="h-3.5 w-3.5" />}
                      onClick={() => handleValidate(src)}
                      className="h-8 px-2.5 text-[12px]"
                    >
                      Validate
                    </Button>
                    {src.sourceId.startsWith('SRC-CUSTOM-') && (
                      <button
                        type="button"
                        onClick={() => handleDelete(src)}
                        aria-label={`Delete ${src.sourceName}`}
                        className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-200"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};
