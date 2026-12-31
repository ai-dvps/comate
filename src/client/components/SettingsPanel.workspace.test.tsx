import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { clampFontSize } from '../lib/font-size';
import SettingsPanel from './SettingsPanel';
import type { Workspace } from '../stores/workspace-store';

function renderWithI18n(ui: React.ReactElement) {
  return render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
}

const workspace1: Workspace = {
  id: 'ws-1',
  name: 'Workspace One',
  description: '',
  folderPath: '/tmp/ws1',
  skills: [],
  mcpServers: [],
  hooks: [],
  createdAt: '',
  updatedAt: '',
  settings: {},
};

const workspace2: Workspace = {
  id: 'ws-2',
  name: 'Workspace Two',
  description: '',
  folderPath: '/tmp/ws2',
  skills: [],
  mcpServers: [],
  hooks: [],
  createdAt: '',
  updatedAt: '',
  settings: {},
};

const mockUpdateWorkspace = vi.fn().mockResolvedValue(undefined);

const workspaceState = {
  workspaces: [workspace1, workspace2],
  activeWorkspaceId: workspace1.id,
  updateWorkspace: mockUpdateWorkspace,
  deleteWorkspace: vi.fn(),
  fetchWorkspaces: vi.fn(),
  error: null,
  isLoading: false,
};

const updaterState = {
  status: 'idle' as const,
  update: null,
  downloadProgress: 0,
  error: null,
};

const appSettingsListeners = new Set<() => void>();
let appSettingsVersion = 0;

function emitAppSettingsChange() {
  appSettingsVersion += 1;
  appSettingsListeners.forEach((listener) => listener());
}

const appSettings = {
  language: 'en',
  setLanguage: vi.fn(),
  chatFontSize: 12,
  setChatFontSize: vi.fn((value: number) => {
    appSettings.chatFontSize = clampFontSize(value);
    emitAppSettingsChange();
  }),
  uiFontSize: 14,
  setUiFontSize: vi.fn((value: number) => {
    appSettings.uiFontSize = clampFontSize(value);
    emitAppSettingsChange();
  }),
  reopenLastWorkspace: false,
  setReopenLastWorkspace: vi.fn(),
  useModifierToSubmit: true,
  setUseModifierToSubmit: vi.fn(),
  autoCheckUpdates: false,
  setAutoCheckUpdates: vi.fn(),
  notificationSoundsEnabled: true,
  setNotificationSoundsEnabled: vi.fn(),
  notificationSoundsVolume: 100,
  setNotificationSoundsVolume: vi.fn(),
  archiveThresholdDays: 14,
  setArchiveThresholdDays: vi.fn(),
  lastUpdateCheckAt: null,
  setLastUpdateCheckAt: vi.fn(),
};

const botState = {
  bots: [],
  membersByBotId: {},
  channelStatusByBotId: {},
  isLoading: false,
  isSaving: false,
  migrationResult: null,
  error: null,
  fetchBots: vi.fn(),
  createBot: vi.fn(),
  updateBot: vi.fn(),
  deleteBot: vi.fn(),
  switchWorkspace: vi.fn(),
  fetchMembers: vi.fn(),
  addMember: vi.fn(),
  setMemberRole: vi.fn(),
  removeMember: vi.fn(),
  fetchStatus: vi.fn(),
  runMigration: vi.fn(),
  clearError: vi.fn(),
};

vi.mock('../stores/workspace-store', async () => {
  return {
    useWorkspaceStore: vi.fn((selector?: (state: typeof workspaceState) => unknown) =>
      selector ? selector(workspaceState) : workspaceState,
    ),
  };
});

vi.mock('../stores/updater-store', async () => {
  return {
    useUpdaterStore: vi.fn((selector?: (state: typeof updaterState) => unknown) =>
      selector ? selector(updaterState) : updaterState,
    ),
  };
});

