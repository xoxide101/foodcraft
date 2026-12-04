import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

declare global {
  interface Window {
    __FOODCRAFT_MOUNTED__?: boolean;
  }
}

window.__FOODCRAFT_MOUNTED__ = true;
const fallbackStyle = document.getElementById('foodcraft-fallback-css');
if (fallbackStyle) fallbackStyle.remove();

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error || 'Unexpected UI error'),
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto my-12 max-w-xl rounded-xl border border-edge bg-surface p-6 text-ink shadow-sm">
          <h1 className="text-lg font-semibold">FoodCraft encountered a display error</h1>
          <p className="mt-2 font-mono text-xs text-muted">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white"
          >
            Reload FoodCraft
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
