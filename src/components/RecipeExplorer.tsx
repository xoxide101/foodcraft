import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Dices,
  Eye,
  Fingerprint,
  FolderTree,
  Globe,
  LayoutGrid,
  List,
  Lock,
  Maximize2,
  Rows3,
  Search,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api.ts';
import { DEFAULT_CATEGORY_TREE } from '../categoryEngine.ts';
import {
  CUISINE_OPTIONS,
  LIFESTYLE_PROFILES,
  type CategorySummaryRow,
  type Recipe,
  type RecipeCollection,
  type RecipeSortMode,
  type SharePermission,
  type SourceListSummary,
  type UserSummary,
  type Visibility,
} from '../types.ts';
import { AlphabetIndexRail } from './AlphabetIndexRail.tsx';
import { CategoryOrganizerModal } from './CategoryOrganizerModal.tsx';

interface DirectoryUser {
  id: number;
  username: string;
  displayName: string;
  email: string;
  role: 'owner' | 'member';
}

interface RecipeExplorerProps {
  user: UserSummary | null;
  collections: RecipeCollection[];
  directoryUsers: DirectoryUser[];
  refreshSignal: number;
  onRemixRecipe: (recipe: Recipe) => void;
  onDataMutated: () => void;
  onNotify: (message: string) => void;
  onRequireAuth: () => void;
}

