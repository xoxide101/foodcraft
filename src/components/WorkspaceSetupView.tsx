import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Cpu,
  Database,
  Globe,
  HardDrive,
  Home,
  Loader2,
  Plus,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  UserPlus,
  Users,
  Zap,
} from 'lucide-react';
import { api, setAuthToken, type AuthBootstrapInfo } from '../api.ts';
import type {
  AiEngineConfig,
  LocalAiProvider,
  StorageStatus,
  UserSummary,
  Visibility,
  WorkspaceConfig,
} from '../types.ts';
import { detectWebGpuSupport, type WebGpuSupportInfo } from '../utils/webgpu.ts';

interface DirectoryUser {
  id: number;
  username: string;
  displayName: string;
  email: string;
  role: 'owner' | 'member';
  claimed: boolean;
}

interface WorkspaceSetupViewProps {
  user: UserSummary | null;
  bootstrap: AuthBootstrapInfo;
  storage: StorageStatus | null;
  workspaceConfig: WorkspaceConfig;
  directoryUsers: DirectoryUser[];
  isFirstRun: boolean;
  onAuthenticated: (user: UserSummary) => void;
  onConfigSaved: (config: WorkspaceConfig, goHome: boolean) => void;
  onMembersUpdated: () => void;
  onGoHome: () => void;
  onOpenAuth: () => void;
  onNotify: (msg: string) => void;
}

const PROVIDER_CARDS: Array<{
  id: LocalAiProvider;
  title: string;
  badge: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'nogpu',
    title: 'No-GPU Culinary Engine',
    badge: 'Always Ready',
    description:
      'Instant deterministic ingredient swaps, fusion rules, and nutrition estimates. Zero GPU, zero external server.',
    icon: Cpu,
  },
  {
    id: 'webgpu',
    title: 'WebGPU (In-Browser)',
    badge: 'Local Browser GPU',
    description:
      'Uses your browser GPU adapter directly when available, with automatic fallback to No-GPU rules on headless/CPU devices.',
    icon: Zap,
  },
  {
    id: 'ollama',
    title: 'Ollama Server',
    badge: 'LAN / Self-Hosted',
    description:
      'Connects to your local or LAN Ollama server (port 11434) to run Llama 3.2, Qwen 2.5, Mistral, or Gemma for Remix & Ideas.',
    icon: Server,
  },
  {
    id: 'llamacpp',
    title: 'llama.cpp Server',
    badge: 'OpenAI-Compatible',
    description:
      'Connects to llama-server (port 8080) via /v1/chat/completions for lightweight GGUF models on CPU or GPU.',
    icon: HardDrive,
  },
];

