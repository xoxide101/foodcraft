import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { api, setAuthToken, type AuthBootstrapInfo } from './api.ts';
import { AuthModal } from './components/AuthModal.tsx';
import { CollectionsAccessView } from './components/CollectionsAccessView.tsx';
import { DebugDiagnosticsView } from './components/DebugDiagnosticsView.tsx';
import { LifestyleIdeasView } from './components/LifestyleIdeasView.tsx';
import { LocalImportUploadView } from './components/LocalImportUploadView.tsx';
import { RecipeExplorer } from './components/RecipeExplorer.tsx';
import { RemixStudio } from './components/RemixStudio.tsx';
import { Sidebar, type WorkspaceTab } from './components/Sidebar.tsx';
import { TopBar } from './components/TopBar.tsx';
import { WorkspaceSetupView } from './components/WorkspaceSetupView.tsx';
import type {
  Recipe,
  RecipeCollection,
  StorageStatus,
  UserSummary,
  WorkspaceConfig,
} from './types.ts';

const DEFAULT_WORKSPACE_CONFIG: WorkspaceConfig = {
  setupCompleted: false,
  siteTitle: 'FoodCraft',
  householdName: 'My Kitchen',
  defaultVisibility: 'private',
  aiConfig: {
    provider: 'nogpu',
    ollamaUrl: 'http://127.0.0.1:11434',
    ollamaModel: 'llama3.2:3b',
    llamaCppUrl: 'http://127.0.0.1:8080',
    llamaCppModel: 'local-gguf',
    webGpuModel: 'Llama-3.2-1B-Instruct-q4f16_1',
    temperature: 0.4,
    fallbackToNoGpu: true,
  },
  updatedAt: '',
};

interface DirectoryUser {
  id: number;
  username: string;
  displayName: string;
  email: string;
  role: 'owner' | 'member';
  claimed: boolean;
}

