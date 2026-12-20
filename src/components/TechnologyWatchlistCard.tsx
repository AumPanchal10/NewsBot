import React, { useId, useMemo, useState } from 'react';
import { Bell, Check, ChevronDown, ChevronUp, ExternalLink, Loader2 } from 'lucide-react';
import { api } from '../lib/api';
import {
  groupWatchlistMatches,
  matchArticleToWatchlist,
  TECHNOLOGY_WATCHLIST_TOPICS,
} from '../shared/watchlist';
import type { ArticleRecord, TechnologyWatchlistTopicId } from '../shared/types';

interface TechnologyWatchlistCardProps {
  archive: ArticleRecord[];
  watchedTopics: TechnologyWatchlistTopicId[];
  canEdit: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const TechnologyWatchlistCard: React.FC<TechnologyWatchlistCardProps> = ({
  archive,
  watchedTopics,
  canEdit,
  onRefresh,
  onNotify,
}) => {
  const matchesPanelId = useId();
  const [savingId, setSavingId] = useState<TechnologyWatchlistTopicId | null>(null);
  const [localWatched, setLocalWatched] = useState<TechnologyWatchlistTopicId[] | null>(null);
  const [selectedTopicId, setSelectedTopicId] = useState<TechnologyWatchlistTopicId | null>(null);

  const effectiveWatched = localWatched ?? watchedTopics;
  const watchedSet = useMemo(() => new Set(effectiveWatched), [effectiveWatched]);

  // Display followed topics first while preserving curated order inside each group
  const orderedTopics = useMemo(() => {
    const followed = TECHNOLOGY_WATCHLIST_TOPICS.filter((t) => watchedSet.has(t.id));
    const unfollowed = TECHNOLOGY_WATCHLIST_TOPICS.filter((t) => !watchedSet.has(t.id));
    return [...followed, ...unfollowed];
  }, [watchedSet]);

  const topicCounts = useMemo(() => {
    const counts = new Map<TechnologyWatchlistTopicId, number>();
    for (const topic of TECHNOLOGY_WATCHLIST_TOPICS) counts.set(topic.id, 0);
    for (const article of archive) {
      const matched = matchArticleToWatchlist(article);
      for (const t of matched) {
        counts.set(t.id, (counts.get(t.id) || 0) + 1);
      }
    }
    return counts;
  }, [archive]);

  const selectedTopicGroup = useMemo(() => {
    if (!selectedTopicId) return null;
    const groups = groupWatchlistMatches(archive, [selectedTopicId], { maxPerTopic: 6 });
    return groups[0] ?? null;
  }, [archive, selectedTopicId]);

  const selectedTopicMeta = useMemo(
    () => TECHNOLOGY_WATCHLIST_TOPICS.find((t) => t.id === selectedTopicId) ?? null,
    [selectedTopicId]
  );

  const handleToggleTopic = async (topicId: TechnologyWatchlistTopicId, label: string) => {
    if (!canEdit || savingId) return;
    const isFollowing = watchedSet.has(topicId);
    const next = isFollowing
      ? effectiveWatched.filter((id) => id !== topicId)
      : [...effectiveWatched, topicId];

    setSavingId(topicId);
    setLocalWatched(next);
    try {
      const res = await api.updateWatchlist(next);
      setLocalWatched(res.watchedTopics);
      await onRefresh();
      onNotify(
        isFollowing
          ? `Removed "${label}" from your technology watchlist.`
          : `Following "${label}". New matches will appear in your daily briefing.`,
        'success'
      );
    } catch (err) {
      setLocalWatched(null);
      onNotify(
        err instanceof Error ? err.message : 'Failed to update technology watchlist.',
        'error'
      );
    } finally {
      setSavingId(null);
    }
  };

  const handleSelectTopic = (topicId: TechnologyWatchlistTopicId) => {
    setSelectedTopicId((prev) => (prev === topicId ? null : topicId));
  };

  return (
    <section className="rounded-xl border border-[#E5EAF2] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF2] px-5 py-4">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#182235] inline-flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#6558F5]" />
            Technology Watchlist
          </h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Followed areas appear first. Select any topic to view its recent matches.
          </p>
        </div>
        <span className="font-mono-tabular text-[11px] font-medium text-[#64748B]">
          {effectiveWatched.length} / {TECHNOLOGY_WATCHLIST_TOPICS.length} followed
          {!canEdit ? ' · Read-only' : ''}
        </span>
      </div>

      <div className="p-5 space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {orderedTopics.map((topic) => {
            const isFollowing = watchedSet.has(topic.id);
            const isSelected = selectedTopicId === topic.id;
            const count = topicCounts.get(topic.id) || 0;
            const isSaving = savingId === topic.id;

            return (
              <div
                key={topic.id}
                className={`flex items-stretch justify-between gap-2 rounded-xl border transition-colors ${
                  isSelected
                    ? 'border-[#6558F5] bg-[#F5F4FF]'
                    : isFollowing
                      ? 'border-[#6558F5]/40 bg-[#F5F4FF]/70'
                      : 'border-[#E5EAF2] bg-white'
                }`}
              >
                <button
                  type="button"
                  aria-expanded={isSelected}
                  aria-controls={isSelected ? matchesPanelId : undefined}
                  onClick={() => handleSelectTopic(topic.id)}
                  className="group flex min-w-0 flex-1 flex-col justify-between rounded-l-xl p-3.5 text-left transition-colors hover:bg-black/[0.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#6558F5]/40"
                >
                  <div className="w-full space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-xs font-semibold text-[#182235] leading-snug">
                        {topic.label}
                      </h3>
                      {isFollowing && (
                        <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-[#6558F5]">
                          Followed
                        </span>
                      )}
                    </div>
                    <p className="line-clamp-1 text-[11px] text-[#64748B]" title={topic.description}>
                      {topic.description}
                    </p>
                  </div>

                  <span className="mt-3 inline-flex items-center gap-1 border-t border-[#E5EAF2]/80 pt-2.5 font-mono-tabular text-[11px] text-[#64748B] group-hover:text-[#182235]">
                    <span>
                      {count} {count === 1 ? 'match' : 'matches'}
                    </span>
                    {isSelected ? (
                      <ChevronUp className="h-3 w-3 text-[#6558F5]" />
                    ) : (
                      <ChevronDown className="h-3 w-3" />
                    )}
                  </span>
                </button>

                <div className="flex shrink-0 items-end border-l border-[#E5EAF2]/60 px-3 py-3.5">
                  <button
                    type="button"
                    aria-pressed={isFollowing}
                    disabled={!canEdit || Boolean(savingId)}
                    onClick={() => handleToggleTopic(topic.id, topic.label)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6558F5]/40 disabled:opacity-60 ${
                      isFollowing
                        ? 'bg-[#6558F5] text-white hover:bg-[#5446E6]'
                        : 'border border-[#E5EAF2] bg-white text-[#334155] hover:border-[#CBD5E1] hover:bg-slate-50'
                    }`}
                  >
                    {isSaving ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : isFollowing ? (
                      <Check className="h-3 w-3" />
                    ) : null}
                    {isFollowing ? 'Following' : 'Follow'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Expanded matches shown ONLY when a topic is selected */}
        {selectedTopicMeta && (
          <div
            id={matchesPanelId}
            role="region"
            aria-label={`${selectedTopicMeta.label} recent matches`}
            className="rounded-xl border border-[#E5EAF2] bg-[#F8FAFC] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF2] pb-2.5">
              <div>
                <h3 className="text-xs font-semibold text-[#182235]">
                  {selectedTopicMeta.label}
                  <span className="ml-2 font-mono-tabular font-normal text-[#64748B]">
                    {selectedTopicGroup?.articles.length ?? 0} recent{' '}
                    {(selectedTopicGroup?.articles.length ?? 0) === 1 ? 'story' : 'stories'}
                  </span>
                </h3>
                <p className="mt-0.5 text-[11px] text-[#64748B]">
                  {selectedTopicMeta.description}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTopicId(null)}
                className="text-[11px] font-medium text-[#64748B] hover:text-[#182235]"
              >
                Close
              </button>
            </div>

            {!selectedTopicGroup || selectedTopicGroup.articles.length === 0 ? (
              <p className="text-xs text-[#64748B]">
                No archived articles match {selectedTopicMeta.label} yet.
              </p>
            ) : (
              <ul className="divide-y divide-[#E5EAF2]">
                {selectedTopicGroup.articles.map((article) => (
                  <li key={article.articleId} className="py-2.5 first:pt-0 last:pb-0">
                    <a
                      href={article.articleUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-baseline gap-1.5 text-xs font-semibold text-[#182235] hover:text-[#6558F5]"
                    >
                      <span>{article.headline}</span>
                      <ExternalLink className="h-3 w-3 shrink-0 self-center text-[#94A3B8]" />
                    </a>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[#64748B]">
                      <span>{article.publisher}</span>
                      <span aria-hidden="true">·</span>
                      <span>{article.primaryCategory}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        {new Date(article.publicationDate).toLocaleDateString()}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
