import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import BotTabShell from './BotTabShell';
import type { Bot } from '../stores/bot-store';

function renderWithI18n(ui: React.ReactElement) {
  return render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
}

function makeBot(overrides?: Partial<Bot>): Bot {
  return {
    id: 'bot-1',
    name: 'TeamBot',
    activeWorkspaceId: null,
    channelSettings: {},
    rolePolicy: { normalToolPolicy: {}, skillAllowlist: [], bashWhitelist: [] },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

const sections = [
  { id: 'general', label: 'General' },
  { id: 'channels', label: 'Channels' },
];

describe('BotTabShell', () => {
  beforeEach(() => {
    cleanup();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders sidebar, section tabs, content, and footer', () => {
    renderWithI18n(
      <BotTabShell
        bots={[makeBot()]}
        selectedBotId="bot-1"
        onSelectBot={vi.fn()}
        onScan={vi.fn()}
        sections={sections}
        activeSection="general"
        onSelectSection={vi.fn()}
        footer={<span data-testid="footer">Footer</span>}
      >
        <div data-testid="content">Content</div>
      </BotTabShell>,
    );

    expect(screen.getByText('TeamBot')).toBeInTheDocument();
    expect(screen.getByText('General')).toBeInTheDocument();
    expect(screen.getByText('Channels')).toBeInTheDocument();
    expect(screen.getByTestId('content')).toBeInTheDocument();
    expect(screen.getByTestId('footer')).toBeInTheDocument();
  });

  it('highlights the selected bot and active section', () => {
    renderWithI18n(
      <BotTabShell
        bots={[makeBot(), makeBot({ id: 'bot-2', name: 'DevOps Bot' })]}
        selectedBotId="bot-2"
        onSelectBot={vi.fn()}
        onScan={vi.fn()}
        sections={sections}
        activeSection="channels"
        onSelectSection={vi.fn()}
      >
        <div>Content</div>
      </BotTabShell>,
    );

    expect(screen.getByRole('button', { name: 'DevOps Bot', current: true })).toBeVisible();
    expect(screen.getByRole('button', { name: 'TeamBot' })).not.toHaveAttribute('aria-current');

    const activeTab = screen.getByText('Channels');
    expect(activeTab.className).toContain('border-b-2');
  });

  it('distinguishes bots with the same name by platform and workspace', () => {
    renderWithI18n(
      <BotTabShell
        bots={[
          makeBot({ activeWorkspaceId: 'docs', channelSettings: { wecom: { enabled: true } } }),
          makeBot({ id: 'bot-2', activeWorkspaceId: 'app', channelSettings: { feishu: { enabled: true } } }),
        ]}
        workspaceNames={new Map([['docs', 'Documentation'], ['app', 'Product']])}
        selectedBotId="bot-2"
        onSelectBot={vi.fn()}
        onScan={vi.fn()}
        sections={sections}
        activeSection="general"
        onSelectSection={vi.fn()}
      >
        <div>Content</div>
      </BotTabShell>,
    );

    const list = within(screen.getByRole('group', { name: 'Your bots' }));
    const rows = list.getAllByRole('button', { name: 'TeamBot' });
    expect(rows[0]).toHaveAccessibleDescription('WeCom · Documentation');
    expect(rows[1]).toHaveAccessibleDescription('Feishu · Product');
    expect(rows[1]).toHaveAttribute('title', 'TeamBot\nFeishu · Product');
    expect(list.queryByRole('button', { name: /Scan to create/ })).not.toBeInTheDocument();
  });

  it('calls onSelectBot when a bot is clicked', () => {
    const onSelectBot = vi.fn();
    renderWithI18n(
      <BotTabShell
        bots={[makeBot(), makeBot({ id: 'bot-2', name: 'DevOps Bot' })]}
        selectedBotId="bot-1"
        onSelectBot={onSelectBot}
        onScan={vi.fn()}
        sections={sections}
        activeSection="general"
        onSelectSection={vi.fn()}
      >
        <div>Content</div>
      </BotTabShell>,
    );

    fireEvent.click(screen.getByText('DevOps Bot'));
    expect(onSelectBot).toHaveBeenCalledWith('bot-2');
  });

  it('starts creation only for the selected QR channel', () => {
    const onScan = vi.fn();
    renderWithI18n(
      <BotTabShell
        bots={[makeBot()]}
        selectedBotId="bot-1"
        onSelectBot={vi.fn()}
        onScan={onScan}
        sections={sections}
        activeSection="general"
        onSelectSection={vi.fn()}
      >
        <div>Content</div>
      </BotTabShell>,
    );

    expect(screen.queryByRole('button', { name: 'Create Bot' })).not.toBeInTheDocument();
    const creation = within(screen.getByRole('group', { name: 'Scan to create' }));
    expect(creation.getAllByRole('button')).toHaveLength(2);
    fireEvent.click(creation.getByRole('button', { name: 'Scan to create a WeCom bot' }));
    fireEvent.click(creation.getByRole('button', { name: 'Scan to create a Feishu bot' }));
    expect(onScan.mock.calls).toEqual([['wecom'], ['feishu']]);
  });

  it('shows empty state when no bots are provided', () => {
    renderWithI18n(
      <BotTabShell
        bots={[]}
        selectedBotId={null}
        onSelectBot={vi.fn()}
        onScan={vi.fn()}
        sections={sections}
        activeSection="general"
        onSelectSection={vi.fn()}
      >
        <div>Content</div>
      </BotTabShell>,
    );

    expect(screen.getByText('No bots yet')).toBeInTheDocument();
    expect(screen.queryByText('General')).not.toBeInTheDocument();
  });

  describe('search filter', () => {
    it('renders the search input with placeholder', () => {
      renderWithI18n(
        <BotTabShell
          bots={[makeBot()]}
          selectedBotId="bot-1"
          onSelectBot={vi.fn()}
          onScan={vi.fn()}
          sections={sections}
          activeSection="general"
          onSelectSection={vi.fn()}
          searchQuery=""
          onSearchQueryChange={vi.fn()}
        >
          <div>Content</div>
        </BotTabShell>,
      );

      expect(screen.getByPlaceholderText('Search bots...')).toBeInTheDocument();
    });

    it('calls onSearchQueryChange with the query when Enter is pressed', async () => {
      const user = userEvent.setup();
      const onSearchQueryChange = vi.fn();
      renderWithI18n(
        <BotTabShell
          bots={[makeBot()]}
          selectedBotId="bot-1"
          onSelectBot={vi.fn()}
          onScan={vi.fn()}
          sections={sections}
          activeSection="general"
          onSelectSection={vi.fn()}
          searchQuery=""
          onSearchQueryChange={onSearchQueryChange}
        >
          <div>Content</div>
        </BotTabShell>,
      );

      const input = screen.getByPlaceholderText('Search bots...');
      await user.type(input, 'dev');
      await user.keyboard('{Enter}');

      expect(onSearchQueryChange).toHaveBeenCalledTimes(1);
      expect(onSearchQueryChange).toHaveBeenCalledWith('dev');
    });

    it('clears the query when Escape is pressed', async () => {
      const user = userEvent.setup();
      const onSearchQueryChange = vi.fn();
      renderWithI18n(
        <BotTabShell
          bots={[makeBot()]}
          selectedBotId="bot-1"
          onSelectBot={vi.fn()}
          onScan={vi.fn()}
          sections={sections}
          activeSection="general"
          onSelectSection={vi.fn()}
          searchQuery="dev"
          onSearchQueryChange={onSearchQueryChange}
        >
          <div>Content</div>
        </BotTabShell>,
      );

      const input = screen.getByPlaceholderText('Search bots...') as HTMLInputElement;
      expect(input.value).toBe('dev');

      input.focus();
      await user.keyboard('{Escape}');

      expect(input.value).toBe('');
      expect(onSearchQueryChange).toHaveBeenCalledWith('');
    });

    it('shows the clear button when a query is present and clears on click', async () => {
      const user = userEvent.setup();
      const onSearchQueryChange = vi.fn();
      renderWithI18n(
        <BotTabShell
          bots={[makeBot()]}
          selectedBotId="bot-1"
          onSelectBot={vi.fn()}
          onScan={vi.fn()}
          sections={sections}
          activeSection="general"
          onSelectSection={vi.fn()}
          searchQuery="dev"
          onSearchQueryChange={onSearchQueryChange}
        >
          <div>Content</div>
        </BotTabShell>,
      );

      const clearButton = screen.getByRole('button', { name: 'Clear search' });
      expect(clearButton).toBeInTheDocument();

      await user.click(clearButton);

      expect(onSearchQueryChange).toHaveBeenCalledWith('');
      expect((screen.getByPlaceholderText('Search bots...') as HTMLInputElement).value).toBe('');
    });

    it('does not show the clear button when the query is empty', () => {
      renderWithI18n(
        <BotTabShell
          bots={[makeBot()]}
          selectedBotId="bot-1"
          onSelectBot={vi.fn()}
          onScan={vi.fn()}
          sections={sections}
          activeSection="general"
          onSelectSection={vi.fn()}
          searchQuery=""
          onSearchQueryChange={vi.fn()}
        >
          <div>Content</div>
        </BotTabShell>,
      );

      expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
    });

    it('renders the match count when a filter is active', () => {
      renderWithI18n(
        <BotTabShell
          bots={[makeBot()]}
          selectedBotId="bot-1"
          onSelectBot={vi.fn()}
          onScan={vi.fn()}
          sections={sections}
          activeSection="general"
          onSelectSection={vi.fn()}
          searchQuery="dev"
          matchCount={1}
        >
          <div>Content</div>
        </BotTabShell>,
      );

      expect(screen.getByText('1 bot')).toBeInTheDocument();
    });

    it('renders no matching bots empty state when filtered list is empty', () => {
      renderWithI18n(
        <BotTabShell
          bots={[]}
          selectedBotId={null}
          onSelectBot={vi.fn()}
          onScan={vi.fn()}
          sections={sections}
          activeSection="general"
          onSelectSection={vi.fn()}
          searchQuery="xyz"
          matchCount={0}
        >
          <div>Content</div>
        </BotTabShell>,
      );

      expect(screen.getByText('No bots found')).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: /Scan to create/ })).toHaveLength(2);
    });

    it('keeps the right pane visible when the filter hides every bot', () => {
      renderWithI18n(
        <BotTabShell
          bots={[]}
          selectedBotId="bot-1"
          onSelectBot={vi.fn()}
          onScan={vi.fn()}
          sections={sections}
          activeSection="general"
          onSelectSection={vi.fn()}
          searchQuery="xyz"
          matchCount={0}
        >
          <div data-testid="content">Content</div>
        </BotTabShell>,
      );

      expect(screen.queryByText('No bots yet')).not.toBeInTheDocument();
      expect(screen.getByTestId('content')).toBeInTheDocument();
    });
  });
});
