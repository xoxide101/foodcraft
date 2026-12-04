import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookmarkPlus,
  Cpu,
  HardDrive,
  Layers,
  Server,
  Shuffle,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import { api } from '../api.ts';
import {
  LIFESTYLE_PROFILES,
  type AiEngineConfig,
  type LocalAiProvider,
  type Recipe,
  type RecipeCollection,
  type RemixResult,
  type UserSummary,
  type Visibility,
} from '../types.ts';
import { runBrowserWebGpuRemix } from '../utils/webgpu.ts';

interface RemixStudioProps {
  user: UserSummary | null;
  initialSourceRecipe: Recipe | null;
  collections: RecipeCollection[];
  aiConfig: AiEngineConfig;
  dbShortLabel?: string;
  onOpenAiSetup: () => void;
  onSavedRemix: () => void;
  onNotify: (msg: string) => void;
  onRequireAuth: () => void;
}

export function RemixStudio({
  user,
  initialSourceRecipe,
  collections,
  aiConfig,
  dbShortLabel = 'Database',
  onOpenAiSetup,
  onSavedRemix,
  onNotify,
  onRequireAuth,
}: RemixStudioProps) {
  const [accessibleRecipes, setAccessibleRecipes] = useState<Recipe[]>([]);
  const [sourceId, setSourceId] = useState<number>(initialSourceRecipe?.id || 0);
  const [fusionId, setFusionId] = useState<number>(0);
  const [selectedLifestyles, setSelectedLifestyles] = useState<string[]>([
    'Keto / Low-Carb',
    'High-Protein / Athletic',
  ]);
  const [engine, setEngine] = useState<LocalAiProvider>(aiConfig.provider || 'nogpu');
  const [customNotes, setCustomNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RemixResult | null>(null);

  const [saveVisibility, setSaveVisibility] = useState<Visibility>('private');
  const [saveCollectionId, setSaveCollectionId] = useState<number>(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEngine(aiConfig.provider || 'nogpu');
  }, [aiConfig.provider]);

  useEffect(() => {
    api
      .getRecipes({ scope: 'all', pageSize: 60 })
      .then((res) => {
        setAccessibleRecipes(res.recipes);
        if (!sourceId && res.recipes.length > 0) {
          setSourceId(initialSourceRecipe?.id || res.recipes[0].id);
        }
      })
      .catch(() => {});
  }, [user?.id]);

  useEffect(() => {
    if (initialSourceRecipe) {
      setSourceId(initialSourceRecipe.id);
      setResult(null);
    }
  }, [initialSourceRecipe?.id]);

  function toggleLifestyle(tag: string) {
    setSelectedLifestyles((prev) =>
      prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]
    );
  }

  async function handleRunRemix(e: React.FormEvent) {
    e.preventDefault();
    if (!sourceId) {
      setError('Select a source recipe from your database first.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (engine === 'webgpu') {
        const srcRecipe = accessibleRecipes.find((r) => r.id === sourceId);
        if (!srcRecipe) {
          throw new Error('Could not find selected source recipe.');
        }
        const fusRecipe = fusionId ? accessibleRecipes.find((r) => r.id === fusionId) || null : null;
        const localRemix = await runBrowserWebGpuRemix({
          sourceRecipe: srcRecipe,
          fusionRecipe: fusRecipe,
          targetLifestyles: selectedLifestyles,
          customNotes,
          modelName: aiConfig.webGpuModel || 'Llama-3.2-1B-Instruct-q4f16_1',
        });
        setResult(localRemix);
        return;
      }
      const res = await api.remixRecipe({
        sourceRecipeId: sourceId,
        fusionRecipeId: fusionId || null,
        engine,
        targetLifestyles: selectedLifestyles,
        customNotes,
      });
      setResult(res.remix);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Remix generation failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveToVault() {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!result) return;
    setSaving(true);
    try {
      await api.createRecipe({
        title: result.title,
        description: result.description,
        cuisine: result.cuisine,
        prepMinutes: result.prepMinutes,
        cookMinutes: result.cookMinutes,
        servings: result.servings,
        ingredients: result.ingredients,
        instructions: result.instructions,
        lifestyleTags: result.lifestyleTags,
        nutrition: result.nutrition,
        visibility: saveVisibility,
        collectionId: saveCollectionId || null,
        sourceType: 'remix',
        parentRecipeId: sourceId || null,
        remixNotes: result.culinaryRationale,
        swaps: result.swaps,
      });
      onSavedRemix();
      onNotify(`Saved "${result.title}" into ${dbShortLabel} (${saveVisibility}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save remixed recipe.');
    } finally {
      setSaving(false);
    }
  }

  const ownedCollections = collections.filter((c) => c.canEdit);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-ink">
          Culinary Remix Studio
        </h1>
        <p className="mt-1.5 text-sm text-muted">
          Adapt any recipe for specific lifestyles or fuse two archive dishes—using AI or the 100%
          offline local substitution engine.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left Controls */}
        <form
          onSubmit={handleRunRemix}
          className="space-y-5 rounded-xl border border-edge bg-surface p-6 xl:col-span-5"
        >
          <div>
            <label className="block text-xs font-semibold text-ink">
              1. Source Recipe from SQLite Archive
            </label>
            <select
              value={sourceId}
              onChange={(e) => setSourceId(Number(e.target.value))}
              className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:bg-surface focus:outline-none"
            >
              {accessibleRecipes.map((r) => (
                <option key={r.id} value={r.id}>
                  #{r.id} — {r.title} ({r.cuisine})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold text-ink">
              <Layers className="h-3.5 w-3.5 text-muted" />
              <span>2. Optional Fusion Dish (2-Recipe Mashup)</span>
            </label>
            <select
              value={fusionId}
              onChange={(e) => setFusionId(Number(e.target.value))}
              className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:bg-surface focus:outline-none"
            >
              <option value={0}>None (single-recipe lifestyle remix)</option>
              {accessibleRecipes
                .filter((r) => r.id !== sourceId)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    #{r.id} — {r.title} ({r.cuisine})
                  </option>
                ))}
            </select>
          </div>

          <div>
            <div className="text-xs font-semibold text-ink">
              3. Target Lifestyle Choices
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {LIFESTYLE_PROFILES.map((tag) => {
                const active = selectedLifestyles.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleLifestyle(tag)}
                    className={`rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                      active
                        ? 'border-accent bg-accent text-white'
                        : 'border-edge bg-surface text-ink hover:bg-hover'
                    }`}
                  >
                    <span className="block truncate">{tag}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink">4. Local Remix Engine</span>
              <button
                type="button"
                onClick={onOpenAiSetup}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-accent-text hover:underline"
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span>Configure AI</span>
              </button>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'nogpu', label: 'No-GPU Rules', icon: Cpu },
                  { id: 'webgpu', label: 'WebGPU Browser', icon: Zap },
                  { id: 'ollama', label: 'Ollama Server', icon: Server },
                  { id: 'llamacpp', label: 'llama.cpp', icon: HardDrive },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setEngine(opt.id)}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                      engine === opt.id
                        ? 'border-accent bg-accent text-white'
                        : 'border-edge bg-surface text-ink hover:bg-hover'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="mt-1.5 font-mono text-[10px] text-muted truncate">
              {engine === 'ollama'
                ? `Target: ${aiConfig.ollamaUrl} · ${aiConfig.ollamaModel}`
                : engine === 'llamacpp'
                  ? `Target: ${aiConfig.llamaCppUrl} · ${aiConfig.llamaCppModel}`
                  : engine === 'webgpu'
                    ? `Browser WebGPU · ${aiConfig.webGpuModel}`
                    : 'Zero GPU required · instant culinary rules'}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink">
              5. Pantry Constraints or Flavor Notes (optional)
            </label>
            <textarea
              rows={2}
              value={customNotes}
              onChange={(e) => setCustomNotes(e.target.value)}
              placeholder="e.g. Make it spicier, no cilantro, air-fryer friendly, keep under $10..."
              className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:bg-surface focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-danger/35 bg-danger-soft p-3 text-xs text-danger">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60 transition-colors"
          >
            <Shuffle className="h-4 w-4" />
            <span>{loading ? 'Composing Remix...' : 'Generate Lifestyle Remix'}</span>
          </button>
        </form>

        {/* Right Result Sheet */}
        <div className="rounded-xl border border-edge bg-surface p-6 xl:col-span-7">
          {loading ? (
            <div className="space-y-4 py-8">
              <div className="h-7 w-2/3 animate-pulse rounded bg-subtle" />
              <div className="h-4 w-full animate-pulse rounded bg-subtle" />
              <div className="h-32 w-full animate-pulse rounded bg-subtle" />
              <div className="h-40 w-full animate-pulse rounded bg-subtle" />
            </div>
          ) : !result ? (
            <div className="flex h-full min-h-[420px] flex-col items-center justify-center text-center">
              <Shuffle className="h-8 w-8 text-muted/60" />
              <h3 className="mt-3 font-editorial text-xl font-medium text-ink">
                Ready to Remix
              </h3>
              <p className="mt-1.5 max-w-md text-sm text-muted">
                Choose a source recipe, pick one or more lifestyle goals, and generate a side-by-side
                ingredient substitution diff you can save straight back into your local SQLite vault.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <span>
                    {result.engineLabel ||
                      (result.engine === 'ollama'
                        ? 'Ollama Local LLM'
                        : result.engine === 'llamacpp'
                          ? 'llama.cpp Server'
                          : result.engine === 'webgpu'
                            ? 'WebGPU Browser'
                            : 'No-GPU Culinary Engine')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{result.cuisine}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {result.prepMinutes + result.cookMinutes}m total · Serves {result.servings}
                  </span>
                </div>
                <h2 className="mt-2 font-editorial text-2xl font-semibold text-ink">
                  {result.title}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">
                  {result.description}
                </p>
                <p className="mt-2 text-xs text-accent-text">{result.culinaryRationale}</p>
              </div>

              {/* Nutrition Row */}
              <div className="grid grid-cols-5 gap-3 border-y border-edge py-3.5 text-center">
                <div>
                  <div className="text-[11px] text-muted">Calories</div>
                  <div className="font-mono text-sm font-semibold tabular-nums">
                    {result.nutrition.calories ?? '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted">Protein</div>
                  <div className="font-mono text-sm font-semibold tabular-nums">
                    {result.nutrition.proteinG ?? '—'}g
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted">Carbs</div>
                  <div className="font-mono text-sm font-semibold tabular-nums">
                    {result.nutrition.carbsG ?? '—'}g
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted">Fat</div>
                  <div className="font-mono text-sm font-semibold tabular-nums">
                    {result.nutrition.fatG ?? '—'}g
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted">Fiber</div>
                  <div className="font-mono text-sm font-semibold tabular-nums">
                    {result.nutrition.fiberG ?? '—'}g
                  </div>
                </div>
              </div>

              {/* Structured Ingredient Swap Diff */}
              {result.swaps.length > 0 && (
                <div className="rounded-xl border border-edge bg-subtle p-4">
                  <h3 className="text-xs font-semibold text-ink">Ingredient Swap Diff</h3>
                  <div className="mt-2.5 divide-y divide-edge">
                    {result.swaps.map((sw, idx) => (
                      <div key={idx} className="py-2.5 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5 font-medium">
                          <span className="line-through text-muted">{sw.original}</span>
                          <ArrowRight className="h-3 w-3 text-accent-text" />
                          <span className="text-accent-text">{sw.replacement}</span>
                        </div>
                        <p className="mt-0.5 text-muted">{sw.reason}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Ingredients & Directions */}
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                <div>
                  <h3 className="font-editorial text-base font-semibold text-ink">
                    Remixed Ingredients
                  </h3>
                  <ul className="mt-2.5 space-y-1.5 text-sm text-ink">
                    {result.ingredients.map((ing, idx) => (
                      <li key={idx}>
                        {ing.amount && (
                          <span className="font-mono text-xs font-medium text-accent-text mr-1.5">
                            {ing.amount}
                          </span>
                        )}
                        <span>{ing.item}</span>
                        {ing.notes && <span className="text-muted"> ({ing.notes})</span>}
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h3 className="font-editorial text-base font-semibold text-ink">
                    Adapted Method
                  </h3>
                  <ol className="mt-2.5 space-y-2 text-sm text-ink">
                    {result.instructions.map((step, idx) => (
                      <li key={idx} className="flex gap-2.5">
                        <span className="font-mono text-xs text-muted tabular-nums">
                          {idx + 1}.
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>

              {/* Save to SQLite Vault Footer */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-edge pt-4">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={saveVisibility}
                    onChange={(e) => setSaveVisibility(e.target.value as Visibility)}
                    className="rounded-lg border border-edge bg-subtle px-3 py-2 text-xs font-medium text-ink"
                  >
                    <option value="private">Save as Private</option>
                    <option value="shared">Save as Shared</option>
                    <option value="public">Save as Public</option>
                  </select>

                  {ownedCollections.length > 0 && (
                    <select
                      value={saveCollectionId}
                      onChange={(e) => setSaveCollectionId(Number(e.target.value))}
                      className="rounded-lg border border-edge bg-subtle px-3 py-2 text-xs font-medium text-ink"
                    >
                      <option value={0}>No Collection</option>
                      {ownedCollections.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveToVault}
                  className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  <span>{saving ? 'Saving...' : `Save Remix to ${dbShortLabel}`}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