vi.mock('../hooks/use-app-settings', async () => {
  const React = await import('react');
  return {
    useAppSettings: vi.fn(() => {
      React.useSyncExternalStore(
        (listener) => {
          appSettingsListeners.add(listener);
          return () => appSettingsListeners.delete(listener);
        },
        () => appSettingsVersion,
        () => appSettingsVersion,
      );
      return appSettings;
    }),
  };
});

vi.mock('../stores/bot-store', async () => {
  const actual = await vi.importActual<typeof import('../stores/bot-store')>('../stores/bot-store');
  return {
    ...actual,
    useBotStore: vi.fn((selector?: (state: typeof botState) => unknown) =>
      selector ? selector(botState) : botState,
    ),
  };
});

vi.mock('../lib/updater-api', async () => {
  return {
    checkForUpdates: vi.fn(),
    getAppVersion: vi.fn(() => Promise.resolve('0.0.1')),
    downloadAndInstallUpdate: vi.fn(),
    restartToUpdate: vi.fn(),
    dismissUpdate: vi.fn(),
  };
});

describe('SettingsPanel navigation and workspace preferences', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    mockUpdateWorkspace.mockResolvedValue(undefined);
    appSettings.chatFontSize = 12;
    appSettings.uiFontSize = 14;
    emitAppSettingsChange();

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ resolvedPath: '', customPaths: [], sources: { shell: null, fallback: null } }),
    } as Response);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens localized feedback drafts from About and keeps the WeChat code inline in Chinese', async () => {
    const user = userEvent.setup();
    const previousLanguage = i18n.language;
    await i18n.changeLanguage('en');
    try {
      renderWithI18n(<SettingsPanel onClose={vi.fn()} />);
      await user.click(screen.getByRole('button', { name: 'About' }));
      expect(await screen.findByText('Version 0.0.1')).toBeInTheDocument();
      const issue = (name: string) => {
        const link = screen.getByRole('link', { name });
        expect(link).toHaveAttribute('target', '_blank');
        const url = new URL(link.getAttribute('href')!);
        expect(url.origin + url.pathname).toBe('https://github.com/ai-dvps/comate/issues/new');
        return url.searchParams;
      };
      expect(issue('Report a bug').get('body')).toContain('Comate version: 0.0.1');
      expect(issue('Suggest a feature').get('body')).toContain('Use case');
      expect(screen.queryByRole('button', { name: '微信交流群' })).not.toBeInTheDocument();

      await act(async () => { await i18n.changeLanguage('zh-CN'); });
      expect(issue('问题反馈').get('body')).toContain('Comate 版本：0.0.1');
      expect(issue('功能建议').get('body')).toContain('使用场景');
      const toggle = screen.getByRole('button', { name: '微信交流群' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await user.click(toggle);
      expect(screen.getByRole('img', { name: 'Comate 微信群管理员的个人二维码' })).toHaveAttribute('src', expect.stringContaining('wechat-contact.png'));
      expect(screen.getByText(/管理员会邀请你入群/)).toBeVisible();
      await user.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await user.click(screen.getByRole('button', { name: '通用' }));
      expect(screen.getByRole('button', { name: '检查更新' })).toBeInTheDocument();
    } finally {
      cleanup();
      await i18n.changeLanguage(previousLanguage);
    }
  });

  it('closes General without a save prompt after changing preferences', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithI18n(<SettingsPanel onClose={onClose} />);
    await user.click(screen.getByRole('switch', { name: /Reopen last workspace/i }));
    expect(appSettings.setReopenLastWorkspace).toHaveBeenCalledWith(true);
    const days = screen.getByRole('spinbutton', { name: /Archive Threshold/i });
    await user.clear(days);
    await user.type(days, '28');
    await user.keyboard('{Escape}');
    expect(appSettings.setArchiveThresholdDays).toHaveBeenCalledWith(28);
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('protects provider drafts when changing tabs or closing settings', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithI18n(<SettingsPanel onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: 'Providers' }));
    await user.click(await screen.findByRole('button', { name: 'Create First Provider' }));
    await user.type(screen.getByLabelText(/Name/), 'Internal');
    await user.click(screen.getByRole('button', { name: 'General' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('discard all unsaved provider changes');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Name/)).toHaveValue('Internal');

    await user.click(screen.getByRole('button', { name: 'Back to chat' }));
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'General' }));
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByRole('button', { name: 'General' })).toHaveAttribute('aria-pressed', 'true');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('edits chat and UI font sizes through controlled number inputs', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithI18n(<SettingsPanel onClose={vi.fn()} />);
    });

    await user.click(screen.getByRole('button', { name: /Appearance/i }));

    const chatFontSize = screen.getByRole('spinbutton', { name: /Chat Font Size/i });
    const uiFontSize = screen.getByRole('spinbutton', { name: /UI Font Size/i });
    expect(chatFontSize).toHaveValue(12);
    expect(uiFontSize).toHaveValue(14);

    await user.clear(chatFontSize);
    expect(chatFontSize).toHaveValue(null);
    await user.click(uiFontSize);
    expect(chatFontSize).toHaveValue(12);
    expect(appSettings.setChatFontSize).not.toHaveBeenCalled();

    await user.click(chatFontSize);
    await user.clear(chatFontSize);
    await user.type(chatFontSize, '18');
    expect(chatFontSize).toHaveValue(18);
    await user.click(uiFontSize);
    expect(appSettings.setChatFontSize).toHaveBeenCalledWith(18);

    await user.clear(uiFontSize);
    await user.type(uiFontSize, '16');
    expect(uiFontSize).toHaveValue(16);
    await user.click(chatFontSize);
    expect(appSettings.setUiFontSize).toHaveBeenCalledWith(16);
    expect(chatFontSize).toHaveValue(18);
    expect(uiFontSize).toHaveValue(16);
  });

  function openWorkspace() {
    const onClose = vi.fn();
    const view = renderWithI18n(<SettingsPanel onClose={onClose} initialWorkspaceId={workspace1.id} />);
    return { ...view, onClose };
  }

  it('coalesces edits while typing and saves just the changed fields without footer actions', async () => {
    openWorkspace();
    const name = screen.getByRole('textbox', { name: 'Name' });
    expect(screen.queryByRole('button', { name: /^(Save|Cancel)$/i })).not.toBeInTheDocument();
    fireEvent.change(name, { target: { value: 'New' } });
    fireEvent.change(name, { target: { value: 'New name' } });
    expect(mockUpdateWorkspace).not.toHaveBeenCalled();
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
    await waitFor(() => expect(mockUpdateWorkspace).toHaveBeenCalledTimes(1));
    expect(mockUpdateWorkspace).toHaveBeenCalledWith(workspace1.id, { name: 'New name' });
  });

  it('updates the correct workspace when switching, leaving the tab and closing immediately', async () => {
    const user = userEvent.setup();
    const { onClose } = openWorkspace();
    await user.type(screen.getByLabelText('Description'), 'First');
    await user.click(screen.getByRole('button', { name: 'Workspace Two' }));
    expect(mockUpdateWorkspace).toHaveBeenNthCalledWith(1, workspace1.id, { description: 'First' });
    expect(screen.getByLabelText('Name')).toHaveValue('Workspace Two');
    await user.type(screen.getByLabelText('Description'), 'Second');
    await user.click(screen.getByRole('button', { name: 'Appearance' }));
    expect(mockUpdateWorkspace).toHaveBeenNthCalledWith(2, workspace2.id, { description: 'Second' });
    await user.click(screen.getByRole('button', { name: 'Workspace' }));
    await user.type(screen.getByLabelText('Name'), ' edited');
    await user.click(screen.getByRole('button', { name: 'Back to chat' }));
    expect(mockUpdateWorkspace).toHaveBeenNthCalledWith(3, workspace2.id, { name: 'Workspace Two edited' });
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('flushes on unmount and serializes edits even if settings reopen before the first request finishes', async () => {
    let finish!: () => void;
    mockUpdateWorkspace.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    const first = openWorkspace();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'First edit' } });
    first.unmount();
    expect(mockUpdateWorkspace).toHaveBeenCalledWith(workspace1.id, { name: 'First edit' });

    const next = openWorkspace();
    const name = screen.getByLabelText('Name');
    expect(name).toHaveValue('First edit');
    fireEvent.change(name, { target: { value: 'Latest name' } });
    fireEvent.blur(name);
    expect(mockUpdateWorkspace).toHaveBeenCalledTimes(1);
    next.unmount();
    await act(async () => finish());
    expect(mockUpdateWorkspace).toHaveBeenCalledTimes(2);
    expect(mockUpdateWorkspace).toHaveBeenLastCalledWith(workspace1.id, { name: 'Latest name' });
  });

  it('keeps a failed edit available to retry across workspace switches', async () => {
    const user = userEvent.setup();
    mockUpdateWorkspace.mockRejectedValueOnce(new Error('Offline'));
    openWorkspace();
    await user.type(screen.getByLabelText('Description'), 'Retry this');
    await user.tab();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
    await user.click(screen.getByRole('button', { name: 'Workspace Two' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Workspace One' }));
    expect(screen.getByLabelText('Description')).toHaveValue('Retry this');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mockUpdateWorkspace).toHaveBeenCalledTimes(2);
    expect(mockUpdateWorkspace).toHaveBeenLastCalledWith(workspace1.id, { description: 'Retry this' });
  });

  it('leaves an empty name unchanged and accepts zero and negative retention days', async () => {
    const user = userEvent.setup();
    openWorkspace();
    const name = screen.getByLabelText('Name');
    await user.clear(name);
    await user.tab();
    expect(name).toHaveValue(workspace1.name);
    await user.click(screen.getByRole('button', { name: 'Bot' }));
    const days = screen.getByLabelText(/Prompt History Retention/);
    await user.clear(days);
    await user.type(days, '1.5');
    await user.tab();
    expect(days).toHaveValue(30);
    expect(mockUpdateWorkspace).not.toHaveBeenCalled();
    for (const value of [0, -1, 90]) {
      await user.clear(days);
      await user.type(days, String(value));
      await user.keyboard('{Enter}');
      expect(mockUpdateWorkspace).toHaveBeenLastCalledWith(workspace1.id, { settings: { promptHistoryRetentionDays: value } });
    }
    await user.type(screen.getByLabelText('File Prompt Template'), 'Read this');
    await user.tab();
    expect(mockUpdateWorkspace).toHaveBeenLastCalledWith(workspace1.id, { settings: { wecomFilePromptTemplate: 'Read this' } });
  });

  it('commits the focused field on a programmatic workspace change without waiting for blur', async () => {
    const user = userEvent.setup();
    const view = openWorkspace();
    await user.click(screen.getByRole('button', { name: 'Bot' }));
    const days = screen.getByLabelText(/Prompt History Retention/);
    await user.clear(days);
    await user.type(days, '42');
    expect(mockUpdateWorkspace).not.toHaveBeenCalled();
    await act(async () => {
      view.rerender(
        <I18nextProvider i18n={i18n}>
          <SettingsPanel onClose={view.onClose} initialWorkspaceId={workspace2.id} />
        </I18nextProvider>,
      );
    });
    expect(mockUpdateWorkspace).toHaveBeenCalledWith(workspace1.id, { settings: { promptHistoryRetentionDays: 42 } });
    expect(screen.getByLabelText('Name')).toHaveValue('Workspace Two');
  });

  it('keeps denylist lines editable until focus leaves and saves the normalized list on Escape', async () => {
    const user = userEvent.setup();
    const { onClose } = openWorkspace();
    await user.click(screen.getByRole('button', { name: 'Security' }));
    const list = screen.getByLabelText('Sensitive File Denylist');
    await user.type(list, '*.env{Enter}{Enter}  *.pem ');
    expect(list).toHaveValue('*.env\n\n  *.pem ');
    expect(mockUpdateWorkspace).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(mockUpdateWorkspace).toHaveBeenCalledWith(workspace1.id, { settings: { sensitiveFileDenylist: ['*.env', '*.pem'] } });
    expect(onClose).toHaveBeenCalledOnce();
  });

  describe('settings deep-link seeding', () => {
    it('seeds the workspace selection from initialWorkspaceId and lands on the workspace tab', async () => {
      await act(async () => {
        renderWithI18n(<SettingsPanel onClose={vi.fn()} initialWorkspaceId={workspace2.id} />);
      });

      // The deep link lands directly on the workspace tab, so the workspace
      // list renders without clicking the tab first.
      const ws2 = screen.getByRole('button', { name: 'Workspace Two' });
      const ws1 = screen.getByRole('button', { name: 'Workspace One' });
      expect(ws2.className).toContain('text-accent');
      expect(ws1.className).not.toContain('text-accent');
    });

    it('falls back to the active workspace when the seeded id no longer exists', async () => {
      await act(async () => {
        renderWithI18n(<SettingsPanel onClose={vi.fn()} initialWorkspaceId="ws-gone" />);
      });

      const ws1 = screen.getByRole('button', { name: 'Workspace One' });
      const ws2 = screen.getByRole('button', { name: 'Workspace Two' });
      expect(ws1.className).toContain('text-accent');
      expect(ws2.className).not.toContain('text-accent');
    });

    it('defaults to the active workspace and general tab without initialWorkspaceId', async () => {
      await act(async () => {
        renderWithI18n(<SettingsPanel onClose={vi.fn()} />);
      });

      // Still on the general tab: the workspace list is not rendered yet.
      expect(screen.queryByRole('button', { name: 'Workspace Two' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Workspace/i }));

      const ws1 = screen.getByRole('button', { name: 'Workspace One' });
      const ws2 = screen.getByRole('button', { name: 'Workspace Two' });
      expect(ws1.className).toContain('text-accent');
      expect(ws2.className).not.toContain('text-accent');
    });

    it('moves the selection when initialWorkspaceId arrives after mount', async () => {
      // Settings already open without a deep link: stays on the general tab
      // with the active workspace selected.
      const view = renderWithI18n(<SettingsPanel onClose={vi.fn()} />);
      expect(screen.queryByRole('button', { name: 'Workspace Two' })).not.toBeInTheDocument();

      // Deep link arrives while the panel stays mounted.
      await act(async () => {
        view.rerender(
          <I18nextProvider i18n={i18n}>
            <SettingsPanel onClose={vi.fn()} initialWorkspaceId={workspace2.id} />
          </I18nextProvider>,
        );
      });

      const ws2 = screen.getByRole('button', { name: 'Workspace Two' });
      const ws1 = screen.getByRole('button', { name: 'Workspace One' });
      expect(ws2.className).toContain('text-accent');
      expect(ws1.className).not.toContain('text-accent');
    });

    it('ignores a stale initialWorkspaceId that arrives after mount', async () => {
      const view = renderWithI18n(<SettingsPanel onClose={vi.fn()} />);

      await act(async () => {
        view.rerender(
          <I18nextProvider i18n={i18n}>
            <SettingsPanel onClose={vi.fn()} initialWorkspaceId="ws-gone" />
          </I18nextProvider>,
        );
      });

      // Stale target: no workspace tab jump, selection unchanged.
      expect(screen.queryByRole('button', { name: 'Workspace Two' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Workspace/i }));
      const ws1 = screen.getByRole('button', { name: 'Workspace One' });
      expect(ws1.className).toContain('text-accent');
    });
  });
});
