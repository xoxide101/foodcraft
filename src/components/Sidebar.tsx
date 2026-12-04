import React from 'react';
import {
  BookOpen,
  Bug,
  Database,
  FolderLock,
  LogIn,
  LogOut,
  Moon,
  Shuffle,
  SlidersHorizontal,
  Sun,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type { StorageStatus, UserSummary } from '../types.ts';

export type WorkspaceTab = 'explorer' | 'remix' | 'ideas' | 'access' | 'local' | 'setup' | 'debug';

interface SidebarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  expanded: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  user: UserSummary | null;
  storage: StorageStatus | null;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenAuth: () => void;
  onSignOut: () => void;
}

const NAV_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  caption: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'explorer', label: 'Recipe Explorer', caption: 'Search, A–Z & cards', icon: BookOpen },
  { id: 'remix', label: 'Remix Studio', caption: 'Lifestyle & fusion', icon: Shuffle },
  { id: 'ideas', label: 'Lifestyle Ideas', caption: 'Pantry meal ideas', icon: UtensilsCrossed },
  { id: 'access', label: 'Collections', caption: 'Per-person sharing', icon: FolderLock },
  { id: 'local', label: 'Import & SQL', caption: 'CSV, Drive & SQL', icon: Database },
  { id: 'setup', label: 'Setup & AI', caption: 'Owner, Ollama, GPU', icon: SlidersHorizontal },
  { id: 'debug', label: 'Debug & Logs', caption: 'DB health & trace', icon: Bug },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  expanded,
  theme,
  onToggleTheme,
  user,
  storage,
  mobileOpen,
  onCloseMobile,
  onOpenAuth,
  onSignOut,
}: SidebarProps) {
  function renderNavBody(isExpanded: boolean, isMobile = false) {
    return (
      <div className="flex h-full flex-col border-r border-edge bg-chrome select-none">
        {isMobile && (
          <div className="flex h-11 items-center justify-between border-b border-edge px-4">
            <span className="font-editorial text-base font-semibold text-ink">FoodCraft</span>
            <button
              type="button"
              onClick={onCloseMobile}
              className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-ink"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Windows Fluent NavigationView List */}
        <nav className="flex-1 space-y-1 p-1.5" aria-label="Workspace navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectTab(item.id);
                  if (isMobile) onCloseMobile();
                }}
                title={!isExpanded ? `${item.label} — ${item.caption}` : undefined}
                aria-current={active ? 'page' : undefined}
                className={`group flex w-full items-center rounded-md transition-colors ${
                  isExpanded ? 'gap-2.5 px-2.5 py-2 text-left' : 'justify-center py-2.5 px-0'
                } ${
                  active
                    ? 'bg-surface text-accent-text shadow-2xs ring-1 ring-edge'
                    : 'text-ink hover:bg-hover'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? 'text-accent-text' : 'text-muted group-hover:text-ink'
                  }`}
                />
                {isExpanded && (
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium leading-tight">{item.label}</div>
                    <div className="truncate text-[10px] text-muted leading-tight mt-0.5">
                      {item.caption}
                    </div>
                  </div>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Vault Summary & Quick Theme / Auth Controls */}
        <div className="border-t border-edge p-1.5 space-y-1">
          {isExpanded && storage && (
            <div className="rounded-md border border-edge bg-surface px-2.5 py-2 text-[11px]">
              <div className="flex items-center justify-between text-muted">
                <span>{storage.dbEngine === 'mysql' ? 'MariaDB Server' : 'SQLite Vault'}</span>
                <span className="font-mono font-medium text-ink tabular-nums">
                  {storage.accessibleRecipes.toLocaleString()}/{storage.totalRecipes.toLocaleString()}
                </span>
              </div>
              <div
                className="mt-0.5 truncate font-mono text-[10px] text-faint"
                title={storage.dbLabel || storage.dbPath}
              >
                {storage.dbLabel || (storage.usingConfiguredDir ? storage.configuredDataDir : './data/foodcraft.db')}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
            className={`flex w-full items-center rounded-md text-xs text-muted hover:bg-hover hover:text-ink transition-colors ${
              isExpanded ? 'gap-2.5 px-2.5 py-2' : 'justify-center py-2'
            }`}
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 shrink-0 text-warning" />
            ) : (
              <Moon className="h-4 w-4 shrink-0 text-accent-text" />
            )}
            {isExpanded && (
              <span className="truncate font-medium">
                {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
              </span>
            )}
          </button>

          {user ? (
            <button
              type="button"
              onClick={onSignOut}
              title={`Sign out @${user.username}`}
              className={`flex w-full items-center rounded-md text-xs text-muted hover:bg-hover hover:text-danger transition-colors ${
                isExpanded ? 'gap-2.5 px-2.5 py-2' : 'justify-center py-2'
              }`}
            >
              <LogOut className="h-4 w-4 shrink-0" />
              {isExpanded && (
                <div className="min-w-0 flex-1 text-left">
                  <div className="truncate font-medium text-ink">{user.displayName}</div>
                  <div className="truncate text-[10px] text-muted">Sign out @{user.username}</div>
                </div>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                onOpenAuth();
                if (isMobile) onCloseMobile();
              }}
              title="Sign In or Claim Owner"
              className={`flex w-full items-center rounded-md text-xs text-accent-text hover:bg-hover transition-colors ${
                isExpanded ? 'gap-2.5 px-2.5 py-2 font-medium' : 'justify-center py-2'
              }`}
            >
              <LogIn className="h-4 w-4 shrink-0" />
              {isExpanded && <span className="truncate">Sign In</span>}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Desktop Collapsible Windows 11 NavigationView Pane (52px compact rail <-> 208px labeled pane) */}
      <aside
        aria-label="Application navigation pane"
        className={`hidden md:block shrink-0 transition-[width] duration-150 ease-out motion-reduce:transition-none ${
          expanded ? 'w-52' : 'w-[50px]'
        }`}
      >
        {renderNavBody(expanded, false)}
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={onCloseMobile} />
          <aside className="relative z-10 w-60 max-w-[82vw]">{renderNavBody(true, true)}</aside>
        </div>
      )}
    </>
  );
}
