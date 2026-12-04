import React, { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export const INDEX_KEYS: string[] = [
  'ALL',
  '0-9',
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
  'K',
  'L',
  'M',
  'N',
  'O',
  'P',
  'Q',
  'R',
  'S',
  'T',
  'U',
  'V',
  'W',
  'X',
  'Y',
  'Z',
];

interface AlphabetIndexRailProps {
  activeLetter: string; // '' for ALL, '0-9', or 'A'..'Z'
  letterCounts: Record<string, number>;
  totalAccessible: number;
  onSelect: (letter: string) => void;
}

export function AlphabetIndexRail({
  activeLetter,
  letterCounts,
  totalAccessible,
  onSelect,
}: AlphabetIndexRailProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  function getCount(key: string): number {
    if (key === 'ALL') return totalAccessible;
    return letterCounts[key] || 0;
  }

  function handleSelect(key: string) {
    if (key === 'ALL') {
      onSelect('');
      return;
    }
    onSelect(activeLetter === key ? '' : key);
  }

  const hoveredKey = hoverIdx !== null ? INDEX_KEYS[hoverIdx] : null;
  const hoveredCount = hoveredKey ? getCount(hoveredKey) : 0;

  return (
    <>
      {/* Desktop Sticky Animated Vertical Rail */}
      <aside
        aria-label="Alphabetical and numeric recipe index"
        className="relative hidden md:block shrink-0 self-start sticky top-2 z-20"
      >
        {collapsed ? (
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            title="Expand 0–9 · A–Z quick index"
            aria-label="Expand 0–9 A–Z quick index"
            className="flex flex-col items-center gap-1 rounded-lg border border-edge bg-surface px-1.5 py-2.5 text-[10px] font-mono font-medium text-muted hover:border-accent hover:text-accent-text transition-colors"
          >
            <ChevronRight className="h-3.5 w-3.5" />
            <span>0–9</span>
            <span>A–Z</span>
          </button>
        ) : (
          <div
            onMouseLeave={() => setHoverIdx(null)}
            className="relative flex w-[38px] flex-col items-center rounded-lg border border-edge bg-surface py-1.5 select-none"
          >
            {/* Collapse rail button */}
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              title="Collapse A–Z rail"
              aria-label="Collapse A–Z rail"
              className="mb-1 flex h-5 w-6 items-center justify-center rounded text-faint hover:bg-hover hover:text-ink transition-colors"
            >
              <ChevronLeft className="h-3 w-3" />
            </button>

            <div className="flex w-full flex-col items-center gap-[1px]">
              {INDEX_KEYS.map((key, idx) => {
                const isAll = key === 'ALL';
                const isActive = isAll ? activeLetter === '' : activeLetter === key;
                const count = getCount(key);
                const hasItems = isAll || count > 0;

                // Magnetic wave scale & horizontal nudge (GPU transform only)
                const dist = hoverIdx === null ? 99 : Math.abs(idx - hoverIdx);
                let transformClass = 'translate-x-0 scale-100';
                if (dist === 0) {
                  transformClass = 'translate-x-1 scale-[1.28] z-10';
                } else if (dist === 1) {
                  transformClass = 'translate-x-0.5 scale-[1.12]';
                } else if (dist === 2) {
                  transformClass = 'translate-x-[1px] scale-[1.04]';
                }

                return (
                  <button
                    key={key}
                    type="button"
                    onMouseEnter={() => setHoverIdx(idx)}
                    onFocus={() => setHoverIdx(idx)}
                    onBlur={() => setHoverIdx(null)}
                    onClick={() => handleSelect(key)}
                    aria-pressed={isActive}
                    title={
                      isAll
                        ? `All recipes (${count})`
                        : `${key} — ${count} ${count === 1 ? 'recipe' : 'recipes'}`
                    }
                    className={`relative flex h-[20px] w-[30px] items-center justify-center rounded font-mono text-[10px] leading-none transition-transform duration-150 ease-out motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${transformClass} ${
                      isActive
                        ? 'bg-accent font-semibold text-white shadow-xs'
                        : hasItems
                          ? 'font-medium text-ink hover:bg-hover hover:text-accent-text'
                          : 'text-faint/55 hover:text-muted'
                    }`}
                  >
                    {isAll ? 'All' : key === '0-9' ? '0–9' : key}
                  </button>
                );
              })}
            </div>

            {/* Animated Floating Loupe Callout on Hover */}
            <div
              aria-hidden="true"
              style={{
                transform:
                  hoverIdx !== null
                    ? `translate3d(46px, ${Math.max(4, Math.min(hoverIdx * 21 + 14, 540))}px, 0) scale(1)`
                    : 'translate3d(38px, 14px, 0) scale(0.92)',
              }}
              className={`pointer-events-none absolute left-0 top-0 z-30 flex items-center gap-2 rounded-lg border border-edge-strong bg-ink px-2.5 py-1.5 text-surface shadow-xl transition-all duration-150 ease-out motion-reduce:transition-none ${
                hoverIdx !== null ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <span className="font-editorial text-lg font-semibold leading-none">
                {hoveredKey === 'ALL' ? 'All' : hoveredKey === '0-9' ? '0–9' : hoveredKey}
              </span>
              <span className="whitespace-nowrap font-mono text-[11px] opacity-80 tabular-nums">
                {hoveredCount} {hoveredCount === 1 ? 'item' : 'items'}
              </span>
            </div>
          </div>
        )}
      </aside>

      {/* Mobile Compact Horizontal 0–9 · A–Z Scroller */}
      <div
        aria-label="Alphabetical and numeric recipe index"
        className="flex items-center gap-1 overflow-x-auto pb-1 md:hidden"
      >
        {INDEX_KEYS.map((key) => {
          const isAll = key === 'ALL';
          const isActive = isAll ? activeLetter === '' : activeLetter === key;
          const count = getCount(key);
          const hasItems = isAll || count > 0;
          return (
            <button
              key={key}
              type="button"
              onClick={() => handleSelect(key)}
              aria-pressed={isActive}
              className={`shrink-0 rounded px-2 py-1 font-mono text-[11px] transition-colors ${
                isActive
                  ? 'bg-accent font-semibold text-white'
                  : hasItems
                    ? 'border border-edge bg-surface font-medium text-ink'
                    : 'text-faint/60'
              }`}
            >
              {isAll ? 'All' : key === '0-9' ? '0–9' : key}
            </button>
          );
        })}
      </div>
    </>
  );
}
