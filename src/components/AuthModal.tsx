import React, { useEffect, useState } from 'react';
import { KeyRound, Lock, ShieldCheck, UserPlus, X } from 'lucide-react';
import { api, ApiHttpError, setAuthToken, type AuthBootstrapInfo } from '../api.ts';
import type { UserSummary } from '../types.ts';

interface AuthModalProps {
  open: boolean;
  bootstrap: AuthBootstrapInfo;
  onClose: () => void;
  onAuthenticated: (user: UserSummary) => void;
}

export function AuthModal({ open, bootstrap, onClose, onAuthenticated }: AuthModalProps) {
  const defaultMode = bootstrap.needsClaim ? 'claim' : 'login';
  const [mode, setMode] = useState<'claim' | 'login' | 'register'>(defaultMode);
  const [identifier, setIdentifier] = useState(bootstrap.ownerUsername || 'xoxide101');
  const [ownerUsernameInput, setOwnerUsernameInput] = useState(bootstrap.ownerUsername || 'xoxide101');
  const [ownerEmailInput, setOwnerEmailInput] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setMode(bootstrap.needsClaim ? 'claim' : 'login');
      if (bootstrap.ownerUsername) {
        setIdentifier((prev) => prev || bootstrap.ownerUsername);
        setOwnerUsernameInput((prev) => prev || bootstrap.ownerUsername);
      }
      setError(null);
    }
  }, [open, bootstrap.needsClaim, bootstrap.ownerUsername]);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'claim') {
        const res = await api.claimOwner(
          password,
          displayName,
          ownerUsernameInput.trim() || undefined,
          ownerEmailInput.trim() || undefined
        );
        setAuthToken(res.token);
        onAuthenticated(res.user);
        onClose();
      } else if (mode === 'login') {
        const res = await api.login(identifier, password);
        setAuthToken(res.token);
        onAuthenticated(res.user);
        onClose();
      } else {
        const res = await api.register({ username, displayName, email, password });
        setAuthToken(res.token);
        onAuthenticated(res.user);
        onClose();
      }
    } catch (err) {
      if (
        mode === 'login' &&
        bootstrap.needsClaim &&
        err instanceof ApiHttpError &&
        (err.status === 409 || err.status === 403)
      ) {
        setMode('claim');
        setError(
          `Owner @${bootstrap.ownerUsername} has not set a password yet on this database — enter your password below to claim it.`
        );
      } else {
        setError(err instanceof Error ? err.message : 'Authentication failed.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-edge bg-surface p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="auth-modal-title" className="text-xl font-semibold text-ink">
              {mode === 'claim'
                ? 'Claim Local Archive Owner'
                : mode === 'login'
                ? 'Sign In to FoodCraft'
                : 'Create Member Account'}
            </h2>
            <p className="mt-1 text-sm text-muted">
              Self-hosted accounts written directly to your configured FoodCraft database.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-muted hover:bg-hover hover:text-ink transition-colors"
            aria-label="Close sign in dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="mt-5 flex items-center gap-1 rounded-lg bg-subtle p-1">
          {bootstrap.needsClaim && (
            <button
              type="button"
              onClick={() => {
                setMode('claim');
                setError(null);
              }}
              className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                mode === 'claim'
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              Claim Owner
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 text-xs font-medium transition-colors ${
              mode === 'login'
                ? 'bg-surface text-ink shadow-xs'
                : 'text-muted hover:text-ink'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 text-xs font-medium transition-colors ${
              mode === 'register'
                ? 'bg-surface text-ink shadow-xs'
                : 'text-muted hover:text-ink'
            }`}
          >
            New Member
          </button>
        </div>

        {mode === 'claim' && (
          <div className="mt-4 rounded-lg border border-edge bg-subtle p-3.5 text-xs text-muted">
            <p className="font-medium text-ink">
              First-run setup for <span className="font-mono">{bootstrap.ownerUsername}</span>
            </p>
            <p className="mt-1 leading-relaxed">
              Set a password to claim your local archive owner account and unlock private recipes,
              per-person sharing controls, and bulk SQLite imports. Once claimed, this setup locks
              automatically.
            </p>
          </div>
        )}

        {mode === 'login' && bootstrap.needsClaim && (
          <div className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-warning/40 bg-subtle px-3.5 py-2.5 text-xs text-muted">
            <span>
              <span className="font-mono font-medium text-ink">@{bootstrap.ownerUsername}</span> has
              not set a password yet on this database.
            </span>
            <button
              type="button"
              onClick={() => {
                setMode('claim');
                setError(null);
              }}
              className="shrink-0 rounded-md bg-accent px-2.5 py-1 text-[11px] font-medium text-white hover:bg-accent-hover"
            >
              Claim Owner
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {mode === 'claim' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-ink">Owner User ID</label>
                  <input
                    type="text"
                    required
                    value={ownerUsernameInput}
                    onChange={(e) => setOwnerUsernameInput(e.target.value)}
                    placeholder="xoxide101"
                    className="mt-1.5 w-full rounded-lg border border-edge bg-surface px-3 py-2.5 font-mono text-sm text-ink focus:border-accent focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink">Display Name</label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Kitchen Owner"
                    className="mt-1.5 w-full rounded-lg border border-edge bg-surface px-3 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">Owner Email (optional)</label>
                <input
                  type="email"
                  value={ownerEmailInput}
                  onChange={(e) => setOwnerEmailInput(e.target.value)}
                  placeholder="you@domain.com"
                  className="mt-1.5 w-full rounded-lg border border-edge bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
                />
              </div>
            </>
          )}

          {mode === 'login' && (
            <div>
              <label className="block text-xs font-medium text-ink">Username or Email</label>
              <input
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="xoxide101"
                className="mt-1.5 w-full rounded-lg border border-edge bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
              />
            </div>
          )}

          {mode === 'register' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-ink">Username</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="chef_alex"
                    className="mt-1.5 w-full rounded-lg border border-edge bg-surface px-3 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink">Display Name</label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="mt-1.5 w-full rounded-lg border border-edge bg-surface px-3 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alex@example.com"
                  className="mt-1.5 w-full rounded-lg border border-edge bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
                />
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-medium text-ink">
              {mode === 'claim' ? 'Choose Owner Password' : 'Password'}
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="mt-1.5 w-full rounded-lg border border-edge bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60 transition-colors"
          >
            {mode === 'claim' ? (
              <ShieldCheck className="h-4 w-4" />
            ) : mode === 'login' ? (
              <KeyRound className="h-4 w-4" />
            ) : (
              <UserPlus className="h-4 w-4" />
            )}
            <span>
              {loading
                ? 'Verifying...'
                : mode === 'claim'
                ? 'Set Password & Unlock Archive'
                : mode === 'login'
                ? 'Sign In'
                : 'Create Member Account'}
            </span>
          </button>
        </form>

        <div className="mt-4 flex items-center gap-2 border-t border-edge pt-3.5 text-xs text-muted">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          <span>Salted server-side password hashing · In-memory session token · 100% self-hosted</span>
        </div>
      </div>
    </div>
  );
}