function getInitialTheme(): 'light' | 'dark' {
  if (typeof document !== 'undefined' && document.documentElement.classList.contains('dark')) {
    return 'dark';
  }
  return 'light';
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('explorer');
  const [localSubTab, setLocalSubTab] = useState<'author' | 'bulk'>('bulk');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [navExpanded, setNavExpanded] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);

  const [user, setUser] = useState<UserSummary | null>(null);
  const [bootstrap, setBootstrap] = useState<AuthBootstrapInfo>({
    needsClaim: false,
    envPasscodeConfigured: false,
    ownerUsername: 'xoxide101',
  });
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [storage, setStorage] = useState<StorageStatus | null>(null);
  const [workspaceConfig, setWorkspaceConfig] = useState<WorkspaceConfig>(DEFAULT_WORKSPACE_CONFIG);
  const [firstRunChecked, setFirstRunChecked] = useState(false);
  const [collections, setCollections] = useState<RecipeCollection[]>([]);
  const [directoryUsers, setDirectoryUsers] = useState<DirectoryUser[]>([]);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const [remixTarget, setRemixTarget] = useState<Recipe | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.classList.toggle('dark', next === 'dark');
      try {
        localStorage.setItem('foodcraft_theme', next);
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  }, []);

  // Sync theme on mount and support Alt+T desktop shortcut
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  useEffect(() => {
    function handleThemeShortcut(e: KeyboardEvent) {
      if (e.altKey && (e.key === 't' || e.key === 'T')) {
        e.preventDefault();
        toggleTheme();
      }
    }
    window.addEventListener('keydown', handleThemeShortcut);
    return () => window.removeEventListener('keydown', handleThemeShortcut);
  }, [toggleTheme]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  const loadWorkspaceData = useCallback(async (signedInUser: UserSummary | null) => {
    try {
      const [statusRes, colRes, cfgRes] = await Promise.all([
        api.getStorageStatus(),
        api.getCollections(),
        api.getWorkspaceConfig().catch(() => null),
      ]);
      setStorage(statusRes);
      setCollections(colRes.collections);
      if (cfgRes?.config) {
        setWorkspaceConfig(cfgRes.config);
      }
      if (signedInUser) {
        const usersRes = await api.getUsers();
        setDirectoryUsers(usersRes.users);
      } else {
        setDirectoryUsers([]);
      }
      return cfgRes?.config || null;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    api
      .getAuthStatus()
      .then(async (res) => {
        setUser(res.user);
        setBootstrap(res.bootstrap);
        const cfg = await loadWorkspaceData(res.user);
        if (!firstRunChecked) {
          setFirstRunChecked(true);
          if (cfg && !cfg.setupCompleted) {
            setActiveTab('setup');
          }
        }
      })
      .catch(() => {
        loadWorkspaceData(null);
      });
  }, [loadWorkspaceData, firstRunChecked]);

  const handleDataMutated = useCallback(() => {
    setRefreshSignal((n) => n + 1);
    loadWorkspaceData(user);
  }, [loadWorkspaceData, user]);

  function handleAuthenticated(authenticatedUser: UserSummary) {
    setUser(authenticatedUser);
    setBootstrap((prev) => ({ ...prev, needsClaim: false }));
    setRefreshSignal((n) => n + 1);
    loadWorkspaceData(authenticatedUser);
    showToast(`Signed in as ${authenticatedUser.displayName} (@${authenticatedUser.username}).`);
  }

  function handleSignOut() {
    setAuthToken(null);
    setUser(null);
    setRefreshSignal((n) => n + 1);
    loadWorkspaceData(null);
    showToast('Signed out. Viewing Public Catalog.');
  }

  function handleRemixRecipe(recipe: Recipe) {
    setRemixTarget(recipe);
    setActiveTab('remix');
  }

  function handleNewRecipe() {
    if (!user) {
      setAuthModalOpen(true);
      return;
    }
    setLocalSubTab('author');
    setActiveTab('local');
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-canvas text-ink">
      {/* Slim Windows 11 Fluent Command Title Bar */}
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        theme={theme}
        onToggleTheme={toggleTheme}
        navExpanded={navExpanded}
        onToggleNavExpanded={() => setNavExpanded((v) => !v)}
        user={user}
        storage={storage}
        onOpenMobileNav={() => setMobileNavOpen(true)}
        onNewRecipe={handleNewRecipe}
        onOpenAuth={() => setAuthModalOpen(true)}
        onSignOut={handleSignOut}
      />

      {/* Windows Desktop Split: Collapsible NavigationView Pane + Independent Scrollable Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          expanded={navExpanded}
          theme={theme}
          onToggleTheme={toggleTheme}
          user={user}
          storage={storage}
          mobileOpen={mobileNavOpen}
          onCloseMobile={() => setMobileNavOpen(false)}
          onOpenAuth={() => setAuthModalOpen(true)}
          onSignOut={handleSignOut}
        />

        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-canvas">
          {/* Slim First-Run Owner Setup Strip (non-modal, zero arrival popup) */}
          {!user && bootstrap.needsClaim && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge bg-surface px-4 py-1.5 text-xs lg:px-5">
              <div className="flex items-center gap-2 text-ink">
                <ShieldCheck className="h-3.5 w-3.5 text-accent-text shrink-0" />
                <span>
                  Claim owner{' '}
                  <span className="font-mono font-medium">@{bootstrap.ownerUsername}</span> to
                  unlock private recipes, per-person sharing, and bulk imports.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="rounded-md bg-accent px-2.5 py-1 text-[11px] font-medium text-white hover:bg-accent-hover whitespace-nowrap"
              >
                Claim Owner
              </button>
            </div>
          )}

          <main className="mx-auto w-full max-w-[1480px] flex-1 px-3 py-3 sm:px-4 lg:px-5">
            {activeTab === 'explorer' && (
              <RecipeExplorer
                user={user}
                collections={collections}
                directoryUsers={directoryUsers}
                refreshSignal={refreshSignal}
                onRemixRecipe={handleRemixRecipe}
                onDataMutated={handleDataMutated}
                onNotify={showToast}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}

            {activeTab === 'remix' && (
              <RemixStudio
                user={user}
                initialSourceRecipe={remixTarget}
                collections={collections}
                aiConfig={workspaceConfig.aiConfig}
                dbShortLabel={storage?.dbEngine === 'mysql' ? 'MariaDB' : 'SQLite Vault'}
                onOpenAiSetup={() => setActiveTab('setup')}
                onSavedRemix={handleDataMutated}
                onNotify={showToast}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}

            {activeTab === 'ideas' && (
              <LifestyleIdeasView
                user={user}
                aiConfig={workspaceConfig.aiConfig}
                dbShortLabel={storage?.dbEngine === 'mysql' ? 'MariaDB' : 'SQLite Vault'}
                onOpenAiSetup={() => setActiveTab('setup')}
                onSavedIdea={handleDataMutated}
                onNotify={showToast}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}

            {activeTab === 'access' && (
              <CollectionsAccessView
                user={user}
                collections={collections}
                directoryUsers={directoryUsers}
                refreshSignal={refreshSignal}
                onDataMutated={handleDataMutated}
                onNotify={showToast}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}

            {activeTab === 'local' && (
              <LocalImportUploadView
                key={localSubTab}
                initialMode={localSubTab}
                user={user}
                storage={storage}
                collections={collections}
                directoryUsers={directoryUsers}
                onDataMutated={handleDataMutated}
                onNotify={showToast}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}

            {activeTab === 'setup' && (
              <WorkspaceSetupView
                user={user}
                bootstrap={bootstrap}
                storage={storage}
                workspaceConfig={workspaceConfig}
                directoryUsers={directoryUsers}
                isFirstRun={!workspaceConfig.setupCompleted}
                onAuthenticated={handleAuthenticated}
                onConfigSaved={(nextCfg, goHome) => {
                  setWorkspaceConfig(nextCfg);
                  if (goHome) setActiveTab('explorer');
                }}
                onMembersUpdated={() => loadWorkspaceData(user)}
                onGoHome={() => setActiveTab('explorer')}
                onOpenAuth={() => setAuthModalOpen(true)}
                onNotify={showToast}
              />
            )}

            {activeTab === 'debug' && (
              <DebugDiagnosticsView
                user={user}
                refreshSignal={refreshSignal}
                onNotify={showToast}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}
          </main>
        </div>
      </div>

      <AuthModal
        open={authModalOpen}
        bootstrap={bootstrap}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
      />

      {toast && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-50 flex max-w-md items-center gap-3 rounded-lg border border-edge-strong bg-ink px-3.5 py-2.5 text-xs font-medium text-surface shadow-xl"
        >
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="opacity-70 hover:opacity-100"
            aria-label="Dismiss notification"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