function VisibilityMeta({ visibility, sharedCount }: { visibility: Visibility; sharedCount?: number }) {
  if (visibility === 'public') {
    return (
      <span className="inline-flex items-center gap-1 text-success">
        <Globe className="h-3 w-3" />
        <span>Public</span>
      </span>
    );
  }
  if (visibility === 'shared') {
    return (
      <span className="inline-flex items-center gap-1 text-warning">
        <Users className="h-3 w-3" />
        <span>Shared{sharedCount ? ` (${sharedCount})` : ''}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-muted">
      <Lock className="h-3 w-3" />
      <span>Private</span>
    </span>
  );
}

export function RecipeExplorer({
  user,
  collections,
  directoryUsers,
  refreshSignal,
  onRemixRecipe,
  onDataMutated,
  onNotify,
  onRequireAuth,
}: RecipeExplorerProps) {
  const [scope, setScope] = useState<'all' | 'mine' | 'shared' | 'public' | 'remixes'>('all');
  const [query, setQuery] = useState('');
  const [includeIng, setIncludeIng] = useState('');
  const [excludeIng, setExcludeIng] = useState('');
  const [lifestyle, setLifestyle] = useState('');
  const [cuisine, setCuisine] = useState('All');
  const [category, setCategory] = useState('All');
  const [subcategory, setSubcategory] = useState('All');
  const [startsWith, setStartsWith] = useState('');
  const [sortMode, setSortMode] = useState<RecipeSortMode>('title_asc');
  const [maxMinutes, setMaxMinutes] = useState<number>(0);
  const [collectionId, setCollectionId] = useState<number>(0);
  const [sourceBatchFilter, setSourceBatchFilter] = useState<string>('All');
  const [viewMode, setViewMode] = useState<'index' | 'preview' | 'list'>('index');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState(1);

  const [categorySummary, setCategorySummary] = useState<CategorySummaryRow[]>([]);
  const [sourceLists, setSourceLists] = useState<SourceListSummary[]>([]);
  const [letterCounts, setLetterCounts] = useState<Record<string, number>>({});
  const [showOrganizer, setShowOrganizer] = useState(false);

  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});

  // Full Expanded Recipe Reader state
  const [selectedRecipe, setSelectedRecipe] = useState<Recipe | null>(null);
  const [servingsScale, setServingsScale] = useState(1);
  const [checkedIngredients, setCheckedIngredients] = useState<Record<number, boolean>>({});
  const [completedSteps, setCompletedSteps] = useState<Record<number, boolean>>({});
  const [editVisibility, setEditVisibility] = useState<Visibility>('private');
  const [editCategory, setEditCategory] = useState('');
  const [editSubcategory, setEditSubcategory] = useState('');
  const [shareSelections, setShareSelections] = useState<Record<number, SharePermission>>({});
  const [savingAccess, setSavingAccess] = useState(false);
  const [identityOpen, setIdentityOpen] = useState(false);
  const [similarMatches, setSimilarMatches] = useState<
    Awaited<ReturnType<typeof api.getSimilarRecipes>>['matches'] | null
  >(null);
  const [loadingSimilar, setLoadingSimilar] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([api.getCategorySummary(), api.getSourceLists()])
      .then(([catRes, listRes]) => {
        if (!active) return;
        setCategorySummary(catRes.categories);
        setSourceLists(listRes.lists);
      })
      .catch(() => {
        // non-fatal
      });
    return () => {
      active = false;
    };
  }, [user?.id, refreshSignal]);

  const categoryOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of categorySummary) {
      counts.set(row.category, (counts.get(row.category) || 0) + row.count);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [categorySummary]);

  const subcategoryOptions = useMemo(() => {
    const filtered =
      category === 'All'
        ? categorySummary
        : categorySummary.filter((r) => r.category.toLowerCase() === category.toLowerCase());
    const counts = new Map<string, number>();
    for (const row of filtered) {
      if (!row.subcategory) continue;
      counts.set(row.subcategory, (counts.get(row.subcategory) || 0) + row.count);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [categorySummary, category]);

  const totalAcrossLetters = useMemo(() => {
    return Object.values(letterCounts).reduce((sum, count) => sum + count, 0);
  }, [letterCounts]);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (scope !== 'all') n += 1;
    if (includeIng.trim()) n += 1;
    if (excludeIng.trim()) n += 1;
    if (lifestyle) n += 1;
    if (cuisine !== 'All') n += 1;
    if (category !== 'All') n += 1;
    if (subcategory !== 'All') n += 1;
    if (maxMinutes > 0) n += 1;
    if (collectionId > 0) n += 1;
    if (sourceBatchFilter !== 'All') n += 1;
    return n;
  }, [
    scope,
    includeIng,
    excludeIng,
    lifestyle,
    cuisine,
    category,
    subcategory,
    maxMinutes,
    collectionId,
    sourceBatchFilter,
  ]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.getRecipes({
          scope,
          q: query,
          include: includeIng,
          exclude: excludeIng,
          lifestyle,
          cuisine,
          category,
          subcategory,
          startsWith,
          sort: sortMode,
          maxMinutes,
          collectionId,
          sourceBatch: sourceBatchFilter !== 'All' ? sourceBatchFilter : undefined,
          page,
          pageSize: viewMode === 'list' ? 50 : viewMode === 'index' ? 30 : 20,
        });
        if (!active) return;
        setRecipes(res.recipes);
        setTotal(res.total);
        setTotalPages(res.totalPages);
        if (res.letterCounts) {
          setLetterCounts(res.letterCounts);
        }
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to query local SQLite database.');
      } finally {
        if (active) setLoading(false);
      }
    }, 140);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    scope,
    query,
    includeIng,
    excludeIng,
    lifestyle,
    cuisine,
    category,
    subcategory,
    startsWith,
    sortMode,
    maxMinutes,
    collectionId,
    sourceBatchFilter,
    page,
    viewMode,
    user?.id,
    refreshSignal,
  ]);

  const openRecipe = useCallback((recipe: Recipe) => {
    setSelectedRecipe(recipe);
    setServingsScale(1);
    setCheckedIngredients({});
    setCompletedSteps({});
    setEditVisibility(recipe.visibility);
    setEditCategory(recipe.category || 'Uncategorized');
    setEditSubcategory(recipe.subcategory || '');
    const map: Record<number, SharePermission> = {};
    recipe.sharedWith.forEach((g) => {
      map[g.userId] = g.permission;
    });
    setShareSelections(map);
    setSimilarMatches(null);
  }, []);

  const selectedIndex = useMemo(() => {
    if (!selectedRecipe) return -1;
    return recipes.findIndex((r) => r.id === selectedRecipe.id);
  }, [recipes, selectedRecipe]);

  const goToNeighborRecipe = useCallback(
    (delta: number) => {
      if (selectedIndex < 0) return;
      const nextIdx = selectedIndex + delta;
      if (nextIdx >= 0 && nextIdx < recipes.length) {
        openRecipe(recipes[nextIdx]);
      }
    },
    [selectedIndex, recipes, openRecipe]
  );

  // Global keyboard shortcuts: '/' focuses search, Escape closes drawer, ArrowLeft/Right flips open recipe cards
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape' && selectedRecipe) {
        setSelectedRecipe(null);
        return;
      }

      if (selectedRecipe && !isTyping) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          goToNeighborRecipe(-1);
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          goToNeighborRecipe(1);
          return;
        }
      }

      if (e.key === '/' && !isTyping && !selectedRecipe && !showOrganizer) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedRecipe, showOrganizer, goToNeighborRecipe]);

  function resetAllFilters() {
    setScope('all');
    setQuery('');
    setIncludeIng('');
    setExcludeIng('');
    setSourceBatchFilter('All');
    setLifestyle('');
    setCuisine('All');
    setCategory('All');
    setSubcategory('All');
    setStartsWith('');
    setMaxMinutes(0);
    setCollectionId(0);
    setPage(1);
  }

  function pickRandomRecipe() {
    if (recipes.length === 0) return;
    const picked = recipes[Math.floor(Math.random() * recipes.length)];
    openRecipe(picked);
  }

  async function handleCopyIngredients(recipe: Recipe) {
    const lines = recipe.ingredients.map((ing) => {
      const amt = ing.amount
        ? servingsScale !== 1
          ? `${servingsScale}× ${ing.amount} `
          : `${ing.amount} `
        : '';
      return `- ${amt}${ing.item}${ing.notes ? ` (${ing.notes})` : ''}`;
    });
    const text = `${recipe.title} — Ingredients (${Math.max(1, Math.round(recipe.servings * servingsScale))} servings)\n${lines.join('\n')}`;
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`Copied ${recipe.ingredients.length} ingredients to clipboard.`);
    } catch {
      onNotify('Clipboard copy was blocked by browser permissions.');
    }
  }

  async function handleCopyFullRecipe(recipe: Recipe) {
    const ingLines = recipe.ingredients.map((ing) => {
      const amt = ing.amount
        ? servingsScale !== 1
          ? `${servingsScale}× ${ing.amount} `
          : `${ing.amount} `
        : '';
      return `- ${amt}${ing.item}${ing.notes ? ` (${ing.notes})` : ''}`;
    });
    const stepLines = recipe.instructions.map((s, i) => `${i + 1}. ${s}`);
    const text = [
      recipe.title,
      `${recipe.category}${recipe.subcategory ? ` / ${recipe.subcategory}` : ''} · ${recipe.cuisine} · ${recipe.prepMinutes + recipe.cookMinutes} min`,
      '',
      'Ingredients:',
      ...ingLines,
      '',
      'Method:',
      ...stepLines,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`Copied full recipe "${recipe.title}" to clipboard.`);
    } catch {
      onNotify('Clipboard copy was blocked by browser permissions.');
    }
  }

  async function handleCopyIdentityValue(label: string, value: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      onNotify(`Copied ${label}: ${value}`);
    } catch {
      onNotify('Clipboard copy was blocked by browser permissions.');
    }
  }

  async function handleFindSimilar(recipeId: number) {
    setLoadingSimilar(true);
    try {
      const res = await api.getSimilarRecipes(recipeId);
      setSimilarMatches(res.matches);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not check similar recipes.');
    } finally {
      setLoadingSimilar(false);
    }
  }

  async function handleSaveAccess() {
    if (!selectedRecipe) return;
    setSavingAccess(true);
    try {
      const grants = Object.entries(shareSelections).map(([uid, permission]) => ({
        userId: Number(uid),
        permission,
      }));
      await api.updateRecipe(selectedRecipe.id, {
        visibility: editVisibility,
        category: editCategory.trim() || 'Uncategorized',
        subcategory: editSubcategory.trim(),
      });
      const res = await api.updateRecipeShares(selectedRecipe.id, {
        visibility: editVisibility,
        grants,
      });
      setSelectedRecipe(res.recipe);
      onDataMutated();
      onNotify(`Saved category & access settings for "${res.recipe.title}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update recipe settings.');
    } finally {
      setSavingAccess(false);
    }
  }

  async function handleDeleteRecipe(id: number) {
    try {
      await api.deleteRecipe(id);
      setSelectedRecipe(null);
      onDataMutated();
      onNotify('Recipe removed from local SQLite database.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete recipe.');
    }
  }

  function toggleShareUser(targetId: number) {
    setShareSelections((prev) => {
      const next = { ...prev };
      if (next[targetId]) {
        delete next[targetId];
      } else {
        next[targetId] = 'remix';
      }
      return next;
    });
  }

  const otherUsers = directoryUsers.filter((u) => u.id !== user?.id);
  const hasAnyFilter = Boolean(query || startsWith || activeFilterCount > 0);
  const completedStepCount = Object.values(completedSteps).filter(Boolean).length;

  return (
    <div className="space-y-3">
      {/* Slim Single-Row Collapsible Control Bar */}
      <div className="rounded-lg border border-edge bg-surface">
        <div className="flex flex-wrap items-center gap-2 px-2.5 py-2">
          {/* Compact Search Input */}
          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search titles, ingredients, #ID, FC-UID, or checksum…  (/)"
              aria-label="Search recipes"
              className="w-full rounded-md border border-edge bg-subtle py-1.5 pl-8 pr-7 text-xs text-ink placeholder:text-muted/75 focus:border-accent focus:bg-surface focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setPage(1);
                }}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Sort Selector */}
          <div className="inline-flex items-center gap-1 rounded-md border border-edge bg-subtle px-2 py-1.5">
            <ArrowUpDown className="h-3 w-3 text-muted shrink-0" />
            <select
              value={sortMode}
              onChange={(e) => {
                setSortMode(e.target.value as RecipeSortMode);
                setPage(1);
              }}
              aria-label="Sort recipes"
              className="bg-transparent text-xs font-medium text-ink focus:outline-none"
            >
              <option value="title_asc">0–9, A–Z</option>
              <option value="title_desc">Z–A, 9–0</option>
              <option value="category_asc">Category → Sub</option>
              <option value="time_asc">Quickest</option>
              <option value="newest">Newest</option>
            </select>
          </div>

          {/* 3-Way Compact View Switcher */}
          <div className="inline-flex items-center rounded-md bg-subtle p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setViewMode('index');
                setPage(1);
              }}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 font-medium whitespace-nowrap transition-colors ${
                viewMode === 'index'
                  ? 'bg-surface text-ink shadow-2xs'
                  : 'text-muted hover:text-ink'
              }`}
              title="Compact Index Cards"
            >
              <Rows3 className="h-3 w-3" />
              <span className="hidden sm:inline">Cards</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('preview');
                setPage(1);
              }}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 font-medium whitespace-nowrap transition-colors ${
                viewMode === 'preview'
                  ? 'bg-surface text-ink shadow-2xs'
                  : 'text-muted hover:text-ink'
              }`}
              title="Preview Tiles"
            >
              <LayoutGrid className="h-3 w-3" />
              <span className="hidden sm:inline">Preview</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('list');
                setPage(1);
              }}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 font-medium whitespace-nowrap transition-colors ${
                viewMode === 'list'
                  ? 'bg-surface text-ink shadow-2xs'
                  : 'text-muted hover:text-ink'
              }`}
              title="Dense List"
            >
              <List className="h-3 w-3" />
              <span className="hidden sm:inline">List</span>
            </button>
          </div>

          {/* Collapsible Filters Toggle */}
          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            aria-expanded={filtersOpen}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              filtersOpen || activeFilterCount > 0
                ? 'border-accent/55 bg-accent-soft text-accent-text'
                : 'border-edge bg-surface text-ink hover:bg-subtle'
            }`}
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>
              Filters{activeFilterCount > 0 ? ` · ${activeFilterCount}` : ''}
            </span>
            <ChevronDown
              className={`h-3 w-3 transition-transform duration-150 ${filtersOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {/* Category Sorter Trigger */}
          <button
            type="button"
            onClick={() => setShowOrganizer(true)}
            title="Category Organizer & Sorter (No-GPU / Ollama / AI)"
            className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs font-medium text-accent-text hover:bg-hover whitespace-nowrap transition-colors"
          >
            <FolderTree className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Category Sorter</span>
          </button>

          {/* Random Pick ("Surprise Me") */}
          <button
            type="button"
            disabled={recipes.length === 0}
            onClick={pickRandomRecipe}
            title="Open a random recipe from this view"
            aria-label="Open a random recipe"
            className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2 py-1.5 text-xs font-medium text-muted hover:bg-hover hover:text-ink disabled:opacity-40 transition-colors"
          >
            <Dices className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Random</span>
          </button>

          {/* Live Tabular Count */}
          <span className="ml-auto font-mono text-[11px] text-muted tabular-nums whitespace-nowrap pl-1">
            {total.toLocaleString()} {total === 1 ? 'item' : 'items'}
          </span>
        </div>

        {/* Quiet Active Filter Strip when Filters Panel is Collapsed */}
        {!filtersOpen && hasAnyFilter && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-edge bg-subtle/80 px-3 py-1.5 text-[11px] text-muted">
            {startsWith && (
              <span>
                Index: <strong className="font-mono text-accent-text">{startsWith}</strong>
              </span>
            )}
            {scope !== 'all' && (
              <span>
                Scope: <strong className="text-ink capitalize">{scope}</strong>
              </span>
            )}
            {category !== 'All' && (
              <span>
                Category: <strong className="text-accent-text">{category}</strong>
                {subcategory !== 'All' ? ` / ${subcategory}` : ''}
              </span>
            )}
            {cuisine !== 'All' && <span>Cuisine: {cuisine}</span>}
            {lifestyle && <span>Lifestyle: {lifestyle}</span>}
            {maxMinutes > 0 && <span className="font-mono">≤ {maxMinutes}m</span>}
            {sourceBatchFilter !== 'All' && (
              <span>
                List: <strong className="font-mono text-ink">{sourceBatchFilter}</strong>
              </span>
            )}
            {includeIng && <span>Include: {includeIng}</span>}
            {excludeIng && <span>Exclude: {excludeIng}</span>}
            <button
              type="button"
              onClick={resetAllFilters}
              className="ml-auto font-medium text-accent-text hover:underline"
            >
              Reset all
            </button>
          </div>
        )}

        {/* Collapsible Section Menu: Scope, Quick Categories, Include/Exclude & Facets */}
        {filtersOpen && (
          <div className="border-t border-edge bg-subtle/60 px-3 py-2.5 space-y-2.5">
            {/* Row 1: Scope Tabs + Ingredient Include/Exclude */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex flex-wrap items-center gap-0.5 rounded-md bg-subtle p-0.5">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'mine', label: 'My Vault', authOnly: true },
                    { id: 'shared', label: 'Shared', authOnly: true },
                    { id: 'public', label: 'Public' },
                    { id: 'remixes', label: 'Remixes' },
                  ] as const
                ).map((tab) => {
                  const disabled = 'authOnly' in tab && tab.authOnly && !user;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        if (disabled) {
                          onRequireAuth();
                          return;
                        }
                        setScope(tab.id);
                        setPage(1);
                      }}
                      className={`whitespace-nowrap rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        scope === tab.id
                          ? 'bg-surface text-ink shadow-2xs'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <input
                type="text"
                value={includeIng}
                onChange={(e) => {
                  setIncludeIng(e.target.value);
                  setPage(1);
                }}
                placeholder="Include ingredients (e.g. garlic, corn)"
                className="min-w-[170px] flex-1 rounded-md border border-edge bg-surface px-2.5 py-1 text-xs text-ink placeholder:text-muted/75 focus:border-accent focus:outline-none"
              />

              <input
                type="text"
                value={excludeIng}
                onChange={(e) => {
                  setExcludeIng(e.target.value);
                  setPage(1);
                }}
                placeholder="Exclude (e.g. nuts, dairy)"
                className="min-w-[150px] flex-1 rounded-md border border-edge bg-surface px-2.5 py-1 text-xs text-ink placeholder:text-muted/75 focus:border-accent focus:outline-none"
              />
            </div>

            {/* Row 2: One-Click Category Strip */}
            {categoryOptions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setCategory('All');
                    setSubcategory('All');
                    setPage(1);
                  }}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    category === 'All'
                      ? 'bg-accent text-white'
                      : 'border border-edge bg-surface text-muted hover:text-ink'
                  }`}
                >
                  All Categories
                </button>
                {categoryOptions.map((c) => {
                  const active = category.toLowerCase() === c.name.toLowerCase();
                  return (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() => {
                        setCategory(active ? 'All' : c.name);
                        setSubcategory('All');
                        setPage(1);
                      }}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-accent text-white'
                          : 'border border-edge bg-surface text-ink hover:border-accent/55'
                      }`}
                    >
                      <span>{c.name}</span>
                      <span
                        className={`ml-1 font-mono text-[10px] tabular-nums ${
                          active ? 'text-white/80' : 'text-muted'
                        }`}
                      >
                        {c.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Row 3: Fine-Grained Dropdown Facets */}
            <div className="flex flex-wrap items-center gap-2">
              {subcategoryOptions.length > 0 && (
                <select
                  value={subcategory}
                  onChange={(e) => {
                    setSubcategory(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by subcategory"
                  className="rounded-md border border-edge bg-surface px-2 py-1 text-xs text-ink focus:border-accent focus:outline-none"
                >
                  <option value="All">All Subcategories</option>
                  {subcategoryOptions.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name} ({s.count})
                    </option>
                  ))}
                </select>
              )}

              <select
                value={lifestyle}
                onChange={(e) => {
                  setLifestyle(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by lifestyle"
                className="rounded-md border border-edge bg-surface px-2 py-1 text-xs text-ink focus:border-accent focus:outline-none"
              >
                <option value="">All Lifestyles</option>
                {LIFESTYLE_PROFILES.map((lp) => (
                  <option key={lp} value={lp}>
                    {lp}
                  </option>
                ))}
              </select>

              <select
                value={cuisine}
                onChange={(e) => {
                  setCuisine(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by cuisine"
                className="rounded-md border border-edge bg-surface px-2 py-1 text-xs text-ink focus:border-accent focus:outline-none"
              >
                <option value="All">All Cuisines</option>
                {CUISINE_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              {sourceLists.length > 0 && (
                <select
                  value={sourceBatchFilter}
                  onChange={(e) => {
                    setSourceBatchFilter(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by import source list"
                  className="max-w-[240px] rounded-md border border-edge bg-surface px-2 py-1 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                >
                  <option value="All">All Import Lists</option>
                  {sourceLists.map((list) => (
                    <option key={`${list.ownerId}:${list.sourceBatch}`} value={list.sourceBatch}>
                      {list.sourceBatch} ({list.recipeCount.toLocaleString()})
                    </option>
                  ))}
                </select>
              )}

              <select
                value={maxMinutes}
                onChange={(e) => {
                  setMaxMinutes(Number(e.target.value));
                  setPage(1);
                }}
                aria-label="Filter by max time"
                className="rounded-md border border-edge bg-surface px-2 py-1 text-xs text-ink focus:border-accent focus:outline-none"
              >
                <option value={0}>Any Time</option>
                <option value={20}>Under 20m</option>
                <option value={30}>Under 30m</option>
                <option value={45}>Under 45m</option>
                <option value={60}>Under 60m</option>
              </select>

              {collections.length > 0 && (
                <select
                  value={collectionId}
                  onChange={(e) => {
                    setCollectionId(Number(e.target.value));
                    setPage(1);
                  }}
                  aria-label="Filter by collection"
                  className="rounded-md border border-edge bg-surface px-2 py-1 text-xs text-ink focus:border-accent focus:outline-none"
                >
                  <option value={0}>All Collections</option>
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.recipeCount})
                    </option>
                  ))}
                </select>
              )}

              {hasAnyFilter && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="ml-auto text-xs font-medium text-accent-text hover:underline"
                >
                  Reset all
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Main Split: Animated Left 0–9 · A–Z Index Rail + Condensed Recipe Viewport */}
      <div className="flex flex-col gap-3 md:flex-row md:items-start">
        <AlphabetIndexRail
          activeLetter={startsWith}
          letterCounts={letterCounts}
          totalAccessible={totalAcrossLetters || total}
          onSelect={(letter) => {
            setStartsWith(letter);
            setPage(1);
          }}
        />

        <div className="min-w-0 flex-1 space-y-3">
          {error && (
            <div className="rounded-lg border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
              {error}
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
              {Array.from({ length: 10 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-36 animate-pulse rounded-lg border border-edge bg-surface"
                />
              ))}
            </div>
          ) : recipes.length === 0 ? (
            <div className="rounded-lg border border-edge bg-surface p-10 text-center">
              <h3 className="font-editorial text-lg font-medium text-ink">
                {startsWith
                  ? `No recipes starting with "${startsWith}" in this filter`
                  : 'No matching recipes in this scope'}
              </h3>
              <p className="mx-auto mt-1.5 max-w-md text-xs text-muted">
                {startsWith
                  ? 'Select another letter on the index rail or switch back to All.'
                  : scope === 'shared'
                    ? 'No recipes have been privately shared with your account yet.'
                    : 'Try clearing a filter, broadening your search, or importing more recipes.'}
              </p>
              {hasAnyFilter && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="mt-3 rounded-md border border-edge bg-subtle px-3 py-1.5 text-xs font-medium text-accent-text hover:bg-hover"
                >
                  Clear active filters
                </button>
              )}
            </div>
          ) : viewMode === 'index' ? (
            /* Condensed, Unified Recipe Index Cards (Default) */
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
              {recipes.map((recipe) => {
                const totalMin = recipe.prepMinutes + recipe.cookMinutes;
                const hasPhoto = Boolean(recipe.imageUrl && !failedImages[recipe.id]);
                return (
                  <article
                    key={recipe.id}
                    onClick={() => openRecipe(recipe)}
                    className="group flex cursor-pointer flex-col rounded-lg border border-edge border-t-2 border-t-accent bg-surface p-3 transition-transform duration-150 ease-out hover:-translate-y-0.5 hover:border-accent motion-reduce:transition-none motion-reduce:transform-none"
                  >
                    {/* Line 1: Unified Kicker + Time */}
                    <div className="flex items-center justify-between gap-2 text-[11px] leading-tight">
                      <span className="truncate font-medium text-accent-text">
                        {recipe.category}
                        {recipe.subcategory ? ` · ${recipe.subcategory}` : ''}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-muted tabular-nums">
                        {totalMin}m
                      </span>
                    </div>

                    {/* Line 2: Title + Optional Small Thumbnail (Never Empty Box) */}
                    <div className="mt-1 flex items-start justify-between gap-2 border-b border-dashed border-edge pb-2">
                      <h3 className="font-editorial text-[15px] font-semibold leading-snug text-ink line-clamp-2 min-h-[2.5rem] group-hover:text-accent-text transition-colors">
                        {recipe.title}
                      </h3>
                      {hasPhoto && (
                        <img
                          src={recipe.imageUrl}
                          alt={recipe.title}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedImages((prev) => ({ ...prev, [recipe.id]: true }))
                          }
                          className="h-9 w-9 shrink-0 rounded border border-edge object-cover"
                        />
                      )}
                    </div>

                    {/* Line 3: Compact Metrics + 2 Condensed Ingredient Lines */}
                    <div className="mt-1.5 flex items-center gap-x-1.5 text-[10px] text-muted font-mono tabular-nums">
                      <span>{recipe.ingredients.length} ing</span>
                      <span aria-hidden="true">·</span>
                      <span>{recipe.servings} srv</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate font-sans">{recipe.cuisine}</span>
                    </div>

                    <ul className="mt-1.5 flex-1 space-y-0.5 text-[11px] leading-snug text-muted">
                      {recipe.ingredients.slice(0, 2).map((ing, idx) => (
                        <li key={idx} className="truncate">
                          <span className="mr-1 text-faint">–</span>
                          {ing.amount && (
                            <span className="mr-1 font-mono text-[10px] text-ink">
                              {ing.amount}
                            </span>
                          )}
                          <span>{ing.item}</span>
                        </li>
                      ))}
                      {recipe.ingredients.length > 2 && (
                        <li className="text-[10px] text-faint">
                          +{recipe.ingredients.length - 2} more
                        </li>
                      )}
                    </ul>

                    {/* Line 4: Unified Compact Footer */}
                    <div className="mt-2 flex items-center justify-between border-t border-edge pt-2 text-[10px] text-muted">
                      <div className="flex min-w-0 items-center gap-1">
                        <VisibilityMeta
                          visibility={recipe.visibility}
                          sharedCount={recipe.sharedWith.length}
                        />
                        <span aria-hidden="true">·</span>
                        <span className="truncate">@{recipe.ownerUsername}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemixRecipe(recipe);
                          }}
                          className="inline-flex items-center gap-0.5 font-medium text-accent-text hover:underline"
                        >
                          <Shuffle className="h-2.5 w-2.5" />
                          <span>Remix</span>
                        </button>
                        <Maximize2 className="h-2.5 w-2.5 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : viewMode === 'preview' ? (
            /* Condensed Unified Preview Tiles (Photo Banner Only When Photo Exists) */
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {recipes.map((recipe) => {
                const totalMin = recipe.prepMinutes + recipe.cookMinutes;
                const showPhoto = Boolean(recipe.imageUrl && !failedImages[recipe.id]);
                return (
                  <article
                    key={recipe.id}
                    onClick={() => openRecipe(recipe)}
                    className="group flex cursor-pointer flex-col overflow-hidden rounded-lg border border-edge bg-surface transition-transform duration-150 ease-out hover:-translate-y-0.5 hover:border-accent motion-reduce:transition-none motion-reduce:transform-none"
                  >
                    {showPhoto && (
                      <div className="aspect-[16/9] w-full overflow-hidden border-b border-edge bg-subtle">
                        <img
                          src={recipe.imageUrl}
                          alt={recipe.title}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedImages((prev) => ({ ...prev, [recipe.id]: true }))
                          }
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                        />
                      </div>
                    )}

                    <div className="flex flex-1 flex-col p-3.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                        <span className="truncate font-medium text-accent-text">
                          {recipe.category}
                          {recipe.subcategory ? ` / ${recipe.subcategory}` : ''}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] tabular-nums">
                          {totalMin}m · {recipe.ingredients.length} ing
                        </span>
                      </div>

                      <h3 className="mt-1 font-editorial text-base font-semibold leading-snug text-ink group-hover:text-accent-text transition-colors line-clamp-2">
                        {recipe.title}
                      </h3>

                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">
                        {recipe.description ||
                          recipe.instructions[0] ||
                          `${recipe.ingredients.length} ingredients · Serves ${recipe.servings}`}
                      </p>

                      {recipe.lifestyleTags.length > 0 && (
                        <div className="mt-2 text-[11px] text-muted line-clamp-1">
                          {recipe.lifestyleTags.slice(0, 3).join(' · ')}
                        </div>
                      )}

                      <div className="mt-auto flex items-center justify-between border-t border-edge pt-2.5 mt-3 text-[11px] text-muted">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <VisibilityMeta
                            visibility={recipe.visibility}
                            sharedCount={recipe.sharedWith.length}
                          />
                          <span aria-hidden="true">·</span>
                          <span className="truncate">@{recipe.ownerUsername}</span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemixRecipe(recipe);
                          }}
                          className="inline-flex shrink-0 items-center gap-1 font-medium text-accent-text hover:underline"
                        >
                          <Shuffle className="h-3 w-3" />
                          <span>Remix</span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            /* High-Density Catalog List View */
            <div className="overflow-x-auto rounded-lg border border-edge bg-surface">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-edge bg-subtle text-[11px] font-medium text-muted">
                    <th className="px-3 py-2">Recipe Title</th>
                    <th className="px-3 py-2">Category / Subcategory</th>
                    <th className="px-3 py-2 hidden sm:table-cell">Cuisine</th>
                    <th className="px-3 py-2 text-right">Ing</th>
                    <th className="px-3 py-2 text-right">Time</th>
                    <th className="px-3 py-2 hidden xl:table-cell">CRC-32</th>
                    <th className="px-3 py-2 hidden md:table-cell">Access</th>
                    <th className="px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-edge">
                  {recipes.map((recipe) => (
                    <tr
                      key={recipe.id}
                      onClick={() => openRecipe(recipe)}
                      className="cursor-pointer hover:bg-subtle transition-colors"
                    >
                      <td className="max-w-xs truncate px-3 py-2 font-medium text-ink">
                        {recipe.title}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted">
                        <span className="font-medium text-accent-text">{recipe.category}</span>
                        {recipe.subcategory ? ` / ${recipe.subcategory}` : ''}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2 text-muted sm:table-cell">
                        {recipe.cuisine}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-muted tabular-nums">
                        {recipe.ingredients.length}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-muted tabular-nums">
                        {recipe.prepMinutes + recipe.cookMinutes}m
                      </td>
                      <td
                        className="hidden whitespace-nowrap px-3 py-2 font-mono text-[11px] text-muted xl:table-cell"
                        title={recipe.recipeUid ? `${recipe.recipeUid} · SHA-256 ${recipe.contentHash}` : undefined}
                      >
                        {recipe.checksum || '—'}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2 md:table-cell">
                        <VisibilityMeta
                          visibility={recipe.visibility}
                          sharedCount={recipe.sharedWith.length}
                        />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemixRecipe(recipe);
                          }}
                          className="font-medium text-accent-text hover:underline"
                        >
                          Remix
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Compact Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-edge pt-3 text-xs text-muted">
              <span className="font-mono tabular-nums">
                Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1 font-medium text-ink hover:bg-hover disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1 font-medium text-ink hover:bg-hover disabled:opacity-40"
                >
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Expanded Full Recipe Reader & Access Slide-Over Drawer */}
      {selectedRecipe && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/45"
          onClick={() => setSelectedRecipe(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-2xl flex-col overflow-y-auto bg-surface shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-label={selectedRecipe.title}
          >
            {/* Sticky Reader Header with Card-Flipping Prev/Next & Quick Actions */}
            <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-edge bg-surface/95 px-5 py-3 backdrop-blur-xs">
              <div className="flex items-center gap-1.5 text-xs text-muted">
                {selectedIndex >= 0 && recipes.length > 1 && (
                  <div className="mr-1 inline-flex items-center rounded-md border border-edge bg-subtle p-0.5">
                    <button
                      type="button"
                      disabled={selectedIndex <= 0}
                      onClick={() => goToNeighborRecipe(-1)}
                      title="Previous recipe (←)"
                      aria-label="Previous recipe"
                      className="rounded p-1 text-ink hover:bg-surface disabled:opacity-35"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <span className="px-1.5 font-mono text-[10px] tabular-nums">
                      {selectedIndex + 1}/{recipes.length}
                    </span>
                    <button
                      type="button"
                      disabled={selectedIndex >= recipes.length - 1}
                      onClick={() => goToNeighborRecipe(1)}
                      title="Next recipe (→)"
                      aria-label="Next recipe"
                      className="rounded p-1 text-ink hover:bg-surface disabled:opacity-35"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
                <span className="font-mono text-[11px]">#{selectedRecipe.id}</span>
                {selectedRecipe.checksum && (
                  <>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => setIdentityOpen((v) => !v)}
                      title="Inspect UID, SHA-256 Hashes & CRC-32 Checksum"
                      className="font-mono text-[11px] text-accent-text hover:underline"
                    >
                      CRC {selectedRecipe.checksum}
                    </button>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <VisibilityMeta
                  visibility={selectedRecipe.visibility}
                  sharedCount={selectedRecipe.sharedWith.length}
                />
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleCopyFullRecipe(selectedRecipe)}
                  title="Copy full recipe text"
                  className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-hover transition-colors"
                >
                  <Copy className="h-3 w-3" />
                  <span className="hidden sm:inline">Copy</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedRecipe;
                    setSelectedRecipe(null);
                    onRemixRecipe(target);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover transition-colors"
                >
                  <Shuffle className="h-3 w-3" />
                  <span>Remix</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedRecipe(null)}
                  className="rounded-md p-1.5 text-muted hover:bg-hover"
                  aria-label="Close recipe reader"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-5 p-5 sm:p-6">
              {selectedRecipe.imageUrl && !failedImages[selectedRecipe.id] && (
                <div className="aspect-[16/9] overflow-hidden rounded-xl border border-edge">
                  <img
                    src={selectedRecipe.imageUrl}
                    alt={selectedRecipe.title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
              )}

              <div>
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                  <span className="font-medium text-accent-text">
                    {selectedRecipe.category}
                    {selectedRecipe.subcategory ? ` / ${selectedRecipe.subcategory}` : ''}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedRecipe.cuisine}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    By {selectedRecipe.ownerDisplayName} (@{selectedRecipe.ownerUsername})
                  </span>
                  {selectedRecipe.sourceType === 'remix' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-accent-text">Saved Remix</span>
                    </>
                  )}
                </div>
                <h2 className="mt-1.5 font-editorial text-2xl font-semibold text-ink">
                  {selectedRecipe.title}
                </h2>
                {selectedRecipe.description && (
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">
                    {selectedRecipe.description}
                  </p>
                )}
                {selectedRecipe.lifestyleTags.length > 0 && (
                  <div className="mt-2.5 text-xs text-muted">
                    {selectedRecipe.lifestyleTags.join(' · ')}
                  </div>
                )}
              </div>

              {/* Timing & Nutrition Strip */}
              <div className="grid grid-cols-2 gap-3 border-y border-edge py-3.5 sm:grid-cols-5">
                <div>
                  <div className="text-[11px] text-muted">Prep</div>
                  <div className="mt-0.5 font-mono text-sm font-medium tabular-nums">
                    {selectedRecipe.prepMinutes} min
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted">Cook</div>
                  <div className="mt-0.5 font-mono text-sm font-medium tabular-nums">
                    {selectedRecipe.cookMinutes} min
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted">Calories</div>
                  <div className="mt-0.5 font-mono text-sm font-medium tabular-nums">
                    {selectedRecipe.nutrition.calories ?? '—'} kcal
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted">Protein</div>
                  <div className="mt-0.5 font-mono text-sm font-medium tabular-nums">
                    {selectedRecipe.nutrition.proteinG ?? '—'} g
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted">Carbs / Fat</div>
                  <div className="mt-0.5 font-mono text-sm font-medium tabular-nums">
                    {selectedRecipe.nutrition.carbsG ?? '—'}g / {selectedRecipe.nutrition.fatG ?? '—'}g
                  </div>
                </div>
              </div>

              {/* Remix Swaps History if present */}
              {selectedRecipe.swaps.length > 0 && (
                <div className="rounded-lg border border-edge bg-subtle p-4">
                  <h3 className="text-xs font-semibold text-ink">
                    Lifestyle Substitutions Applied
                  </h3>
                  <div className="mt-2 divide-y divide-edge">
                    {selectedRecipe.swaps.map((sw, i) => (
                      <div key={i} className="py-1.5 text-xs">
                        <div className="font-medium text-ink">
                          <span className="line-through text-muted">{sw.original}</span>
                          {' → '}
                          <span className="text-accent-text">{sw.replacement}</span>
                        </div>
                        <div className="mt-0.5 text-muted">{sw.reason}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Ingredients with Interactive Scaling, Copy List & Checkboxes */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <h3 className="font-editorial text-lg font-semibold text-ink">
                      Ingredients
                    </h3>
                    <button
                      type="button"
                      onClick={() => handleCopyIngredients(selectedRecipe)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent-text hover:underline"
                    >
                      <Copy className="h-3 w-3" />
                      <span>Copy list</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-0.5 rounded-md bg-subtle p-0.5 text-xs">
                    {[0.5, 1, 2].map((mult) => (
                      <button
                        key={mult}
                        type="button"
                        onClick={() => setServingsScale(mult)}
                        className={`rounded px-2 py-1 font-mono text-[11px] font-medium transition-colors ${
                          servingsScale === mult
                            ? 'bg-surface text-ink shadow-2xs'
                            : 'text-muted hover:text-ink'
                        }`}
                      >
                        {mult}× ({Math.max(1, Math.round(selectedRecipe.servings * mult))})
                      </button>
                    ))}
                  </div>
                </div>

                <ul className="mt-2.5 divide-y divide-edge border-t border-edge">
                  {selectedRecipe.ingredients.map((ing, idx) => {
                    const checked = Boolean(checkedIngredients[idx]);
                    return (
                      <li key={idx}>
                        <button
                          type="button"
                          onClick={() =>
                            setCheckedIngredients((prev) => ({ ...prev, [idx]: !prev[idx] }))
                          }
                          className="flex w-full items-start gap-2.5 py-2 text-left text-sm hover:bg-subtle"
                        >
                          <span
                            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                              checked
                                ? 'border-accent bg-accent text-white'
                                : 'border-edge bg-surface'
                            }`}
                          >
                            {checked && <Check className="h-3 w-3" />}
                          </span>
                          <span className={checked ? 'line-through text-muted' : 'text-ink'}>
                            {ing.amount && (
                              <span className="mr-1.5 font-mono text-xs font-medium text-accent-text">
                                {servingsScale !== 1 ? `${servingsScale}× ${ing.amount}` : ing.amount}
                              </span>
                            )}
                            <span>{ing.item}</span>
                            {ing.notes && (
                              <span className="text-muted"> — {ing.notes}</span>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>

              {/* Method Steps with Interactive Cook Progress */}
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="font-editorial text-lg font-semibold text-ink">Method</h3>
                  {selectedRecipe.instructions.length > 0 && (
                    <span className="font-mono text-[11px] text-muted tabular-nums">
                      {completedStepCount}/{selectedRecipe.instructions.length} done · click step to check
                    </span>
                  )}
                </div>
                <ol className="mt-2.5 space-y-2">
                  {selectedRecipe.instructions.map((step, idx) => {
                    const done = Boolean(completedSteps[idx]);
                    return (
                      <li key={idx}>
                        <button
                          type="button"
                          onClick={() =>
                            setCompletedSteps((prev) => ({ ...prev, [idx]: !prev[idx] }))
                          }
                          className={`flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left text-sm leading-relaxed transition-colors ${
                            done
                              ? 'border-edge bg-subtle text-muted line-through'
                              : 'border-transparent hover:border-edge hover:bg-subtle/60 text-ink'
                          }`}
                        >
                          <span
                            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[11px] font-medium tabular-nums ${
                              done
                                ? 'bg-accent text-white'
                                : 'bg-subtle text-muted'
                            }`}
                          >
                            {done ? <Check className="h-3 w-3" /> : String(idx + 1).padStart(2, '0')}
                          </span>
                          <span>{step}</span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </div>

              {/* Collapsible Identity, Multi-Hash & Checksum Inspector */}
              <div className="rounded-lg border border-edge bg-subtle">
                <button
                  type="button"
                  onClick={() => setIdentityOpen((v) => !v)}
                  aria-expanded={identityOpen}
                  className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-semibold text-ink hover:bg-hover transition-colors rounded-lg"
                >
                  <div className="flex items-center gap-2">
                    <Fingerprint className="h-3.5 w-3.5 text-accent-text" />
                    <span>Identity, Hashes &amp; Checksum</span>
                    {selectedRecipe.recipeUid && (
                      <span className="hidden sm:inline font-mono font-normal text-[11px] text-muted">
                        {selectedRecipe.recipeUid}
                      </span>
                    )}
                  </div>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-muted transition-transform duration-150 ${
                      identityOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {identityOpen && (
                  <div className="space-y-3 border-t border-edge px-4 py-3 text-xs">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {(
                        [
                          ['DB Row ID', `#${selectedRecipe.id}`],
                          ['Portable UID', selectedRecipe.recipeUid || 'Pending backfill'],
                          ['CRC-32 Checksum', selectedRecipe.checksum || 'Pending backfill'],
                          ['Source Batch', selectedRecipe.sourceBatch || 'Manual / Seed'],
                          ['Ingredient Hash', selectedRecipe.ingredientHash || '—'],
                          ['Title Hash', selectedRecipe.titleHash || '—'],
                        ] as const
                      ).map(([label, value]) => (
                        <div
                          key={label}
                          className="flex items-center justify-between gap-2 rounded-md border border-edge bg-surface px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <div className="text-[10px] text-muted">{label}</div>
                            <div className="truncate font-mono text-[11px] text-ink" title={value}>
                              {value}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCopyIdentityValue(label, value)}
                            title={`Copy ${label}`}
                            aria-label={`Copy ${label}`}
                            className="shrink-0 rounded p-1 text-muted hover:bg-hover hover:text-ink"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded-md border border-edge bg-surface px-2.5 py-1.5">
                      <div className="min-w-0">
                        <div className="text-[10px] text-muted">
                          Full Content SHA-256 (Canonical Title + Ingredients + Steps)
                        </div>
                        <div
                          className="truncate font-mono text-[11px] text-ink"
                          title={selectedRecipe.contentHash}
                        >
                          {selectedRecipe.contentHash || '—'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyIdentityValue('SHA-256 Hash', selectedRecipe.contentHash)
                        }
                        title="Copy SHA-256 Hash"
                        aria-label="Copy SHA-256 Hash"
                        className="shrink-0 rounded p-1 text-muted hover:bg-hover hover:text-ink"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] text-muted">
                        Search any #ID, FC-UID, CRC-32, or SHA-256 prefix directly in the top bar.
                      </span>
                      <button
                        type="button"
                        disabled={loadingSimilar}
                        onClick={() => void handleFindSimilar(selectedRecipe.id)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 py-1 text-[11px] font-medium text-accent-text hover:bg-hover disabled:opacity-60"
                      >
                        <ShieldCheck className="h-3 w-3" />
                        <span>
                          {loadingSimilar ? 'Checking Indexes...' : 'Find Similar / Variants'}
                        </span>
                      </button>
                    </div>

                    {similarMatches !== null && (
                      <div className="border-t border-edge pt-2.5">
                        {similarMatches.length === 0 ? (
                          <div className="text-[11px] text-success">
                            Unique — no exact hash, same-ingredient, or repeat-title matches found
                            in your accessible archive.
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-medium text-ink">
                              Found {similarMatches.length} related match
                              {similarMatches.length === 1 ? '' : 'es'}:
                            </div>
                            <ul className="divide-y divide-edge rounded-md border border-edge bg-surface">
                              {similarMatches.map((m) => (
                                <li
                                  key={m.id}
                                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const inPage = recipes.find((r) => r.id === m.id);
                                      if (inPage) {
                                        openRecipe(inPage);
                                      } else {
                                        setSelectedRecipe(null);
                                        setQuery(`#${m.id}`);
                                        setPage(1);
                                      }
                                    }}
                                    className="min-w-0 flex-1 truncate text-left font-medium text-ink hover:text-accent-text hover:underline"
                                  >
                                    #{m.id} {m.title}
                                  </button>
                                  <span
                                    className={`shrink-0 font-mono text-[10px] ${
                                      m.matchType === 'exact_hash'
                                        ? 'text-danger'
                                        : m.matchType === 'ingredients'
                                        ? 'text-warning'
                                        : 'text-muted'
                                    }`}
                                  >
                                    {m.matchType === 'exact_hash'
                                      ? 'EXACT HASH'
                                      : m.matchType === 'ingredients'
                                      ? 'SAME INGREDIENTS'
                                      : 'SAME TITLE'}{' '}
                                    · {m.checksum}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Owner Category, Visibility & Per-Person Access Control */}
              {selectedRecipe.canEdit && (
                <div className="rounded-lg border border-edge bg-subtle p-4 space-y-3.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold text-ink">
                        Category, Visibility &amp; Access
                      </h3>
                      <p className="text-xs text-muted">
                        Update food category placement or who can access this recipe locally.
                      </p>
                    </div>
                    <Clock className="h-4 w-4 text-muted" />
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-medium text-muted">
                        Category
                      </label>
                      <input
                        type="text"
                        list="foodcraft-cat-list"
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value)}
                        className="mt-1 w-full rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs text-ink"
                      />
                      <datalist id="foodcraft-cat-list">
                        {DEFAULT_CATEGORY_TREE.map((c) => (
                          <option key={c.name} value={c.name} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-muted">
                        Subcategory
                      </label>
                      <input
                        type="text"
                        value={editSubcategory}
                        onChange={(e) => setEditSubcategory(e.target.value)}
                        placeholder="e.g. Poultry, Cookies & Bars"
                        className="mt-1 w-full rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs text-ink"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {(['private', 'shared', 'public'] as const).map((vis) => (
                      <button
                        key={vis}
                        type="button"
                        onClick={() => setEditVisibility(vis)}
                        className={`rounded-md border px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                          editVisibility === vis
                            ? 'border-accent bg-accent text-white'
                            : 'border-edge bg-surface text-ink hover:bg-hover'
                        }`}
                      >
                        {vis}
                      </button>
                    ))}
                  </div>

                  {editVisibility === 'shared' && (
                    <div className="space-y-2">
                      <div className="text-xs font-medium text-ink">
                        Select people allowed to access this recipe:
                      </div>
                      {otherUsers.length === 0 ? (
                        <p className="text-xs text-muted">
                          No other member accounts registered yet.
                        </p>
                      ) : (
                        <div className="divide-y divide-edge rounded-md border border-edge bg-surface">
                          {otherUsers.map((member) => {
                            const granted = Boolean(shareSelections[member.id]);
                            return (
                              <div
                                key={member.id}
                                className="flex items-center justify-between px-3 py-2 text-xs"
                              >
                                <label className="flex cursor-pointer items-center gap-2.5">
                                  <input
                                    type="checkbox"
                                    checked={granted}
                                    onChange={() => toggleShareUser(member.id)}
                                    className="h-4 w-4 accent-accent"
                                  />
                                  <div>
                                    <div className="font-medium text-ink">
                                      {member.displayName}
                                    </div>
                                    <div className="text-muted">
                                      @{member.username} · {member.email}
                                    </div>
                                  </div>
                                </label>
                                {granted && (
                                  <select
                                    value={shareSelections[member.id]}
                                    onChange={(e) =>
                                      setShareSelections((prev) => ({
                                        ...prev,
                                        [member.id]: e.target.value as SharePermission,
                                      }))
                                    }
                                    className="rounded border border-edge bg-subtle px-2 py-1 text-xs"
                                  >
                                    <option value="remix">View &amp; Remix</option>
                                    <option value="view">View Only</option>
                                  </select>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() => handleDeleteRecipe(selectedRecipe.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-danger hover:underline"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Delete Recipe</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingAccess}
                      onClick={handleSaveAccess}
                      className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3.5 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>{savingAccess ? 'Saving...' : 'Save Settings'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showOrganizer && (
        <CategoryOrganizerModal
          user={user}
          onClose={() => setShowOrganizer(false)}
          onSaved={onDataMutated}
          onNotify={onNotify}
          onRequireAuth={onRequireAuth}
        />
      )}
    </div>
  );
}
