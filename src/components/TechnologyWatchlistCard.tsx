import React, { useMemo, useState } from 'react';
import { Bell, Check, ExternalLink, Loader2 } from 'lucide-react';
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
  const [savingId, setSavingId] = useState<TechnologyWatchlistTopicId | null>(null);
  const [localWatched, setLocalWatched] = useState<TechnologyWatchlistTopicId[] | null>(null);

  const effectiveWatched = localWatched ?? watchedTopics;
  const watchedSet = useMemo(() => new Set(effectiveWatched), [effectiveWatched]);

  // Count how many articles in the archive match each predefined topic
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

  const matchGroups = useMemo(
    () => groupWatchlistMatches(archive, effectiveWatched, { maxPerTopic: 3 }),
    [archive, effectiveWatched]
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

  return (
    <section className="rounded-xl border border-[#E5EAF2] bg-white">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5EAF2] px-5 py-4">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#182235] inline-flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#6558F5]" />
            Technology Watchlist
          </h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Follow predefined technology areas. Matching new stories are surfaced automatically in your daily briefing.
          </p>
        </div>
        <span className="font-mono-tabular text-[11px] font-medium text-[#64748B]">
          {effectiveWatched.length} / {TECHNOLOGY_WATCHLIST_TOPICS.length} followed
          {!canEdit ? ' · Read-only' : ''}
        </span>
      </div>

      <div className="p-5 space-y-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {TECHNOLOGY_WATCHLIST_TOPICS.map((topic) => {
            const isFollowing = watchedSet.has(topic.id);
            const count = topicCounts.get(topic.id) || 0;
            const isSaving = savingId === topic.id;

            return (
              <div
                key={topic.id}
                className={`flex flex-col justify-between rounded-xl border p-3.5 transition-colors ${
                  isFollowing
                    ? 'border-[#6558F5]/40 bg-[#F5F4FF]'
                    : 'border-[#E5EAF2] bg-[#F8FAFC]'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-xs font-semibold text-[#182235]">{topic.label}</h3>
                    <span className="shrink-0 font-mono-tabular text-[11px] text-[#64748B]">
                      {count} {count === 1 ? 'match' : 'matches'}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-[#64748B]">
                    {topic.description}
                  </p>
                </div>

                <div className="mt-3 flex items-center justify-end">
                  <button
                    type="button"
                    disabled={!canEdit || Boolean(savingId)}
                    onClick={() => handleToggleTopic(topic.id, topic.label)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                      isFollowing
                        ? 'bg-[#6558F5] text-white hover:bg-[#5446E6]'
                        : 'border border-[#E5EAF2] bg-white text-[#334155] hover:bg-slate-50'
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

        {/* Recent Matches Preview */}
        {effectiveWatched.length > 0 && (
          <div className="border-t border-[#E5EAF2] pt-4 space-y-3">
            <h3 className="text-xs font-semibold text-[#182235]">
              Recent Matches Across Followed Areas
            </h3>
            {matchGroups.length === 0 ? (
              <p className="text-xs text-[#64748B]">
                No archived articles match your followed technology areas yet. Future matching stories will appear here and in your daily briefing.
              </p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {matchGroups.map((group) => (
                  <div
                    key={group.topic.id}
                    className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-3.5 space-y-2"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-[#6558F5]">
                        {group.topic.label}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[#64748B]">
                        {group.articles.length} shown
                      </span>
                    </div>
                    <ul className="space-y-1.5">
                      {group.articles.map((article) => (
                        <li key={article.articleId} className="text-xs leading-snug">
                          <a
                            href={article.articleUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-baseline gap-1 font-medium text-[#182235] hover:text-[#6558F5]"
                          >
                            <span>{article.headline}</span>
                            <ExternalLink className="h-3 w-3 shrink-0 self-center text-[#94A3B8]" />
                          </a>
                          <div className="text-[11px] text-[#64748B]">
                            {article.publisher} ·{' '}
                            <span className="font-mono-tabular">
                              {new Date(article.publicationDate).toLocaleDateString()}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
