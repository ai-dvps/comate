import { useState, useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, Plus, Search, X, QrCode } from 'lucide-react';
import type { Bot as BotType } from '../stores/bot-store';

export interface BotSection {
  id: string;
  label: string;
}

interface BotTabShellProps {
  bots: BotType[];
  workspaceNames?: ReadonlyMap<string, string>;
  selectedBotId: string | null;
  onSelectBot: (id: string) => void;
  onScan: (channel: 'wecom' | 'feishu') => void;
  scanDisabled?: boolean;
  sections: BotSection[];
  activeSection: string;
  onSelectSection: (id: string) => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
  searchQuery?: string;
  onSearchQueryChange?: (query: string) => void;
  matchCount?: number;
}

export default function BotTabShell({
  bots,
  workspaceNames,
  selectedBotId,
  onSelectBot,
  onScan,
  scanDisabled,
  sections,
  activeSection,
  onSelectSection,
  footer,
  children,
  searchQuery = '',
  onSearchQueryChange,
  matchCount,
}: BotTabShellProps) {
  const { t } = useTranslation('settings');
  const [inputValue, setInputValue] = useState(searchQuery);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const sidebarId = useId();

  useEffect(() => {
    setInputValue(searchQuery);
  }, [searchQuery]);

  // The list can shrink into a short strip above the settings on narrow screens.
  useEffect(() => {
    const row = selectedRow.current;
    const list = row?.parentElement;
    if (!row || !list) return;
    const observer = new ResizeObserver(() => {
      if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
      const bottom = row.offsetTop + row.offsetHeight;
      if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [selectedBotId, searchQuery]);

  // The right pane shows the empty state only when there are no bots at all.
  // When a filter hides every bot, the current selection stays visible on the right.
  const isCompletelyEmpty = bots.length === 0 && !selectedBotId;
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
      <div className="settings-column-list bot-sidebar flex min-h-0 shrink-0 flex-col border-border/50">
        <div role="group" aria-labelledby={sidebarId} className="flex min-h-0 flex-1 flex-col px-3 pt-3">
          <h3 id={sidebarId} className="mb-2 text-[11px] font-semibold text-text-secondary">
            {t('bots.existing')}
          </h3>

          {/* Search input */}
          <div className="relative mb-2 shrink-0">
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

          <div className="relative min-h-0 space-y-1 overflow-y-auto pb-2">
            {bots.map((bot) => {
              const channels = [
                bot.channelSettings.wecom?.enabled && t('bots.channelWecom'),
                bot.channelSettings.feishu?.enabled && t('bots.channelFeishu'),
              ].filter(Boolean).join(' / ');
              const workspace = bot.activeWorkspaceId && workspaceNames?.get(bot.activeWorkspaceId);
              const detail = [channels, workspace || t('bots.noActiveWorkspace')].filter(Boolean).join(' · ');
              const selected = bot.id === selectedBotId;
              return (
                <button
                  key={bot.id}
                  ref={selected ? selectedRow : undefined}
                  type="button"
                  aria-current={selected ? 'true' : undefined}
                  aria-label={bot.name}
                  aria-describedby={`${sidebarId}-${bot.id}`}
                  title={`${bot.name}\n${detail}`}
                  onClick={() => onSelectBot(bot.id)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs transition-colors ${
                    selected ? 'bg-accent/10 text-accent' : 'text-text-primary hover:bg-surface-hover'
                  }`}
                >
                  <Bot aria-hidden="true" className={`size-4 shrink-0 ${selected ? '' : 'text-text-tertiary'}`} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{bot.name}</span>
                    <span id={`${sidebarId}-${bot.id}`} className="mt-0.5 block truncate text-[11px] text-text-secondary">{detail}</span>
                  </span>
                </button>
              );
            })}
            {bots.length === 0 && hasCommittedQuery && (
              <div className="px-2 py-4 text-xs text-text-tertiary text-center">
                {t('bots.noMatchingBots')}
              </div>
            )}
          </div>
        </div>
        <div role="group" aria-labelledby={`${sidebarId}-create`} className="bot-create shrink-0 border-t border-border p-3">
          <h3 id={`${sidebarId}-create`} className="flex items-center gap-1.5 text-[11px] font-semibold text-text-secondary">
            <QrCode aria-hidden="true" className="size-3.5" />
            {t('bots.createByQr')}
          </h3>
          <div className="grid grid-cols-2 gap-1.5">
            {(['wecom', 'feishu'] as const).map((channel) => {
              const label = t(channel === 'wecom' ? 'bots.scan.create' : 'bots.fs.create');
              return (
                <button
                  key={channel}
                  type="button"
                  aria-label={label}
                  title={scanDisabled ? t('bots.scan.saveFirst') : label}
                  onClick={() => onScan(channel)}
                  disabled={scanDisabled}
                  className="flex items-center justify-center gap-1 rounded-lg border border-border bg-bg py-2 text-[11px] font-medium text-text-primary transition-colors enabled:hover:bg-surface-hover disabled:opacity-50"
                >
                  <Plus aria-hidden="true" className="size-3.5 shrink-0" />
                  {t(channel === 'wecom' ? 'bots.channelWecom' : 'bots.channelFeishu')}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Right column: settings content */}
      <div className="min-h-0 min-w-0 flex-1 flex flex-col overflow-hidden">
        {isCompletelyEmpty ? (
          <div className="flex-1 overflow-y-auto p-6"><BotEmptyState /></div>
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

function BotEmptyState() {
  const { t } = useTranslation('settings');

  return (
    <div className="flex items-center justify-center h-full">
      <div className="text-center py-12 border border-dashed border-border rounded-lg px-8 max-w-md">
        <Bot className="w-10 h-10 text-text-tertiary mx-auto mb-3" />
        <p className="text-sm text-text-secondary mb-1">{t('bots.emptyTitle')}</p>
        <p className="text-xs text-text-tertiary leading-relaxed">{t('bots.emptyDescription')}</p>
      </div>
    </div>
  );
}
