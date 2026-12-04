import React, { useCallback, useEffect, useState } from 'react';
import {
  Database,
  FolderLock,
  Globe,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
  Users,
} from 'lucide-react';
import { api } from '../api.ts';
import type {
  RecipeCollection,
  SharePermission,
  SourceListSummary,
  UserSummary,
  Visibility,
} from '../types.ts';

interface DirectoryUser {
  id: number;
  username: string;
  displayName: string;
  email: string;
  role: 'owner' | 'member';
  claimed: boolean;
}

interface CollectionsAccessViewProps {
  user: UserSummary | null;
  collections: RecipeCollection[];
  directoryUsers: DirectoryUser[];
  refreshSignal: number;
  onDataMutated: () => void;
  onNotify: (msg: string) => void;
  onRequireAuth: () => void;
}

function ListPermissionLabel({ list }: { list: SourceListSummary }) {
  if (list.dominantVisibility === 'public') {
    return (
      <span className="inline-flex items-center gap-1 font-mono font-semibold text-success">
        <Globe className="h-3 w-3" />
        <span>LIST ALL (Public)</span>
      </span>
    );
  }
  if (list.dominantVisibility === 'shared') {
    return (
      <span className="inline-flex items-center gap-1 font-mono font-semibold text-warning">
        <Users className="h-3 w-3" />
        <span>LIST GROUP ({list.sharedWith.length} users)</span>
      </span>
    );
  }
  if (list.dominantVisibility === 'private') {
    return (
      <span className="inline-flex items-center gap-1 font-mono font-semibold text-muted">
        <Lock className="h-3 w-3" />
        <span>LIST PRIVATE</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 font-mono font-semibold text-accent-text">
      <Layers className="h-3 w-3" />
      <span>
        MIXED ({list.privateCount} priv · {list.sharedCount} grp · {list.publicCount} pub)
      </span>
    </span>
  );
}

export function CollectionsAccessView({
  user,
  collections,
  directoryUsers,
  refreshSignal,
  onDataMutated,
  onNotify,
  onRequireAuth,
}: CollectionsAccessViewProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('private');
  const [selectedUserIds, setSelectedUserIds] = useState<number[]>([]);
  const [creating, setCreating] = useState(false);

  // Editing an existing collection's permissions
  const [editingCol, setEditingCol] = useState<RecipeCollection | null>(null);
  const [editVis, setEditVis] = useState<Visibility>('private');
  const [editGrants, setEditGrants] = useState<Record<number, SharePermission>>({});
  const [applyToRecipes, setApplyToRecipes] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  // Source Lists (Import Identifiers) & Bulk Permission Switching
  const [sourceLists, setSourceLists] = useState<SourceListSummary[]>([]);
  const [loadingLists, setLoadingLists] = useState(false);
  const [editingList, setEditingList] = useState<SourceListSummary | null>(null);
  const [listVis, setListVis] = useState<Visibility>('private');
  const [listGrants, setListGrants] = useState<Record<number, SharePermission>>({});
  const [listCollectionTarget, setListCollectionTarget] = useState<string>('keep');
  const [listRenameTo, setListRenameTo] = useState<string>('');
  const [savingList, setSavingList] = useState(false);

  const otherUsers = directoryUsers.filter((u) => u.id !== user?.id);
  const ownedCollections = collections.filter((c) => c.canEdit);

  const loadSourceLists = useCallback(async () => {
    setLoadingLists(true);
    try {
      const res = await api.getSourceLists();
      setSourceLists(res.lists);
    } catch {
      // keep existing list state on transient error
    } finally {
      setLoadingLists(false);
    }
  }, []);

  useEffect(() => {
    void loadSourceLists();
  }, [loadSourceLists, user?.id, refreshSignal]);

  function startEditList(list: SourceListSummary) {
    setEditingList(list);
    setListVis(list.dominantVisibility === 'mixed' ? 'private' : list.dominantVisibility);
    const map: Record<number, SharePermission> = {};
    list.sharedWith.forEach((g) => {
      map[g.userId] = g.permission;
    });
    setListGrants(map);
    setListCollectionTarget('keep');
    setListRenameTo(list.sourceBatch);
  }

  async function handleQuickSwitchList(list: SourceListSummary, targetVis: 'private' | 'public') {
    if (!user) {
      onRequireAuth();
      return;
    }
    setSavingList(true);
    try {
      const res = await api.updateSourceListAccess({
        sourceBatch: list.sourceBatch,
        visibility: targetVis,
      });
      await loadSourceLists();
      onDataMutated();
      onNotify(
        `Moved ${res.updatedRecipes.toLocaleString()} recipes in "${res.sourceBatch}" to ${
          targetVis === 'public' ? 'LIST ALL (Public)' : 'LIST PRIVATE (Owner Only)'
        }.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to switch list permission set.');
    } finally {
      setSavingList(false);
    }
  }

  async function handleSaveListAccess() {
    if (!editingList) return;
    if (!user) {
      onRequireAuth();
      return;
    }
    setSavingList(true);
    try {
      const grants = Object.entries(listGrants).map(([uid, permission]) => ({
        userId: Number(uid),
        permission,
      }));
      const collectionIdPayload =
        listCollectionTarget === 'keep'
          ? undefined
          : listCollectionTarget === 'none'
          ? null
          : Number(listCollectionTarget);

      const cleanRename = listRenameTo.trim();
      const res = await api.updateSourceListAccess({
        sourceBatch: editingList.sourceBatch,
        visibility: listVis,
        grants: listVis === 'shared' ? grants : [],
        collectionId: collectionIdPayload,
        renameTo: cleanRename && cleanRename !== editingList.sourceBatch ? cleanRename : undefined,
      });

      setEditingList(null);
      await loadSourceLists();
      onDataMutated();
      const tierLabel =
        listVis === 'public'
          ? 'LIST ALL (Public)'
          : listVis === 'shared'
          ? `LIST GROUP (${grants.length} user${grants.length === 1 ? '' : 's'})`
          : 'LIST PRIVATE (Owner Only)';
      onNotify(
        `Applied ${tierLabel} across ${res.updatedRecipes.toLocaleString()} recipes in "${res.sourceBatch}".`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update source list permissions.');
    } finally {
      setSavingList(false);
    }
  }

  function startEdit(col: RecipeCollection) {
    setEditingCol(col);
    setEditVis(col.visibility);
    const map: Record<number, SharePermission> = {};
    col.sharedWith.forEach((g) => {
      map[g.userId] = g.permission;
    });
    setEditGrants(map);
    setApplyToRecipes(true);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!name.trim()) return;
    setCreating(true);
    try {
      await api.createCollection({
        name: name.trim(),
        description: description.trim(),
        visibility,
        shareWithUserIds: visibility === 'shared' ? selectedUserIds : [],
      });
      setName('');
      setDescription('');
      setVisibility('private');
      setSelectedUserIds([]);
      onDataMutated();
      onNotify(`Created collection "${name.trim()}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create collection.');
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveEdit() {
    if (!editingCol) return;
    setSavingEdit(true);
    try {
      const grants = Object.entries(editGrants).map(([uid, permission]) => ({
        userId: Number(uid),
        permission,
      }));
      await api.updateCollectionShares(editingCol.id, {
        visibility: editVis,
        grants,
        applyToRecipes,
      });
      onDataMutated();
      onNotify(`Updated access permissions for "${editingCol.name}".`);
      setEditingCol(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update collection access.');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDelete(col: RecipeCollection) {
    try {
      await api.deleteCollection(col.id);
      if (editingCol?.id === col.id) setEditingCol(null);
      onDataMutated();
      onNotify(`Deleted collection "${col.name}" (recipes preserved).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete collection.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-ink">
          Import Lists, Collections &amp; Per-Person Access
        </h1>
        <p className="mt-1.5 text-sm text-muted">
          Move entire imported documents or custom source lists between{' '}
          <span className="font-mono text-ink">LIST PRIVATE</span>,{' '}
          <span className="font-mono text-ink">LIST GROUP</span>, and{' '}
          <span className="font-mono text-ink">LIST ALL</span> in one indexed SQLite update, or
          organize curated collections.
        </p>
      </div>

      {/* Section 1: Import Source Lists & Bulk Permission Switcher */}
      <section className="rounded-xl border border-edge bg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-accent-text">
              <Database className="h-4 w-4" />
              <span>Source-Identifier Bulk Access Control</span>
            </div>
            <h2 className="mt-0.5 font-editorial text-xl font-semibold text-ink">
              Import Lists (Document / Custom List Identifiers)
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Every imported batch keeps its source document or custom name as a list identifier so
              you can bulk-switch visibility or assign specific users—even across millions of rows.
            </p>
          </div>
          <button
            type="button"
            disabled={loadingLists}
            onClick={() => void loadSourceLists()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-subtle px-3 py-1.5 text-xs font-medium text-ink hover:bg-hover disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingLists ? 'animate-spin' : ''}`} />
            <span>Refresh Lists</span>
          </button>
        </div>

        {sourceLists.length === 0 ? (
          <div className="rounded-lg border border-dashed border-edge bg-subtle px-5 py-7 text-center text-xs text-muted">
            No imported source lists found yet. Import a CSV, JSON, JSONL, or Google Drive file from{' '}
            <strong className="text-ink">Import &amp; SQL</strong> to manage its bulk permission set
            here.
          </div>
        ) : (
          <div className="divide-y divide-edge rounded-lg border border-edge">
            {sourceLists.map((list) => {
              const isEditing =
                editingList?.sourceBatch === list.sourceBatch &&
                editingList?.ownerId === list.ownerId;
              return (
                <div key={`${list.ownerId}:${list.sourceBatch}`} className="p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                        <ListPermissionLabel list={list} />
                        <span aria-hidden="true">·</span>
                        <span>Owner @{list.ownerUsername}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono font-medium text-ink tabular-nums">
                          {list.recipeCount.toLocaleString()}{' '}
                          {list.recipeCount === 1 ? 'recipe' : 'recipes'}
                        </span>
                      </div>
                      <div
                        className="mt-1 truncate font-mono text-sm font-semibold text-ink"
                        title={list.sourceBatch}
                      >
                        {list.sourceBatch}
                      </div>
                      {list.canManage && list.sharedWith.length > 0 && (
                        <div className="mt-1 text-xs text-muted">
                          Group Access:{' '}
                          {list.sharedWith
                            .map((g) => `${g.displayName} (@${g.username} · ${g.permission})`)
                            .join(', ')}
                        </div>
                      )}
                    </div>

                    {list.canManage && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {list.dominantVisibility !== 'private' && (
                          <button
                            type="button"
                            disabled={savingList}
                            onClick={() => void handleQuickSwitchList(list, 'private')}
                            className="inline-flex items-center gap-1 rounded-md border border-edge bg-subtle px-2.5 py-1.5 text-[11px] font-medium text-ink hover:bg-hover disabled:opacity-50"
                            title="Move entire list to Private (Owner Only)"
                          >
                            <Lock className="h-3 w-3 text-muted" />
                            <span>Set Private</span>
                          </button>
                        )}
                        {list.dominantVisibility !== 'public' && (
                          <button
                            type="button"
                            disabled={savingList}
                            onClick={() => void handleQuickSwitchList(list, 'public')}
                            className="inline-flex items-center gap-1 rounded-md border border-edge bg-subtle px-2.5 py-1.5 text-[11px] font-medium text-success hover:bg-hover disabled:opacity-50"
                            title="Move entire list to Public (All Users & Guests)"
                          >
                            <Globe className="h-3 w-3" />
                            <span>Set Public (All)</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => (isEditing ? setEditingList(null) : startEditList(list))}
                          className="rounded-md bg-accent px-3 py-1.5 text-[11px] font-medium text-white hover:bg-accent-hover"
                        >
                          {isEditing ? 'Close' : 'Manage Group / Rename'}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Inline Bulk List Access Editor */}
                  {isEditing && (
                    <div className="space-y-4 rounded-lg border border-edge bg-subtle p-4">
                      <div>
                        <div className="text-xs font-semibold text-ink">
                          Permission Set for Entire List ({list.recipeCount.toLocaleString()}{' '}
                          recipes)
                        </div>
                        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                          {(
                            [
                              ['private', 'LIST PRIVATE', 'Owner only'],
                              ['shared', 'LIST GROUP', 'Specific users'],
                              ['public', 'LIST ALL', 'Public catalog'],
                            ] as const
                          ).map(([tier, label, sub]) => (
                            <button
                              key={tier}
                              type="button"
                              onClick={() => setListVis(tier)}
                              className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                                listVis === tier
                                  ? 'border-accent bg-accent text-white'
                                  : 'border-edge bg-surface text-ink hover:bg-hover'
                              }`}
                            >
                              <div className="font-mono text-xs font-semibold">{label}</div>
                              <div
                                className={`text-[10px] ${
                                  listVis === tier ? 'text-white/80' : 'text-muted'
                                }`}
                              >
                                {sub}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>

                      {listVis === 'shared' && (
                        <div className="space-y-1.5">
                          <div className="text-xs font-semibold text-ink">
                            Select Users in This Group
                          </div>
                          {otherUsers.length === 0 ? (
                            <div className="rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-muted">
                              No other local user accounts registered yet. Register additional
                              accounts from Sign In to share with specific people.
                            </div>
                          ) : (
                            <div className="divide-y divide-edge rounded-lg border border-edge bg-surface">
                              {otherUsers.map((m) => {
                                const active = Boolean(listGrants[m.id]);
                                return (
                                  <div
                                    key={m.id}
                                    className="flex items-center justify-between px-3 py-2 text-xs"
                                  >
                                    <label className="flex cursor-pointer items-center gap-2">
                                      <input
                                        type="checkbox"
                                        checked={active}
                                        onChange={() =>
                                          setListGrants((prev) => {
                                            const next = { ...prev };
                                            if (next[m.id]) delete next[m.id];
                                            else next[m.id] = 'remix';
                                            return next;
                                          })
                                        }
                                        className="h-4 w-4 accent-accent"
                                      />
                                      <span className="font-medium text-ink">
                                        {m.displayName}{' '}
                                        <span className="text-muted">(@{m.username})</span>
                                      </span>
                                    </label>
                                    {active && (
                                      <select
                                        value={listGrants[m.id]}
                                        onChange={(e) =>
                                          setListGrants((prev) => ({
                                            ...prev,
                                            [m.id]: e.target.value as SharePermission,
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

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-semibold text-ink">
                            Rename List Identifier (Optional)
                          </label>
                          <input
                            type="text"
                            maxLength={120}
                            value={listRenameTo}
                            onChange={(e) => setListRenameTo(e.target.value)}
                            className="mt-1 w-full rounded-md border border-edge bg-surface px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-ink">
                            Collection Assignment
                          </label>
                          <select
                            value={listCollectionTarget}
                            onChange={(e) => setListCollectionTarget(e.target.value)}
                            className="mt-1 w-full rounded-md border border-edge bg-surface px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                          >
                            <option value="keep">Keep existing collections unchanged</option>
                            <option value="none">Remove from all collections</option>
                            {ownedCollections.map((c) => (
                              <option key={c.id} value={String(c.id)}>
                                Move entire list into: {c.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingList(null)}
                          className="rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-ink"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={savingList}
                          onClick={() => void handleSaveListAccess()}
                          className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                        >
                          {savingList
                            ? 'Applying...'
                            : `Apply to Entire List (${list.recipeCount.toLocaleString()})`}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Collections List */}
        <div className="space-y-4 xl:col-span-7">
          {collections.length === 0 ? (
            <div className="rounded-xl border border-edge bg-surface p-10 text-center">
              <FolderLock className="mx-auto h-7 w-7 text-muted/60" />
              <p className="mt-3 text-sm text-muted">
                No collections accessible yet. Sign in or create your first collection.
              </p>
            </div>
          ) : (
            collections.map((col) => (
              <div
                key={col.id}
                className="rounded-xl border border-edge bg-surface p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-muted">
                      {col.visibility === 'public' ? (
                        <span className="inline-flex items-center gap-1 text-success">
                          <Globe className="h-3 w-3" />
                          <span>Public</span>
                        </span>
                      ) : col.visibility === 'shared' ? (
                        <span className="inline-flex items-center gap-1 text-warning">
                          <Users className="h-3 w-3" />
                          <span>Shared ({col.sharedWith.length} people)</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-muted">
                          <Lock className="h-3 w-3" />
                          <span>Private</span>
                        </span>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>Owner @{col.ownerUsername}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{col.recipeCount} recipes</span>
                    </div>
                    <h3 className="mt-1 font-editorial text-lg font-semibold text-ink">
                      {col.name}
                    </h3>
                    {col.description && (
                      <p className="mt-1 text-sm text-muted">{col.description}</p>
                    )}
                  </div>

                  {col.canEdit && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => startEdit(col)}
                        className="rounded-lg border border-edge bg-subtle px-3 py-1.5 text-xs font-medium text-ink hover:bg-hover"
                      >
                        Manage Access
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(col)}
                        className="rounded-lg p-1.5 text-muted hover:bg-danger-soft hover:text-danger"
                        aria-label={`Delete ${col.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>

                {col.canEdit && col.visibility === 'shared' && col.sharedWith.length > 0 && (
                  <div className="border-t border-edge pt-3 text-xs text-muted">
                    Shared with:{' '}
                    {col.sharedWith
                      .map((g) => `${g.displayName} (@${g.username} · ${g.permission})`)
                      .join(', ')}
                  </div>
                )}

                {/* Inline Access Editor for Selected Collection */}
                {editingCol?.id === col.id && (
                  <div className="mt-3 space-y-4 rounded-lg border border-edge bg-subtle p-4">
                    <div className="grid grid-cols-3 gap-2">
                      {(['private', 'shared', 'public'] as const).map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setEditVis(v)}
                          className={`rounded-lg border px-3 py-2 text-xs font-medium capitalize transition-colors ${
                            editVis === v
                              ? 'border-accent bg-accent text-white'
                              : 'border-edge bg-surface text-ink'
                          }`}
                        >
                          {v}
                        </button>
                      ))}
                    </div>

                    {editVis === 'shared' && (
                      <div className="divide-y divide-edge rounded-lg border border-edge bg-surface">
                        {otherUsers.map((m) => {
                          const active = Boolean(editGrants[m.id]);
                          return (
                            <div
                              key={m.id}
                              className="flex items-center justify-between px-3 py-2 text-xs"
                            >
                              <label className="flex cursor-pointer items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={active}
                                  onChange={() =>
                                    setEditGrants((prev) => {
                                      const next = { ...prev };
                                      if (next[m.id]) delete next[m.id];
                                      else next[m.id] = 'remix';
                                      return next;
                                    })
                                  }
                                  className="h-4 w-4 accent-accent"
                                />
                                <span className="font-medium text-ink">
                                  {m.displayName}{' '}
                                  <span className="text-muted">(@{m.username})</span>
                                </span>
                              </label>
                              {active && (
                                <select
                                  value={editGrants[m.id]}
                                  onChange={(e) =>
                                    setEditGrants((prev) => ({
                                      ...prev,
                                      [m.id]: e.target.value as SharePermission,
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

                    <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
                      <input
                        type="checkbox"
                        checked={applyToRecipes}
                        onChange={(e) => setApplyToRecipes(e.target.checked)}
                        className="h-4 w-4 accent-accent"
                      />
                      <span>
                        Also sync this visibility tier ({editVis}) to all my recipes inside this
                        collection
                      </span>
                    </label>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingCol(null)}
                        className="rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-ink"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={handleSaveEdit}
                        className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"
                      >
                        {savingEdit ? 'Saving...' : 'Save Permissions'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Right Column: Create Collection + Member Directory */}
        <div className="space-y-6 xl:col-span-5">
          <form
            onSubmit={handleCreate}
            className="space-y-4 rounded-xl border border-edge bg-surface p-6"
          >
            <h2 className="font-editorial text-xl font-semibold text-ink">
              New Collection
            </h2>
            <div>
              <label className="block text-xs font-semibold text-ink">Collection Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Family Holiday Vault"
                className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3.5 py-2 text-sm text-ink focus:border-accent focus:bg-surface focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink">Description</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What belongs in this collection and who is it for?"
                className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3.5 py-2 text-sm text-ink focus:border-accent focus:bg-surface focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink">Default Visibility</label>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {(['private', 'shared', 'public'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setVisibility(v)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium capitalize transition-colors ${
                      visibility === v
                        ? 'border-accent bg-accent text-white'
                        : 'border-edge bg-surface text-ink'
                    }`}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>

            {visibility === 'shared' && otherUsers.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-ink">Share With</div>
                <div className="divide-y divide-edge rounded-lg border border-edge bg-subtle">
                  {otherUsers.map((m) => (
                    <label
                      key={m.id}
                      className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={selectedUserIds.includes(m.id)}
                        onChange={() =>
                          setSelectedUserIds((prev) =>
                            prev.includes(m.id) ? prev.filter((id) => id !== m.id) : [...prev, m.id]
                          )
                        }
                        className="h-4 w-4 accent-accent"
                      />
                      <span>
                        {m.displayName} <span className="text-muted">(@{m.username})</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={creating}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              <Plus className="h-4 w-4" />
              <span>{creating ? 'Creating...' : 'Create Collection'}</span>
            </button>
          </form>

          {/* Local Member Directory */}
          <div className="rounded-xl border border-edge bg-surface p-6">
            <h2 className="font-editorial text-lg font-semibold text-ink">
              Local Member Directory
            </h2>
            <p className="mt-1 text-xs text-muted">
              Users registered in your local SQLite database. Register additional member accounts
              from Sign In to test per-person sharing firsthand.
            </p>
            {!user ? (
              <button
                type="button"
                onClick={onRequireAuth}
                className="mt-4 rounded-lg border border-edge bg-subtle px-3.5 py-2 text-xs font-medium text-ink hover:bg-hover"
              >
                Sign In to View Member Directory
              </button>
            ) : (
              <ul className="mt-4 divide-y divide-edge border-t border-edge">
                {directoryUsers.map((member) => (
                  <li key={member.id} className="flex items-center justify-between py-2.5 text-xs">
                    <div>
                      <div className="font-medium text-ink">
                        {member.displayName}
                        {member.id === user.id ? ' (You)' : ''}
                      </div>
                      <div className="text-muted">
                        @{member.username} · {member.email}
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-muted capitalize">
                      {member.role}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
