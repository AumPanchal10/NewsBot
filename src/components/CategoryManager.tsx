import React, { useState } from 'react';
import { api } from '../lib/api';
import { MEDIA_SUBCATEGORIES, SECONDARY_TAGS } from '../server/config';
import type { CategoryRuleConfig } from '../shared/types';

interface CategoryManagerProps {
  categories: CategoryRuleConfig[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const CategoryManager: React.FC<CategoryManagerProps> = ({
  categories,
  onRefresh,
  onNotify,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [keywordInput, setKeywordInput] = useState('');
  const [weightInput, setWeightInput] = useState<number>(1);
  const [saving, setSaving] = useState(false);

  const startEdit = (cat: CategoryRuleConfig) => {
    setEditingId(cat.id);
    setKeywordInput(cat.keywords.join(', '));
    setWeightInput(cat.priorityWeight);
  };

  const handleToggleEnabled = async (cat: CategoryRuleConfig) => {
    try {
      await api.updateCategory(cat.id, { enabled: !cat.enabled });
      await onRefresh();
      onNotify(`${cat.category} ${cat.enabled ? 'disabled' : 'enabled'}.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update category.', 'error');
    }
  };

  const handleSaveRules = async (catId: string) => {
    setSaving(true);
    try {
      const keywords = keywordInput
        .split(',')
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);
      await api.updateCategory(catId, {
        priorityWeight: weightInput,
        keywords,
      });
      await onRefresh();
      setEditingId(null);
      onNotify('Category rules and priority weight updated.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save rules.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#182235]">Categories &amp; Classification Rules</h1>
        <p className="mt-1 text-sm text-[#64748B]">
          Deterministic, transparent keyword and weight rules — zero paid AI APIs required.
        </p>
      </div>

      {/* Primary 6 Categories */}
      <div className="space-y-4">
        {categories.map((cat) => {
          const isEditing = editingId === cat.id;
          return (
            <div key={cat.id} className="rounded-xl border border-[#E5EAF2] bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2.5">
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-sm"
                      style={{ backgroundColor: cat.accentColor }}
                      aria-hidden="true"
                    />
                    <h2 className="font-display text-base font-semibold text-[#182235]">
                      Group {cat.groupCode} · {cat.category}
                    </h2>
                    <span className="font-mono-tabular text-xs text-[#64748B]">
                      Weight {cat.priorityWeight.toFixed(2)}×
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#64748B]">{cat.description}</p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => (isEditing ? setEditingId(null) : startEdit(cat))}
                    className="rounded-lg border border-[#E5EAF2] px-3 py-1.5 text-xs font-medium text-[#182235] hover:bg-slate-50"
                  >
                    {isEditing ? 'Cancel Edit' : 'Edit Rules'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleEnabled(cat)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      cat.enabled
                        ? 'bg-emerald-50 text-[#21A67A] hover:bg-emerald-100'
                        : 'bg-slate-100 text-[#64748B] hover:bg-slate-200'
                    }`}
                  >
                    {cat.enabled ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
              </div>

              {!isEditing ? (
                <div className="mt-3 text-xs leading-relaxed text-[#475569]">
                  <span className="font-semibold text-[#182235]">Rule keywords: </span>
                  {cat.keywords.join(' · ')}
                </div>
              ) : (
                <div className="mt-4 space-y-3 border-t border-[#E5EAF2] pt-4">
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#182235]">
                        Priority Multiplier (0.5 – 2.5)
                      </label>
                      <input
                        type="number"
                        step="0.05"
                        min="0.5"
                        max="2.5"
                        value={weightInput}
                        onChange={(e) => setWeightInput(Number(e.target.value) || 1)}
                        className="font-mono-tabular mt-1 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-[#182235]">
                        Comma-Separated Keywords
                      </label>
                      <input
                        type="text"
                        value={keywordInput}
                        onChange={(e) => setKeywordInput(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleSaveRules(cat.id)}
                      className="rounded-lg bg-[#6558F5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5446E6]"
                    >
                      {saving ? 'Saving…' : 'Save Category Rules'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Media & Entertainment D1-D8 Subcategories + Secondary Tags */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-[#E5EAF2] bg-white p-5">
          <h2 className="font-display text-base font-semibold text-[#182235]">
            Media &amp; Entertainment Subcategories (D1–D8)
          </h2>
          <p className="mt-1 text-xs text-[#64748B]">
            Articles matching these signals receive elevated Media Relevance scores (0–100).
          </p>
          <div className="mt-4 divide-y divide-[#E5EAF2]">
            {MEDIA_SUBCATEGORIES.map((sub) => (
              <div key={sub.code} className="py-2.5 text-xs">
                <div className="font-semibold text-[#182235]">
                  {sub.code}. {sub.name}
                </div>
                <div className="mt-0.5 text-[#64748B]">{sub.keywords.join(' · ')}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-[#E5EAF2] bg-white p-5">
          <h2 className="font-display text-base font-semibold text-[#182235]">
            Secondary Technical &amp; Domain Tags
          </h2>
          <p className="mt-1 text-xs text-[#64748B]">
            Articles receive one primary category plus up to 6 rule-matched secondary tags.
          </p>
          <div className="mt-4 divide-y divide-[#E5EAF2]">
            {SECONDARY_TAGS.map((t) => (
              <div key={t.tag} className="flex items-baseline justify-between gap-4 py-2 text-xs">
                <span className="font-semibold text-[#182235] whitespace-nowrap">{t.tag}</span>
                <span className="truncate text-right text-[#64748B]">{t.keywords.join(', ')}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
