import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Bot, Search, X, QrCode } from 'lucide-react';
import type { Bot as BotType } from '../stores/bot-store';

export interface BotSection {
  id: string;
  label: string;
}

interface BotTabShellProps {
  bots: BotType[];
  selectedBotId: string | null;
  onSelectBot: (id: string) => void;
  onCreateBot: () => void;
  onScanWecom?: () => void;
  onScanFeishu?: () => void;
  scanDisabled?: boolean;
  sections: BotSection[];
  activeSection: string;
  onSelectSection: (id: string) => void;
  footer?: React.ReactNode;
  emptyState: React.ReactNode;
  children: React.ReactNode;
  searchQuery?: string;
  onSearchQueryChange?: (query: string) => void;
  matchCount?: number;
}

export default function BotTabShell({
  bots,
  selectedBotId,
  onSelectBot,
  onCreateBot,
  onScanWecom,
  onScanFeishu,
  scanDisabled,
  sections,
  activeSection,
  onSelectSection,
  footer,
  emptyState,
  children,
  searchQuery = '',
  onSearchQueryChange,
  matchCount,
}: BotTabShellProps) {
  const { t } = useTranslation('settings');
  const [inputValue, setInputValue] = useState(searchQuery);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setInputValue(searchQuery);
  }, [searchQuery]);

  // The right pane shows the empty state only when there are no bots at all.
  // When a filter hides every bot, the current selection stays visible on the right.
  const isCompletelyEmpty = bots.length === 0 && searchQuery.trim() === '';
  const hasInputValue = inputValue.trim() !== '';
  const hasCommittedQuery = searchQuery.trim() !== '';

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      onSearchQueryChange?.(inputValue);
    }
    if (e.key === 'Escape') {
      setInputValue('');
      onSearchQueryChange?.('');
      searchInputRef.current?.focus();
    }
  };

  const handleClear = () => {
    setInputValue('');
    onSearchQueryChange?.('');
    searchInputRef.current?.focus();
  };

  return (
    <div className="settings-columns flex h-full">
      {/* Left column: bot list */}
      <div className="settings-column-list border-border/50 shrink-0 overflow-y-auto">
        <div className="p-3">
          <p className="text-[10px] font-medium text-text-tertiary uppercase tracking-wider mb-2 px-2">
            {t('bots.title')}
          </p>

          {/* Search input */}
          <div className="relative mb-2">
            <div className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">
              <Search className="w-3.5 h-3.5 text-text-tertiary" />
            </div>
            <input
              ref={searchInputRef}
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={t('bots.searchPlaceholder')}
              aria-label={t('bots.searchPlaceholder')}
              className="w-full pl-8 pr-7 py-2 text-xs bg-bg border border-border rounded-lg focus:outline-none focus:border-accent text-text-primary placeholder:text-text-tertiary"
            />
            {hasInputValue && (
              <button
                type="button"
                onClick={handleClear}
                aria-label={t('bots.clearSearch')}
                title={t('bots.clearSearch')}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 rounded text-text-tertiary hover:text-text-primary transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Match count */}
          {hasCommittedQuery && matchCount !== undefined && (
            <div className="px-2 mb-1.5 text-[10px] text-text-tertiary">
              {t('bots.matchingBotCount', { count: matchCount })}
            </div>
          )}

          <div className="space-y-0.5">
            {bots.map((bot) => (
              <button
                key={bot.id}
                onClick={() => onSelectBot(bot.id)}
                className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                  selectedBotId === bot.id
                    ? 'bg-accent/10 text-accent'
                    : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
                }`}
              >
                <span className="block truncate">{bot.name}</span>
              </button>
            ))}
            {bots.length === 0 && hasCommittedQuery && (
              <div className="px-2 py-4 text-xs text-text-tertiary text-center">
                {t('bots.noMatchingBots')}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onCreateBot}
            className="mt-2 w-full flex items-center justify-center gap-1 px-3 py-2 rounded-lg text-[11px] font-medium text-text-secondary hover:text-text-primary border border-dashed border-border hover:border-border/80 hover:bg-surface-hover transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('bots.create')}
          </button>
          {onScanWecom && (
            <button type="button" onClick={onScanWecom} disabled={scanDisabled}
              title={scanDisabled ? t('bots.scan.saveFirst') : undefined}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent/10 px-2 py-2 text-[11px] font-medium text-accent hover:bg-accent/15 disabled:opacity-50">
              <QrCode className="size-3.5 shrink-0" />
              {t('bots.scan.create')}
            </button>
          )}
          {onScanFeishu && (
            <button type="button" onClick={onScanFeishu} disabled={scanDisabled}
              title={scanDisabled ? t('bots.scan.saveFirst') : undefined}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent/10 px-2 py-2 text-[11px] font-medium text-accent hover:bg-accent/15 disabled:opacity-50">
              <QrCode className="size-3.5 shrink-0" />
              {t('bots.fs.create')}
            </button>
          )}
        </div>
      </div>

      {/* Right column: settings content */}
      <div className="min-h-0 min-w-0 flex-1 flex flex-col overflow-hidden">
        {isCompletelyEmpty ? (
          <div className="flex-1 overflow-y-auto p-6">{emptyState}</div>
        ) : (
          <>
            {/* Section tabs */}
            <div className="flex flex-wrap border-b border-border/50 shrink-0 px-3">
              {sections.map((section) => (
                <button
                  key={section.id}
                  onClick={() => onSelectSection(section.id)}
                  className={`whitespace-nowrap py-2 px-3 text-[11px] font-medium transition-all ${
                    activeSection === section.id
                      ? 'text-text-primary border-b-2 border-accent'
                      : 'text-text-secondary hover:text-text-primary'
                  }`}
                >
                  {section.label}
                </button>
              ))}
            </div>

            {/* Section content */}
            <div className="flex-1 overflow-y-auto p-6">{children}</div>

            {/* Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-4 border-t border-border/50 shrink-0">
              {footer}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function BotEmptyState({ onCreateBot }: { onCreateBot: () => void }) {
  const { t } = useTranslation('settings');

  return (
    <div className="flex items-center justify-center h-full">
      <div className="text-center py-12 border border-dashed border-border rounded-lg px-8 max-w-md">
        <Bot className="w-10 h-10 text-text-tertiary mx-auto mb-3" />
        <p className="text-sm text-text-secondary mb-1">{t('bots.emptyTitle')}</p>
        <p className="text-xs text-text-tertiary mb-4">{t('bots.emptyDescription')}</p>
        <button
          type="button"
          onClick={onCreateBot}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium bg-accent hover:bg-accent-hover text-accent-foreground rounded-lg transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          {t('bots.create')}
        </button>
      </div>
    </div>
  );
}