export function WorkspaceSetupView({
  user,
  bootstrap,
  storage,
  workspaceConfig,
  directoryUsers,
  isFirstRun,
  onAuthenticated,
  onConfigSaved,
  onMembersUpdated,
  onGoHome,
  onOpenAuth,
  onNotify,
}: WorkspaceSetupViewProps) {
  const [householdName, setHouseholdName] = useState(workspaceConfig.householdName || 'My Kitchen');
  const [defaultVisibility, setDefaultVisibility] = useState<Visibility>(
    workspaceConfig.defaultVisibility || 'private'
  );
  const [aiConfig, setAiConfig] = useState<AiEngineConfig>(workspaceConfig.aiConfig);

  // Inline Owner Claim state (when bootstrap.needsClaim === true)
  const [ownerUsername, setOwnerUsername] = useState(bootstrap.ownerUsername || 'xoxide101');
  const [ownerDisplayName, setOwnerDisplayName] = useState('Archive Owner');
  const [ownerEmail, setOwnerEmail] = useState(`${bootstrap.ownerUsername || 'xoxide101'}@foodcraft.local`);
  const [ownerPassword, setOwnerPassword] = useState('');
  const [ownerConfirm, setOwnerConfirm] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

  // Household member adder
  const [memberName, setMemberName] = useState('');
  const [memberUsername, setMemberUsername] = useState('');
  const [memberPassword, setMemberPassword] = useState('');
  const [addingMember, setAddingMember] = useState(false);

  // WebGPU + AI endpoint testing
  const [webGpuInfo, setWebGpuInfo] = useState<WebGpuSupportInfo | null>(null);
  const [testingAi, setTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<{
    ok: boolean;
    detail: string;
    error?: string;
    models: string[];
    latencyMs: number;
  } | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setHouseholdName(workspaceConfig.householdName || 'My Kitchen');
    setDefaultVisibility(workspaceConfig.defaultVisibility || 'private');
    setAiConfig(workspaceConfig.aiConfig);
  }, [workspaceConfig]);

  useEffect(() => {
    detectWebGpuSupport().then(setWebGpuInfo).catch(() => {});
  }, []);

  const dbDisplay =
    storage?.dbLabel ||
    (storage?.dbEngine === 'mysql'
      ? `MariaDB / MySQL · ${storage.dbDatabase || 'foodcraft'}`
      : `SQLite · ${storage?.dbPath || './data/foodcraft.db'}`);

  async function handleClaimOwnerInline(e: React.FormEvent) {
    e.preventDefault();
    setClaimError(null);
    if (ownerPassword.length < 6) {
      setClaimError('Choose an owner password of at least 6 characters.');
      return;
    }
    if (ownerPassword !== ownerConfirm) {
      setClaimError('Passwords do not match.');
      return;
    }
    setClaiming(true);
    try {
      const res = await api.claimOwner(
        ownerPassword,
        ownerDisplayName.trim() || undefined,
        ownerUsername.trim().toLowerCase() || undefined,
        ownerEmail.trim().toLowerCase() || undefined
      );
      setAuthToken(res.token);
      setOwnerPassword('');
      setOwnerConfirm('');
      onAuthenticated(res.user);
      onNotify(`Owner ID @${res.user.username} saved to ${storage?.dbEngine === 'mysql' ? 'MariaDB' : 'database'}!`);
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : 'Could not claim owner account.');
    } finally {
      setClaiming(false);
    }
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    if (!user || user.role !== 'owner') {
      onOpenAuth();
      return;
    }
    const cleanName = memberName.trim();
    if (!cleanName) return;
    setAddingMember(true);
    try {
      const res = await api.createHouseholdMembers([
        {
          displayName: cleanName,
          username: memberUsername.trim() || cleanName.toLowerCase().replace(/[^a-z0-9]+/g, ''),
          password: memberPassword.trim() || undefined,
        },
      ]);
      setMemberName('');
      setMemberUsername('');
      setMemberPassword('');
      onMembersUpdated();
      onNotify(
        res.created > 0
          ? `Added ${cleanName} to your database People Directory.`
          : `${cleanName} already exists in your People Directory.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not add household member.');
    } finally {
      setAddingMember(false);
    }
  }

  async function handleTestAi(provider: 'ollama' | 'llamacpp') {
    setTestingAi(true);
    setAiTestResult(null);
    try {
      const url = provider === 'ollama' ? aiConfig.ollamaUrl : aiConfig.llamaCppUrl;
      const res = await api.testAiProvider({ provider, url });
      setAiTestResult({
        ok: res.ok,
        detail: res.detail,
        error: res.error,
        models: res.models || [],
        latencyMs: res.latencyMs || 0,
      });
      if (res.ok && res.models.length > 0) {
        if (provider === 'ollama' && !res.models.includes(aiConfig.ollamaModel)) {
          setAiConfig((prev) => ({ ...prev, ollamaModel: res.models[0] }));
        }
        if (provider === 'llamacpp') {
          setAiConfig((prev) => ({ ...prev, llamaCppModel: res.models[0] }));
        }
      }
    } catch (err) {
      setAiTestResult({
        ok: false,
        detail: '',
        error: err instanceof Error ? err.message : 'Connection check failed.',
        models: [],
        latencyMs: 0,
      });
    } finally {
      setTestingAi(false);
    }
  }

  async function handleSaveAll(goHomeAfter: boolean) {
    setSaving(true);
    setSaveError(null);
    try {
      const res = await api.saveWorkspaceConfig({
        setupCompleted: true,
        householdName: householdName.trim() || 'My Kitchen',
        defaultVisibility,
        aiConfig,
      });
      onConfigSaved(res.config, goHomeAfter);
      onNotify(
        `Configuration saved to ${storage?.dbEngine === 'mysql' ? 'MariaDB' : 'database'} (${aiConfig.provider.toUpperCase()} engine active).`
      );
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Sign in as the archive owner to save configuration changes.'
      );
    } finally {
      setSaving(false);
    }
  }

  const canSaveConfig = bootstrap.needsClaim || user?.role === 'owner';

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-8">
      {/* Header Banner */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-edge bg-surface p-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-accent-text">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>
              {isFirstRun ? 'First-Time Kitchen & AI Setup' : 'Workspace, People & Local AI Settings'}
            </span>
          </div>
          <h1 className="mt-1 font-editorial text-2xl font-semibold text-ink sm:text-3xl">
            {isFirstRun ? 'Welcome to FoodCraft — Let’s Finish Setup' : 'Setup & Local AI Configuration'}
          </h1>
          <p className="mt-1 text-sm text-muted">
            Confirm your Owner ID, people you share recipes with, and your local Remix AI engine
            (No-GPU, WebGPU, Ollama, or llama.cpp). Everything saves directly into your database.
          </p>
        </div>

        <button
          type="button"
          onClick={onGoHome}
          className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-subtle px-3.5 py-2 text-xs font-medium text-ink hover:bg-hover"
        >
          <Home className="h-3.5 w-3.5" />
          <span>{isFirstRun ? 'Skip to Home Page' : 'Back to Home Page'}</span>
        </button>
      </div>

      {/* Active Database Destination Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/30 bg-accent-soft/45 px-4 py-3 text-xs">
        <div className="flex items-center gap-2.5 min-w-0">
          <Database className="h-4 w-4 text-accent-text shrink-0" />
          <div className="min-w-0">
            <span className="font-semibold text-ink">Active Connected Database: </span>
            <span className="font-mono text-accent-text break-all">{dbDisplay}</span>
          </div>
        </div>
        {storage && (
          <div className="font-mono text-[11px] text-muted tabular-nums">
            {storage.totalRecipes.toLocaleString()} recipes · {storage.totalUsers} people ·{' '}
            {storage.configuredDataDir}
          </div>
        )}
      </div>

      {/* SECTION 1: Owner ID & Household People */}
      <section className="rounded-xl border border-edge bg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-editorial text-lg font-semibold text-ink">
              1. Owner Account & People Directory
            </h2>
            <p className="text-xs text-muted">
              Claim your Owner User ID in the database and add family or friends you want to share
              collections and recipes with.
            </p>
          </div>
          {!bootstrap.needsClaim && (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-accent/30 bg-accent-soft px-2.5 py-1 font-mono text-[11px] text-accent-text">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Owner Claimed (@{bootstrap.ownerUsername})</span>
            </span>
          )}
        </div>

        {/* Owner Claim Form (shown inline when unclaimed) */}
        {bootstrap.needsClaim ? (
          <form
            onSubmit={handleClaimOwnerInline}
            className="rounded-lg border border-accent/35 bg-subtle p-4 space-y-3"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-ink">
              <ShieldCheck className="h-4 w-4 text-accent-text" />
              <span>Claim Your Owner ID (Written Directly to Your Database)</span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-[11px] font-medium text-muted">Owner User ID</label>
                <input
                  type="text"
                  required
                  value={ownerUsername}
                  onChange={(e) => setOwnerUsername(e.target.value)}
                  className="mt-1 w-full rounded-md border border-edge bg-surface px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-muted">Display Name</label>
                <input
                  type="text"
                  value={ownerDisplayName}
                  onChange={(e) => setOwnerDisplayName(e.target.value)}
                  className="mt-1 w-full rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-muted">Email</label>
                <input
                  type="email"
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  className="mt-1 w-full rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-muted">
                  Owner Password (6+ chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={ownerPassword}
                  onChange={(e) => setOwnerPassword(e.target.value)}
                  placeholder="Create password"
                  className="mt-1 w-full rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="w-full sm:w-64">
                <label className="block text-[11px] font-medium text-muted">Confirm Password</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={ownerConfirm}
                  onChange={(e) => setOwnerConfirm(e.target.value)}
                  placeholder="Repeat password"
                  className="mt-1 w-full rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={claiming}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>{claiming ? 'Saving Owner...' : 'Claim Owner ID in Database'}</span>
              </button>
            </div>
            {claimError && (
              <div className="rounded-md border border-danger/35 bg-danger-soft px-3 py-2 text-xs text-danger">
                {claimError}
              </div>
            )}
          </form>
        ) : !user ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-edge bg-subtle px-4 py-3 text-xs">
            <span className="text-muted">
              Owner <span className="font-mono font-medium text-ink">@{bootstrap.ownerUsername}</span>{' '}
              is secured. Sign in to add household members or update server settings.
            </span>
            <button
              type="button"
              onClick={onOpenAuth}
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"
            >
              Sign In as Owner
            </button>
          </div>
        ) : null}

        {/* Kitchen Identity + Household Members */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-3 rounded-lg border border-edge bg-subtle/60 p-4">
            <div className="text-xs font-semibold text-ink">Kitchen & Default Sharing</div>
            <div>
              <label className="block text-[11px] font-medium text-muted">
                Kitchen / Archive Name
              </label>
              <input
                type="text"
                value={householdName}
                onChange={(e) => setHouseholdName(e.target.value)}
                placeholder="e.g. Family Recipe Vault"
                className="mt-1 w-full rounded-md border border-edge bg-surface px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-muted">
                Default Visibility for New & Imported Recipes
              </label>
              <select
                value={defaultVisibility}
                onChange={(e) => setDefaultVisibility(e.target.value as Visibility)}
                className="mt-1 w-full rounded-md border border-edge bg-surface px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
              >
                <option value="private">Private (Only me until shared)</option>
                <option value="shared">Shared (Selected people / collections)</option>
                <option value="public">Public (Visible in local catalog)</option>
              </select>
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-edge bg-subtle/60 p-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                <Users className="h-3.5 w-3.5 text-muted" />
                <span>People in Database ({directoryUsers.length})</span>
              </span>
            </div>

            {directoryUsers.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {directoryUsers.map((u) => (
                  <span
                    key={u.id}
                    className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2 py-1 text-[11px] text-ink"
                  >
                    <span className="font-medium">{u.displayName}</span>
                    <span className="font-mono text-muted">@{u.username}</span>
                  </span>
                ))}
              </div>
            )}

            {user?.role === 'owner' ? (
              <form onSubmit={handleAddMember} className="space-y-2 pt-1">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={memberName}
                    onChange={(e) => setMemberName(e.target.value)}
                    placeholder="Person's Name (e.g. Sarah)"
                    className="rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                  />
                  <input
                    type="text"
                    value={memberUsername}
                    onChange={(e) => setMemberUsername(e.target.value)}
                    placeholder="Username (optional)"
                    className="rounded-md border border-edge bg-surface px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={memberPassword}
                    onChange={(e) => setMemberPassword(e.target.value)}
                    placeholder="Optional password (6+ chars, or let them register later)"
                    className="flex-1 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={addingMember || !memberName.trim()}
                    className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-hover disabled:opacity-50"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>{addingMember ? 'Adding...' : 'Add'}</span>
                  </button>
                </div>
              </form>
            ) : (
              <p className="text-[11px] text-muted">
                Claim or sign in as Owner above to add household & friend names right here.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* SECTION 2: Local AI & Remix Engine Setup (No-GPU / WebGPU / Ollama / llama.cpp) */}
      <section className="rounded-xl border border-edge bg-surface p-5 space-y-4">
        <div>
          <h2 className="font-editorial text-lg font-semibold text-ink">
            2. Local AI & Remix Engine Configuration
          </h2>
          <p className="text-xs text-muted">
            Choose how Remix Studio and Lifestyle Meal Ideas run on your network. Saved permanently in
            your database (<span className="font-mono">app_meta</span>).
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {PROVIDER_CARDS.map((card) => {
            const Icon = card.icon;
            const active = aiConfig.provider === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => {
                  setAiConfig((prev) => ({ ...prev, provider: card.id }));
                  setAiTestResult(null);
                }}
                className={`flex flex-col rounded-xl border p-3.5 text-left transition-colors ${
                  active
                    ? 'border-accent bg-accent-soft/50 ring-1 ring-accent'
                    : 'border-edge bg-subtle/40 hover:bg-hover'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <Icon className={`h-4 w-4 ${active ? 'text-accent-text' : 'text-muted'}`} />
                  <span className="font-mono text-[10px] text-muted">{card.badge}</span>
                </div>
                <div className="mt-2 text-xs font-semibold text-ink">{card.title}</div>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">{card.description}</p>
              </button>
            );
          })}
        </div>

        {/* Provider-Specific Configuration Box */}
        {aiConfig.provider === 'nogpu' && (
          <div className="rounded-lg border border-edge bg-subtle p-4 text-xs text-muted">
            <div className="font-semibold text-ink">No-GPU Culinary Engine Selected</div>
            <p className="mt-1">
              Runs 100% locally with zero GPU or LLM server required. Handles Keto, Plant-Based,
              Gluten-Free, Dairy-Free, and High-Protein ingredient swaps, 2-recipe fusion mashups,
              and pantry meal ideas instantaneously.
            </p>
          </div>
        )}

        {aiConfig.provider === 'webgpu' && (
          <div className="rounded-lg border border-edge bg-subtle p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-ink">
                WebGPU Browser Device Check
              </div>
              <span
                className={`font-mono text-[11px] ${
                  webGpuInfo?.available ? 'text-accent-text' : 'text-warning'
                }`}
              >
                {webGpuInfo
                  ? webGpuInfo.available
                    ? `Detected: ${webGpuInfo.adapterName}`
                    : 'WebGPU Not Exposed — Will Auto-Fallback to No-GPU'
                  : 'Checking browser GPU...'}
              </span>
            </div>
            <p className="text-xs text-muted">{webGpuInfo?.reason}</p>
            <div className="max-w-md">
              <label className="block text-[11px] font-medium text-muted">
                Preferred Browser Model Preset
              </label>
              <input
                type="text"
                value={aiConfig.webGpuModel}
                onChange={(e) => setAiConfig((p) => ({ ...p, webGpuModel: e.target.value }))}
                className="mt-1 w-full rounded-md border border-edge bg-surface px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
              />
            </div>
          </div>
        )}

        {aiConfig.provider === 'ollama' && (
          <div className="rounded-lg border border-edge bg-subtle p-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-medium text-muted">
                  Ollama Server URL (LAN or localhost)
                </label>
                <input
                  type="text"
                  value={aiConfig.ollamaUrl}
                  onChange={(e) => setAiConfig((p) => ({ ...p, ollamaUrl: e.target.value }))}
                  placeholder="http://192.168.43.8:11434"
                  className="mt-1 w-full rounded-md border border-edge bg-surface px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-muted">
                  Ollama Model Name
                </label>
                <input
                  type="text"
                  value={aiConfig.ollamaModel}
                  onChange={(e) => setAiConfig((p) => ({ ...p, ollamaModel: e.target.value }))}
                  placeholder="llama3.2:3b"
                  className="mt-1 w-full rounded-md border border-edge bg-surface px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={testingAi}
                onClick={() => handleTestAi('ollama')}
                className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
              >
                {testingAi ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Globe className="h-3.5 w-3.5" />
                )}
                <span>Test Ollama & Fetch Installed Models</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setAiConfig((p) => ({
                    ...p,
                    ollamaUrl: `http://${window.location.hostname || '127.0.0.1'}:11434`,
                  }))
                }
                className="rounded-md border border-edge bg-surface px-2.5 py-1.5 font-mono text-[11px] text-muted hover:text-ink"
              >
                Use This Server IP (:11434)
              </button>
            </div>
          </div>
        )}

        {aiConfig.provider === 'llamacpp' && (
          <div className="rounded-lg border border-edge bg-subtle p-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-medium text-muted">
                  llama.cpp Server URL (llama-server)
                </label>
                <input
                  type="text"
                  value={aiConfig.llamaCppUrl}
                  onChange={(e) => setAiConfig((p) => ({ ...p, llamaCppUrl: e.target.value }))}
                  placeholder="http://192.168.43.8:8080"
                  className="mt-1 w-full rounded-md border border-edge bg-surface px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-muted">
                  Model Alias / GGUF Name
                </label>
                <input
                  type="text"
                  value={aiConfig.llamaCppModel}
                  onChange={(e) => setAiConfig((p) => ({ ...p, llamaCppModel: e.target.value }))}
                  placeholder="local-gguf"
                  className="mt-1 w-full rounded-md border border-edge bg-surface px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={testingAi}
                onClick={() => handleTestAi('llamacpp')}
                className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
              >
                {testingAi ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Globe className="h-3.5 w-3.5" />
                )}
                <span>Test llama.cpp Connection</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setAiConfig((p) => ({
                    ...p,
                    llamaCppUrl: `http://${window.location.hostname || '127.0.0.1'}:8080`,
                  }))
                }
                className="rounded-md border border-edge bg-surface px-2.5 py-1.5 font-mono text-[11px] text-muted hover:text-ink"
              >
                Use This Server IP (:8080)
              </button>
            </div>
          </div>
        )}

        {/* Live AI Test Feedback + Model Picker */}
        {aiTestResult && (
          <div
            className={`rounded-lg border p-3 text-xs ${
              aiTestResult.ok
                ? 'border-accent/35 bg-accent-soft/50 text-ink'
                : 'border-danger/35 bg-danger-soft text-danger'
            }`}
          >
            <div className="font-medium">
              {aiTestResult.ok
                ? `${aiTestResult.detail} (${aiTestResult.latencyMs}ms)`
                : aiTestResult.error}
            </div>
            {aiTestResult.models.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {aiTestResult.models.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() =>
                      setAiConfig((p) =>
                        aiConfig.provider === 'ollama'
                          ? { ...p, ollamaModel: m }
                          : { ...p, llamaCppModel: m }
                      )
                    }
                    className="rounded-md border border-edge bg-surface px-2 py-1 font-mono text-[11px] text-ink hover:border-accent"
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Creativity + Safe Fallback Controls */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-edge pt-3 text-xs">
          <label className="flex items-center gap-2 text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={aiConfig.fallbackToNoGpu}
              onChange={(e) =>
                setAiConfig((p) => ({ ...p, fallbackToNoGpu: e.target.checked }))
              }
              className="accent-accent"
            />
            <span>
              Automatically fall back to <strong>No-GPU Culinary Engine</strong> if Ollama /
              llama.cpp / WebGPU is unavailable
            </span>
          </label>

          <div className="flex items-center gap-2">
            <span className="text-muted">Creativity ({aiConfig.temperature.toFixed(1)})</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.1}
              value={aiConfig.temperature}
              onChange={(e) =>
                setAiConfig((p) => ({ ...p, temperature: Number(e.target.value) }))
              }
              className="w-24 accent-accent"
            />
          </div>
        </div>
      </section>

      {saveError && (
        <div className="rounded-lg border border-danger/35 bg-danger-soft px-4 py-3 text-xs text-danger">
          {saveError}
        </div>
      )}

      {/* Save & Return to Home Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-edge bg-surface p-4">
        <div className="text-xs text-muted">
          {workspaceConfig.updatedAt
            ? `Last saved in database: ${new Date(workspaceConfig.updatedAt).toLocaleString()}`
            : 'Click Save to persist these choices into your database and open your Recipe Archive.'}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={saving || !canSaveConfig}
            onClick={() => handleSaveAll(false)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-subtle px-3.5 py-2 text-xs font-medium text-ink hover:bg-hover disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Save Only</span>
          </button>
          <button
            type="button"
            disabled={saving || !canSaveConfig}
            onClick={() => handleSaveAll(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>
              {saving ? 'Saving to Database...' : 'Save Configuration & Open FoodCraft Home'}
            </span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
