import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Database,
  LogOut,
  Menu,
  Moon,
  PanelLeft,
  Plus,
  Sun,
  UserCheck,
} from 'lucide-react';
import type { StorageStatus, UserSummary } from '../types.ts';
import type { WorkspaceTab } from './Sidebar.tsx';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  navExpanded: boolean;
  onToggleNavExpanded: () => void;
  user: UserSummary | null;
  storage: StorageStatus | null;
  onOpenMobileNav: () => void;
  onNewRecipe: () => void;
  onOpenAuth: () => void;
  onSignOut: () => void;
}

const NAV_TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'explorer', label: 'Explorer' },
  { id: 'remix', label: 'Remix' },
  { id: 'ideas', label: 'Ideas' },
  { id: 'access', label: 'Collections' },
  { id: 'local', label: 'Import & SQL' },
  { id: 'debug', label: 'Debug' },
];

export function TopBar({
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  navExpanded,
  onToggleNavExpanded,
  user,
  storage,
  onOpenMobileNav,
  onNewRecipe,
  onOpenAuth,
  onSignOut,
}: TopBarProps) {
  const [accountOpen, setAccountOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!accountOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setAccountOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [accountOpen]);

  return (
    <header className="z-30 flex h-11 shrink-0 items-center justify-between gap-4 border-b border-edge bg-chrome px-3 select-none lg:px-4">
      {/* Zone 1: Windows Nav Pane Toggle + App Brand Wordmark */}
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onOpenMobileNav}
          className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-ink md:hidden"
          aria-label="Open navigation menu"
        >
          <Menu className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onToggleNavExpanded}
          title={navExpanded ? 'Collapse navigation pane' : 'Expand navigation pane'}
          aria-label={navExpanded ? 'Collapse navigation pane' : 'Expand navigation pane'}
          aria-pressed={navExpanded}
          className="hidden md:inline-flex items-center justify-center rounded-md p-1.5 text-muted hover:bg-hover hover:text-ink transition-colors"
        >
          <PanelLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('explorer')}
          className="font-editorial text-[16px] font-semibold tracking-tight text-ink whitespace-nowrap shrink-0 hover:text-accent-text transition-colors"
        >
          FoodCraft
        </button>
      </div>

      {/* Zone 2: Clean Single-Line Section Switcher */}
      <nav
        aria-label="Primary workspace navigation"
        className="hidden md:flex items-center gap-5 h-full"
      >
        {NAV_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              className={`relative flex h-full items-center text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                active ? 'text-accent-text' : 'text-muted hover:text-ink'
              }`}
            >
              <span>{tab.label}</span>
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-accent-text"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Theme Toggle, Compact Account/Vault Popover & Primary CTA */}
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleTheme}
          title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode (Alt+T)`}
          aria-label={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
          className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-surface px-2 py-1 text-xs font-medium text-muted hover:bg-hover hover:text-ink transition-colors whitespace-nowrap shrink-0"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="h-3.5 w-3.5 text-warning" />
              <span className="hidden sm:inline">Light</span>
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5 text-accent-text" />
              <span className="hidden sm:inline">Dark</span>
            </>
          )}
        </button>

        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setAccountOpen((v) => !v)}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-transparent px-2 py-1 text-xs text-muted hover:border-edge hover:bg-surface hover:text-ink transition-colors whitespace-nowrap shrink-0"
            aria-expanded={accountOpen}
            aria-haspopup="menu"
          >
            <Database className="h-3.5 w-3.5 text-accent-text" />
            <span className="max-w-[120px] truncate font-medium text-ink">
              {user ? `@${user.username}` : 'Guest'}
            </span>
            {storage && (
              <span className="font-mono text-[11px] text-faint tabular-nums">
                · {storage.accessibleRecipes.toLocaleString()}
              </span>
            )}
            <ChevronDown
              className={`h-3 w-3 transition-transform duration-150 ${accountOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {accountOpen && (
            <div
              role="menu"
              className="absolute right-0 mt-1.5 w-64 rounded-lg border border-edge bg-surface p-3 text-xs shadow-xl z-50"
            >
              <div className="border-b border-edge pb-2.5">
                <div className="font-medium text-ink">
                  {user ? user.displayName : 'Guest (Public Catalog)'}
                </div>
                <div className="mt-0.5 text-[11px] text-muted">
                  {user
                    ? `@${user.username} · ${user.role === 'owner' ? 'Archive Owner' : 'Member'}`
                    : 'Sign in to access private recipes & imports'}
                </div>
              </div>

              {storage && (
                <div className="border-b border-edge py-2.5 space-y-1">
                  <div className="flex items-center justify-between text-muted">
                    <span>
                      {storage.dbEngine === 'mysql' ? 'MariaDB / MySQL Server' : 'Local SQLite Vault'}
                    </span>
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {storage.accessibleRecipes.toLocaleString()} / {storage.totalRecipes.toLocaleString()}
                    </span>
                  </div>
                  <div
                    className="truncate font-mono text-[10px] text-accent-text"
                    title={storage.dbLabel || storage.dbPath}
                  >
                    {storage.dbLabel ||
                      (storage.usingConfiguredDir ? storage.configuredDataDir : './data/foodcraft.db')}
                  </div>
                </div>
              )}

              <div className="pt-2 space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    onToggleTheme();
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left font-medium text-ink hover:bg-hover transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    {theme === 'dark' ? (
                      <Sun className="h-3.5 w-3.5 text-warning" />
                    ) : (
                      <Moon className="h-3.5 w-3.5 text-accent-text" />
                    )}
                    <span>Appearance</span>
                  </span>
                  <span className="text-[11px] text-muted capitalize">{theme}</span>
                </button>

                {user ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAccountOpen(false);
                      onSignOut();
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left font-medium text-danger hover:bg-danger-soft transition-colors"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Sign Out</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setAccountOpen(false);
                      onOpenAuth();
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left font-medium text-accent-text hover:bg-hover transition-colors"
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    <span>Sign In or Claim Owner</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {user ? (
          <button
            type="button"
            onClick={onNewRecipe}
            className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Recipe</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover transition-colors whitespace-nowrap shrink-0"
          >
            <UserCheck className="h-3.5 w-3.5" />
            <span>Sign In</span>
          </button>
        )}
      </div>
    </header>
  );
}
