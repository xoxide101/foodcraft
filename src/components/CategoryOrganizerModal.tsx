import React, { useEffect, useState } from 'react';
import {
  Check,
  Cpu,
  FolderTree,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { api } from '../api.ts';
import {
  classifyRecipeLocally,
  DEFAULT_CATEGORY_TREE,
  suggestCustomCategoriesLocally,
  type CategoryNode,
  type CategorySuggestion,
} from '../categoryEngine.ts';
import type { Recipe, UserSummary } from '../types.ts';

interface CategoryOrganizerModalProps {
  user: UserSummary | null;
  onClose: () => void;
  onSaved: () => void;
  onNotify: (msg: string) => void;
  onRequireAuth: () => void;
}

type SorterEngine = 'browser-nogpu' | 'ollama-local' | 'gemini';

interface ProposedAssignment {
  id: number;
  title: string;
  currentCategory: string;
  currentSubcategory: string;
  category: string;
  subcategory: string;
  reason: string;
  selected: boolean;
}

export function CategoryOrganizerModal({
  user,
  onClose,
  onSaved,
  onNotify,
  onRequireAuth,
}: CategoryOrganizerModalProps) {
  const [engine, setEngine] = useState<SorterEngine>('browser-nogpu');
  const [ollamaUrl, setOllamaUrl] = useState('http://localhost:11434');
  const [ollamaModel, setOllamaModel] = useState('llama3.2:1b');

  const [categoryTree, setCategoryTree] = useState<CategoryNode[]>(() =>
    DEFAULT_CATEGORY_TREE.map((c) => ({ ...c, subcategories: [...c.subcategories] }))
  );
  const [newCatName, setNewCatName] = useState('');
  const [newSubNames, setNewSubNames] = useState('');

  const [ownedRecipes, setOwnedRecipes] = useState<Recipe[]>([]);
  const [loadingRecipes, setLoadingRecipes] = useState(true);

  const [suggestions, setSuggestions] = useState<CategorySuggestion[]>([]);
  const [loadingSuggest, setLoadingSuggest] = useState(false);

  const [assignments, setAssignments] = useState<ProposedAssignment[]>([]);
  const [sorting, setSorting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadOwned() {
      setLoadingRecipes(true);
      try {
        const res = await api.getRecipes({
          scope: user ? 'mine' : 'all',
          sort: 'title_asc',
          page: 1,
          pageSize: 120,
        });
        if (!active) return;
        setOwnedRecipes(res.recipes);

        // Merge any custom categories already present in SQLite into the editable tree
        setCategoryTree((prev) => {
          const map = new Map<string, Set<string>>();
          for (const node of prev) {
            map.set(node.name, new Set(node.subcategories));
          }
          for (const r of res.recipes) {
            if (r.category && r.category !== 'Uncategorized') {
              if (!map.has(r.category)) map.set(r.category, new Set());
              if (r.subcategory) map.get(r.category)!.add(r.subcategory);
            }
          }
          return Array.from(map.entries()).map(([name, subs]) => ({
            name,
            subcategories: Array.from(subs),
          }));
        });
      } catch {
        // ignore
      } finally {
        if (active) setLoadingRecipes(false);
      }
    }
    void loadOwned();
    return () => {
      active = false;
    };
  }, [user?.id]);

  function handleAddCategory(e: React.FormEvent) {
    e.preventDefault();
    const name = newCatName.trim();
    if (!name) return;
    const subs = newSubNames
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    setCategoryTree((prev) => {
      const existing = prev.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        return prev.map((c) =>
          c.name.toLowerCase() === name.toLowerCase()
            ? {
                ...c,
                subcategories: Array.from(new Set([...c.subcategories, ...subs])),
              }
            : c
        );
      }
      return [...prev, { name, subcategories: subs.length > 0 ? subs : ['General'] }];
    });
    setNewCatName('');
    setNewSubNames('');
  }

  function handleRemoveCategory(name: string) {
    setCategoryTree((prev) => prev.filter((c) => c.name !== name));
  }

  function handleAdoptSuggestion(sug: CategorySuggestion) {
    setCategoryTree((prev) => {
      if (prev.some((c) => c.name.toLowerCase() === sug.category.toLowerCase())) return prev;
      return [
        ...prev,
        {
          name: sug.category,
          subcategories: sug.subcategories.length > 0 ? sug.subcategories : ['General'],
        },
      ];
    });
    setSuggestions((prev) => prev.filter((s) => s.category !== sug.category));
    onNotify(`Added category "${sug.category}" to your sorting tree.`);
  }

  async function callLocalOllamaJson(prompt: string): Promise<string> {
    const cleanBase = ollamaUrl.replace(/\/+$/, '');
    const res = await fetch(`${cleanBase}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: ollamaModel.trim() || 'llama3.2:1b',
        prompt,
        format: 'json',
        stream: false,
      }),
    });
    if (!res.ok) {
      throw new Error(`Local Ollama returned HTTP ${res.status}. Ensure Ollama is running with OLLAMA_ORIGINS="*" on your PC.`);
    }
    const data = (await res.json()) as { response?: string };
    return data.response || '{}';
  }

  async function handleSuggestCategories() {
    if (ownedRecipes.length === 0) {
      onNotify('No recipes available to analyze yet.');
      return;
    }
    setLoadingSuggest(true);
    setEngineError(null);
    try {
      if (engine === 'browser-nogpu') {
        const localInputs = ownedRecipes.map((r) => ({
          id: r.id,
          title: r.title,
          cuisine: r.cuisine,
          ingredientsText: r.ingredients.map((i) => i.item).join(' '),
          instructionsText: r.instructions.join(' '),
          lifestyleTags: r.lifestyleTags,
        }));
        const found = suggestCustomCategoriesLocally(localInputs, categoryTree);
        setSuggestions(found);
        if (found.length === 0) {
          onNotify('Your current category tree already covers all patterns detected in these recipes.');
        }
      } else if (engine === 'ollama-local') {
        const titles = ownedRecipes
          .slice(0, 40)
          .map((r) => `- ${r.title} (${r.ingredients.slice(0, 4).map((i) => i.item).join(', ')})`)
          .join('\n');
        const prompt = `Analyze these recipes and suggest 3-5 NEW food categories (each with 2-3 subcategories) NOT in [${categoryTree
          .map((c) => c.name)
          .join(', ')}]. Return strict JSON: {"suggestions":[{"category":"...","subcategories":["..."],"reason":"...","sampleTitles":["..."]}]}\n\nRECIPES:\n${titles}`;
        const raw = await callLocalOllamaJson(prompt);
        const parsed = JSON.parse(raw) as {
          suggestions?: Array<{
            category: string;
            subcategories?: string[];
            reason?: string;
            sampleTitles?: string[];
          }>;
        };
        setSuggestions(
          (parsed.suggestions || []).map((s) => ({
            category: s.category,
            subcategories: s.subcategories || ['General'],
            reason: s.reason || 'Suggested by local Ollama model',
            matchCount: (s.sampleTitles || []).length,
            sampleTitles: s.sampleTitles || [],
          }))
        );
      } else {
        if (!user) {
          onRequireAuth();
          return;
        }
        const res = await api.aiSuggestCategories({
          sampleRecipes: ownedRecipes.slice(0, 60).map((r) => ({
            title: r.title,
            ingredientsSnippet: r.ingredients.map((i) => i.item).join(', ').slice(0, 120),
          })),
          existingCategories: categoryTree.map((c) => c.name),
        });
        setSuggestions(
          res.suggestions.map((s) => ({
            category: s.category,
            subcategories: s.subcategories,
            reason: s.reason,
            matchCount: s.sampleTitles.length,
            sampleTitles: s.sampleTitles,
          }))
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Category suggestion failed.';
      setEngineError(msg);
      onNotify(msg);
    } finally {
      setLoadingSuggest(false);
    }
  }

  async function handleRunClassification() {
    if (ownedRecipes.length === 0) return;
    if (categoryTree.length === 0) {
      onNotify('Add at least one category before sorting.');
      return;
    }

    setSorting(true);
    setEngineError(null);
    try {
      if (engine === 'browser-nogpu') {
        const next: ProposedAssignment[] = ownedRecipes.map((r) => {
          const res = classifyRecipeLocally(
            {
              id: r.id,
              title: r.title,
              cuisine: r.cuisine,
              ingredientsText: r.ingredients.map((i) => i.item).join(' '),
              instructionsText: r.instructions.join(' '),
              lifestyleTags: r.lifestyleTags,
            },
            categoryTree
          );
          return {
            id: r.id,
            title: r.title,
            currentCategory: r.category,
            currentSubcategory: r.subcategory,
            category: res.category,
            subcategory: res.subcategory,
            reason: res.reason,
            selected: true,
          };
        });
        setAssignments(next);
      } else if (engine === 'ollama-local') {
        const taxonomy = categoryTree
          .map((c) => `- ${c.name}: [${c.subcategories.join(', ')}]`)
          .join('\n');
        const batch = ownedRecipes.slice(0, 40);
        const prompt = `Sort every recipe into ONE category and subcategory from this list:\n${taxonomy}\n\nReturn strict JSON: {"assignments":[{"id":1,"category":"...","subcategory":"...","reason":"..."}]}\n\nRECIPES:\n${batch
          .map((r) => `ID ${r.id}: ${r.title} (${r.ingredients.slice(0, 4).map((i) => i.item).join(', ')})`)
          .join('\n')}`;
        const raw = await callLocalOllamaJson(prompt);
        const parsed = JSON.parse(raw) as {
          assignments?: Array<{ id: number; category: string; subcategory: string; reason?: string }>;
        };
        const byId = new Map((parsed.assignments || []).map((a) => [Number(a.id), a]));
        setAssignments(
          batch.map((r) => {
            const hit = byId.get(r.id);
            const fallback = classifyRecipeLocally(
              {
                id: r.id,
                title: r.title,
                ingredientsText: r.ingredients.map((i) => i.item).join(' '),
              },
              categoryTree
            );
            return {
              id: r.id,
              title: r.title,
              currentCategory: r.category,
              currentSubcategory: r.subcategory,
              category: hit?.category || fallback.category,
              subcategory: hit?.subcategory || fallback.subcategory,
              reason: hit?.reason || 'local fallback',
              selected: true,
            };
          })
        );
      } else {
        if (!user) {
          onRequireAuth();
          return;
        }
        const batch = ownedRecipes.slice(0, 60);
        const res = await api.aiSortRecipes({
          recipes: batch.map((r) => ({
            id: r.id,
            title: r.title,
            ingredientsSnippet: r.ingredients.map((i) => i.item).join(', ').slice(0, 120),
          })),
          categoryTree,
        });
        const byId = new Map(res.assignments.map((a) => [Number(a.id), a]));
        setAssignments(
          batch.map((r) => {
            const hit = byId.get(r.id);
            return {
              id: r.id,
              title: r.title,
              currentCategory: r.category,
              currentSubcategory: r.subcategory,
              category: hit?.category || r.category || categoryTree[0].name,
              subcategory: hit?.subcategory || r.subcategory || categoryTree[0].subcategories[0] || '',
              reason: hit?.reason || 'AI assignment',
              selected: true,
            };
          })
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Classification failed.';
      setEngineError(msg);
      onNotify(msg);
    } finally {
      setSorting(false);
    }
  }

  async function handleSaveAssignments() {
    if (!user) {
      onRequireAuth();
      return;
    }
    const chosen = assignments.filter((a) => a.selected);
    if (chosen.length === 0) return;

    setSaving(true);
    try {
      const res = await api.batchCategorizeRecipes(
        chosen.map((a) => ({
          id: a.id,
          category: a.category,
          subcategory: a.subcategory,
        }))
      );
      onSaved();
      onNotify(`Sorted and saved categories for ${res.updated} recipes in local SQLite.`);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save categories.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Category Organizer & Sorter"
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-edge bg-surface shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-edge bg-subtle px-6 py-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-accent-text">
              <FolderTree className="h-4 w-4" />
              <span>Category &amp; Subcategory Organizer</span>
            </div>
            <h2 className="mt-0.5 font-editorial text-xl font-semibold text-ink">
              Suggest Custom Categories &amp; Auto-Sort Your Recipes
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-hover"
            aria-label="Close Category Organizer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* Engine Selector */}
          <div className="space-y-3">
            <div className="text-xs font-semibold text-ink">
              1. Choose Sorting Engine (No-GPU Browser, Local Ollama, or AI)
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {(
                [
                  {
                    id: 'browser-nogpu',
                    title: 'Browser No-GPU Engine',
                    desc: 'Instant 100% offline CPU classifier & pattern suggester (0 MB download).',
                  },
                  {
                    id: 'ollama-local',
                    title: 'Local No-GPU LLM (Ollama)',
                    desc: 'Connect to a local CPU model on your PC (e.g. llama3.2:1b on localhost:11434).',
                  },
                  {
                    id: 'gemini',
                    title: 'AI Culinary Sorter',
                    desc: 'Server-side AI suggestions & semantic sorting for tricky recipes.',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setEngine(opt.id);
                    setEngineError(null);
                  }}
                  className={`rounded-lg border p-3 text-left transition-colors ${
                    engine === opt.id
                      ? 'border-accent bg-subtle'
                      : 'border-edge bg-surface hover:bg-subtle/60'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-semibold text-ink">
                    <span>{opt.title}</span>
                    {opt.id === 'browser-nogpu' ? (
                      <Cpu className="h-3.5 w-3.5 text-accent-text" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-accent-text" />
                    )}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted">{opt.desc}</p>
                </button>
              ))}
            </div>

            {engine === 'ollama-local' && (
              <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-edge bg-subtle p-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-medium text-muted">
                    Local Ollama URL
                  </label>
                  <input
                    type="text"
                    value={ollamaUrl}
                    onChange={(e) => setOllamaUrl(e.target.value)}
                    className="mt-1 w-full rounded border border-edge bg-surface px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-muted">
                    CPU Model Name
                  </label>
                  <input
                    type="text"
                    value={ollamaModel}
                    onChange={(e) => setOllamaModel(e.target.value)}
                    placeholder="llama3.2:1b or qwen2.5:1.5b"
                    className="mt-1 w-full rounded border border-edge bg-surface px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
              </div>
            )}
          </div>

          {engineError && (
            <div className="rounded-lg border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
              {engineError}
            </div>
          )}

          {/* Step 2: Category Tree & Suggestions */}
          <div className="space-y-3 rounded-xl border border-edge bg-subtle p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-ink">
                  2. Your Categories &amp; Subcategories ({categoryTree.length} categories)
                </div>
                <div className="text-[11px] text-muted">
                  Customize categories below or let the engine suggest new ones from your{' '}
                  {ownedRecipes.length} editable recipes.
                </div>
              </div>
              <button
                type="button"
                disabled={loadingSuggest || loadingRecipes}
                onClick={() => void handleSuggestCategories()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-accent/45 bg-surface px-3 py-1.5 text-xs font-medium text-accent-text hover:bg-hover disabled:opacity-60"
              >
                <Wand2 className="h-3.5 w-3.5" />
                <span>{loadingSuggest ? 'Scanning Recipes...' : 'Suggest New Categories'}</span>
              </button>
            </div>

            {/* Suggestions Strip */}
            {suggestions.length > 0 && (
              <div className="space-y-2 rounded-lg border border-accent/25 bg-surface p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-accent-text">
                  Suggested Categories Found in Your Library
                </div>
                <div className="divide-y divide-edge">
                  {suggestions.map((sug) => (
                    <div
                      key={sug.category}
                      className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-ink">
                          {sug.category}{' '}
                          <span className="font-normal text-muted">
                            ({sug.subcategories.join(' · ')})
                          </span>
                        </div>
                        <div className="text-[11px] text-muted">
                          {sug.reason}
                          {sug.sampleTitles.length > 0
                            ? ` — e.g. ${sug.sampleTitles.slice(0, 2).join(', ')}`
                            : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAdoptSuggestion(sug)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-accent px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-accent-hover"
                      >
                        <Plus className="h-3 w-3" />
                        <span>Add to Tree</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Add Custom Category Form */}
            <form onSubmit={handleAddCategory} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="New Category (e.g. Crockpot & Slow Cooker)"
                className="rounded-lg border border-edge bg-surface px-3 py-2 text-xs sm:col-span-5"
              />
              <input
                type="text"
                value={newSubNames}
                onChange={(e) => setNewSubNames(e.target.value)}
                placeholder="Subcategories comma-separated (e.g. Meats, Soups, Sides)"
                className="rounded-lg border border-edge bg-surface px-3 py-2 text-xs sm:col-span-5"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-accent px-3 py-2 text-xs font-medium text-white hover:bg-accent-hover sm:col-span-2"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add</span>
              </button>
            </form>

            {/* Current Active Category Tree */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {categoryTree.map((cat) => (
                <div
                  key={cat.name}
                  className="flex items-start justify-between gap-2 rounded-lg border border-edge bg-surface px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-ink truncate">{cat.name}</div>
                    <div className="mt-0.5 text-[11px] text-muted line-clamp-2">
                      {cat.subcategories.join(' · ') || 'General'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveCategory(cat.name)}
                    className="shrink-0 rounded p-1 text-muted hover:bg-danger-soft hover:text-danger"
                    title={`Remove ${cat.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Step 3: Sort & Preview Table */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-ink">
                3. Classify &amp; Preview Sorting ({ownedRecipes.length} recipes ready)
              </div>
              <button
                type="button"
                disabled={sorting || loadingRecipes || ownedRecipes.length === 0}
                onClick={() => void handleRunClassification()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  {sorting
                    ? 'Sorting Recipes...'
                    : `Run ${
                        engine === 'browser-nogpu'
                          ? 'No-GPU Browser Sort'
                          : engine === 'ollama-local'
                          ? 'Local Ollama Sort'
                          : 'AI Sort'
                      }`}
                </span>
              </button>
            </div>

            {assignments.length > 0 && (
              <div className="max-h-72 overflow-auto rounded-lg border border-edge">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-edge bg-subtle text-[11px] text-muted">
                    <tr>
                      <th className="w-8 px-2.5 py-2">Use</th>
                      <th className="px-2.5 py-2">Recipe Title</th>
                      <th className="px-2.5 py-2">Assigned Category</th>
                      <th className="px-2.5 py-2">Subcategory</th>
                      <th className="px-2.5 py-2">Why</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-edge">
                    {assignments.map((row) => {
                      const catNode = categoryTree.find((c) => c.name === row.category);
                      const subs = catNode?.subcategories || [];
                      return (
                        <tr key={row.id} className="hover:bg-subtle/60">
                          <td className="px-2.5 py-2">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={(e) =>
                                setAssignments((prev) =>
                                  prev.map((a) =>
                                    a.id === row.id ? { ...a, selected: e.target.checked } : a
                                  )
                                )
                              }
                              className="h-3.5 w-3.5 accent-accent"
                            />
                          </td>
                          <td className="max-w-[200px] truncate px-2.5 py-2 font-medium text-ink">
                            {row.title}
                          </td>
                          <td className="px-2.5 py-2">
                            <select
                              value={row.category}
                              onChange={(e) => {
                                const nextCat = e.target.value;
                                const firstSub =
                                  categoryTree.find((c) => c.name === nextCat)?.subcategories[0] ||
                                  '';
                                setAssignments((prev) =>
                                  prev.map((a) =>
                                    a.id === row.id
                                      ? { ...a, category: nextCat, subcategory: firstSub }
                                      : a
                                  )
                                );
                              }}
                              className="w-full rounded border border-edge bg-surface px-2 py-1 text-[11px]"
                            >
                              {categoryTree.map((c) => (
                                <option key={c.name} value={c.name}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2.5 py-2">
                            <select
                              value={row.subcategory}
                              onChange={(e) =>
                                setAssignments((prev) =>
                                  prev.map((a) =>
                                    a.id === row.id ? { ...a, subcategory: e.target.value } : a
                                  )
                                )
                              }
                              className="w-full rounded border border-edge bg-surface px-2 py-1 text-[11px]"
                            >
                              {!subs.includes(row.subcategory) && row.subcategory && (
                                <option value={row.subcategory}>{row.subcategory}</option>
                              )}
                              {subs.map((s) => (
                                <option key={s} value={s}>
                                  {s}
                                </option>
                              ))}
                              {subs.length === 0 && <option value="">General</option>}
                            </select>
                          </td>
                          <td className="max-w-[160px] truncate px-2.5 py-2 text-[11px] text-muted">
                            {row.reason}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-edge bg-subtle px-6 py-3.5">
          <div className="text-xs text-muted">
            {assignments.length > 0
              ? `${assignments.filter((a) => a.selected).length} of ${assignments.length} selected to save`
              : 'Run sort above to preview category assignments before saving.'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-edge bg-surface px-3.5 py-2 text-xs font-medium text-ink"
            >
              Close
            </button>
            <button
              type="button"
              disabled={saving || assignments.filter((a) => a.selected).length === 0}
              onClick={() => void handleSaveAssignments()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Apply Categories to Local SQLite'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
