import React, { useEffect, useState } from 'react';
import {
  BookmarkPlus,
  Cpu,
  HardDrive,
  Server,
  SlidersHorizontal,
  UtensilsCrossed,
  Zap,
} from 'lucide-react';
import { api } from '../api.ts';
import {
  LIFESTYLE_PROFILES,
  type AiEngineConfig,
  type LifestyleMealIdea,
  type LocalAiProvider,
  type UserSummary,
  type Visibility,
} from '../types.ts';
import { runBrowserWebGpuIdeas } from '../utils/webgpu.ts';

interface LifestyleIdeasViewProps {
  user: UserSummary | null;
  aiConfig: AiEngineConfig;
  dbShortLabel?: string;
  onOpenAiSetup: () => void;
  onSavedIdea: () => void;
  onNotify: (msg: string) => void;
  onRequireAuth: () => void;
}

export function LifestyleIdeasView({
  user,
  aiConfig,
  dbShortLabel = 'Database',
  onOpenAiSetup,
  onSavedIdea,
  onNotify,
  onRequireAuth,
}: LifestyleIdeasViewProps) {
  const [lifestyles, setLifestyles] = useState<string[]>([
    'Mediterranean',
    'High-Protein / Athletic',
  ]);
  const [pantryInput, setPantryInput] = useState('salmon, spinach, garlic, lemon, olive oil');
  const [maxMinutes, setMaxMinutes] = useState(30);
  const [cravingNotes, setCravingNotes] = useState('');
  const [engine, setEngine] = useState<LocalAiProvider>(aiConfig.provider || 'nogpu');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ideas, setIdeas] = useState<LifestyleMealIdea[]>([]);
  const [savingIdx, setSavingIdx] = useState<number | null>(null);

  useEffect(() => {
    setEngine(aiConfig.provider || 'nogpu');
  }, [aiConfig.provider]);

  function toggleLifestyle(tag: string) {
    setLifestyles((prev) =>
      prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]
    );
  }

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const pantryItems = pantryInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (engine === 'webgpu') {
        const localRes = await runBrowserWebGpuIdeas({
          lifestyles,
          pantryItems,
          maxMinutes,
          cravingNotes,
          modelName: aiConfig.webGpuModel || 'Llama-3.2-1B-Instruct-q4f16_1',
        });
        setIdeas(localRes.ideas);
        return;
      }
      const res = await api.generateLifestyleIdeas({
        engine,
        lifestyles,
        pantryItems,
        maxMinutes,
        cravingNotes,
      });
      setIdeas(res.ideas);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate meal ideas.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveIdea(idea: LifestyleMealIdea, idx: number, visibility: Visibility) {
    if (!user) {
      onRequireAuth();
      return;
    }
    setSavingIdx(idx);
    try {
      await api.createRecipe({
        title: idea.title,
        description: idea.description,
        cuisine: idea.cuisine,
        prepMinutes: idea.prepMinutes,
        cookMinutes: idea.cookMinutes,
        servings: idea.servings,
        ingredients: idea.keyIngredients,
        instructions: idea.quickSteps,
        lifestyleTags: idea.lifestyleTags,
        nutrition: idea.nutrition,
        visibility,
        sourceType: 'original',
      });
      onSavedIdea();
      onNotify(`Saved "${idea.title}" to ${dbShortLabel} (${visibility}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save meal idea.');
    } finally {
      setSavingIdx(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-ink">
          Lifestyle Food Ideas
        </h1>
        <p className="mt-1.5 text-sm text-muted">
          Generate tailored meal concepts grounded in your dietary choices, available pantry
          ingredients, and time budget.
        </p>
      </div>

      {/* Idea Builder Form */}
      <form
        onSubmit={handleGenerate}
        className="space-y-5 rounded-xl border border-edge bg-surface p-6"
      >
        <div>
          <div className="text-xs font-semibold text-ink">Lifestyle Choices</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {LIFESTYLE_PROFILES.map((tag) => {
              const active = lifestyles.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleLifestyle(tag)}
                  className={`whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'border-accent bg-accent text-white'
                      : 'border-edge bg-surface text-ink hover:bg-hover'
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          <div className="md:col-span-5">
            <label className="block text-xs font-semibold text-ink">
              Pantry / Fridge Ingredients (comma-separated)
            </label>
            <input
              type="text"
              value={pantryInput}
              onChange={(e) => setPantryInput(e.target.value)}
              placeholder="chicken thighs, zucchini, tahini, chickpeas..."
              className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:bg-surface focus:outline-none"
            />
          </div>

          <div className="md:col-span-4">
            <label className="block text-xs font-semibold text-ink">
              Mood / Craving Notes (optional)
            </label>
            <input
              type="text"
              value={cravingNotes}
              onChange={(e) => setCravingNotes(e.target.value)}
              placeholder="Warming, crunchy, meal-prep friendly..."
              className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:bg-surface focus:outline-none"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-semibold text-ink">
              Max Time ({maxMinutes} min)
            </label>
            <input
              type="range"
              min={15}
              max={90}
              step={5}
              value={maxMinutes}
              onChange={(e) => setMaxMinutes(Number(e.target.value))}
              className="mt-3 w-full accent-accent"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-edge pt-4">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'nogpu', label: 'No-GPU', icon: Cpu },
                { id: 'webgpu', label: 'WebGPU', icon: Zap },
                { id: 'ollama', label: 'Ollama', icon: Server },
                { id: 'llamacpp', label: 'llama.cpp', icon: HardDrive },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setEngine(opt.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    engine === opt.id
                      ? 'border-accent bg-accent text-white'
                      : 'border-edge bg-surface text-ink hover:bg-hover'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={onOpenAiSetup}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-accent-text hover:underline"
            >
              <SlidersHorizontal className="h-3 w-3" />
              <span>Configure AI</span>
            </button>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60 transition-colors"
          >
            <UtensilsCrossed className="h-4 w-4" />
            <span>{loading ? 'Crafting Ideas...' : 'Generate Meal Ideas'}</span>
          </button>
        </div>

        {error && (
          <div className="rounded-lg border border-danger/35 bg-danger-soft p-3 text-xs text-danger">
            {error}
          </div>
        )}
      </form>

      {/* Results Grid */}
      {ideas.length > 0 && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {ideas.map((idea, idx) => (
            <article
              key={idx}
              className="flex flex-col rounded-xl border border-edge bg-surface p-6"
            >
              <div className="flex items-center gap-2 text-xs text-muted">
                <span>{idea.cuisine}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {idea.prepMinutes + idea.cookMinutes}m total
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {idea.nutrition.calories ?? '—'} kcal · {idea.nutrition.proteinG ?? '—'}g protein
                </span>
              </div>

              <h3 className="mt-2 font-editorial text-xl font-semibold text-ink">
                {idea.title}
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{idea.description}</p>
              <p className="mt-2 text-xs font-medium text-accent-text">{idea.lifestyleFit}</p>

              <div className="mt-4 grid grid-cols-1 gap-4 border-t border-edge pt-4 sm:grid-cols-2">
                <div>
                  <div className="text-xs font-semibold text-ink">Key Ingredients</div>
                  <ul className="mt-1.5 space-y-1 text-xs text-muted">
                    {idea.keyIngredients.map((ing, i) => (
                      <li key={i}>
                        <span className="font-mono text-ink">{ing.amount}</span> {ing.item}
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="text-xs font-semibold text-ink">Quick Method</div>
                  <ol className="mt-1.5 space-y-1 text-xs text-muted">
                    {idea.quickSteps.map((step, i) => (
                      <li key={i}>
                        <span className="font-mono text-ink">{i + 1}.</span> {step}
                      </li>
                    ))}
                  </ol>
                </div>
              </div>

              <div className="mt-auto flex items-center justify-end gap-2 border-t border-edge pt-4">
                <button
                  type="button"
                  disabled={savingIdx === idx}
                  onClick={() => handleSaveIdea(idea, idx, 'private')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-medium text-ink hover:bg-hover"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  <span>Save Private</span>
                </button>
                <button
                  type="button"
                  disabled={savingIdx === idx}
                  onClick={() => handleSaveIdea(idea, idx, 'public')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 text-xs font-medium text-white hover:bg-accent-hover"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  <span>Save Public</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
