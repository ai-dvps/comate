import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { GeneralTab } from './SettingsPanel';
import { getInitialSettings } from '../hooks/use-app-settings';
import { useUpdaterStore } from '../stores/updater-store';
import i18n from '../i18n';
import * as updaterApi from '../lib/updater-api';
import * as desktopApi from '../lib/desktop-api';
import { MISSING_UPDATE_FEED_ERROR } from '../../shared/updater-contract';

vi.mock('../lib/updater-api', async () => {
  const actual = await vi.importActual<typeof import('../lib/updater-api')>('../lib/updater-api');
  return {
    ...actual,
    checkForUpdates: vi.fn(),
    getAppVersion: vi.fn(() => Promise.resolve('0.0.1')),
    downloadAndInstallUpdate: vi.fn(),
    restartToUpdate: vi.fn(),
    dismissUpdate: vi.fn(),
  };
});

vi.mock('../lib/desktop-api', async () => {
  const actual = await vi.importActual<typeof import('../lib/desktop-api')>('../lib/desktop-api');
  return {
    ...actual,
    isDesktop: vi.fn(() => true),
    getLaunchAtLogin: vi.fn(() => Promise.resolve(false)),
    setLaunchAtLogin: vi.fn(() => Promise.resolve(false)),
  };
});

function renderWithI18n(ui: React.ReactElement) {
  return render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
}

async function renderWithAct(ui: React.ReactElement) {
  const result = renderWithI18n(ui);
  await act(async () => {
    await Promise.resolve();
  });
  return result;
}

describe('GeneralTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(desktopApi.isDesktop).mockReturnValue(true);
    vi.mocked(desktopApi.getLaunchAtLogin).mockResolvedValue(false);
    vi.mocked(desktopApi.setLaunchAtLogin).mockImplementation((enabled) => Promise.resolve(enabled));
    cleanup();
    useUpdaterStore.getState().setIdle();
    const stored = JSON.stringify({ notificationSoundsVolume: 50, archiveThresholdDays: 14 });
    localStorage.setItem('app-settings', stored);
    window.dispatchEvent(new StorageEvent('storage', { key: 'app-settings', newValue: stored }));
  });

  it('loads and updates the operating system launch-at-login setting', async () => {
    vi.mocked(desktopApi.getLaunchAtLogin).mockResolvedValueOnce(true);
    const user = userEvent.setup();
    await renderWithAct(<GeneralTab />);

    const toggle = await screen.findByRole('switch', { name: /Launch Comate at login/i });
    expect(toggle).toBeChecked();

    await user.click(toggle);

    expect(desktopApi.setLaunchAtLogin).toHaveBeenCalledWith(false);
    expect(toggle).not.toBeChecked();
  });

  it('restores the launch-at-login toggle and shows an error when the OS update fails', async () => {
    vi.mocked(desktopApi.setLaunchAtLogin).mockRejectedValueOnce(new Error('permission denied'));
    const user = userEvent.setup();
    await renderWithAct(<GeneralTab />);

    const toggle = await screen.findByRole('switch', { name: /Launch Comate at login/i });
    await user.click(toggle);

    expect(toggle).not.toBeChecked();
    expect(await screen.findByText(/Could not update the launch-at-login setting/i)).toBeInTheDocument();
  });

  it('renders Check for Updates button when idle', async () => {
    await renderWithAct(<GeneralTab />);

    expect(screen.getByRole('button', { name: /Check for Updates/i })).toBeInTheDocument();
  });

  it('changes the global permission mode used by new sessions', async () => {
    const user = userEvent.setup();
    await renderWithAct(<GeneralTab />);

    await user.click(screen.getByRole('combobox', { name: /Default permission mode/i }));
    await user.click(screen.getByRole('option', { name: /Read only/i }));

    expect(getInitialSettings().approvalMode).toBe('readonly');
  });

  it('records the check time only when the update check succeeds', async () => {
    vi.mocked(updaterApi.checkForUpdates).mockResolvedValueOnce(false);
    await renderWithAct(<GeneralTab />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Check for Updates/i }));
    });
    expect(getInitialSettings().lastUpdateCheckAt).toBeNull();

    vi.mocked(updaterApi.checkForUpdates).mockResolvedValueOnce(true);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Check for Updates/i }));
    });
    expect(getInitialSettings().lastUpdateCheckAt).toEqual(expect.any(String));
  });

  it('localizes the packaged missing-feed error', async () => {
    useUpdaterStore.getState().setError(MISSING_UPDATE_FEED_ERROR);
    await renderWithAct(<GeneralTab />);

    expect(screen.getByText(/This build has no automatic update feed/)).toBeInTheDocument();
  });

  it('renders Download button and version info when an update is available', async () => {
    useUpdaterStore.setState({ status: 'available', update: { currentVersion: '0.0.1', version: '0.0.2', body: 'Bug fixes' } });
    await renderWithAct(<GeneralTab />);

    expect(screen.getByRole('button', { name: /Download/i })).toBeInTheDocument();
    expect(screen.getByText('Comate 0.0.2 is available')).toBeInTheDocument();
    expect(screen.getByText('Bug fixes')).toBeInTheDocument();
  });

  it('calls downloadAndInstallUpdate when Download is clicked', async () => {
    useUpdaterStore.setState({ status: 'available', update: { currentVersion: '0.0.1', version: '0.0.2' } });
    await renderWithAct(<GeneralTab />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Download/i }));
      await Promise.resolve();
    });

    expect(updaterApi.downloadAndInstallUpdate).toHaveBeenCalled();
  });

  it('renders progress bar and percentage while downloading', async () => {
    useUpdaterStore.setState({ status: 'downloading', downloadProgress: 42 });
    await renderWithAct(<GeneralTab />);

    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '42');
    expect(screen.getByText('42%')).toBeInTheDocument();
  });

  it('renders Install & Restart and Later buttons when ready', async () => {
    useUpdaterStore.setState({ status: 'ready', update: { currentVersion: '0.0.1', version: '0.0.2' } });
    await renderWithAct(<GeneralTab />);

    expect(screen.getByRole('button', { name: /Install & Restart/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Later/i })).toBeInTheDocument();
  });

  it('calls restartToUpdate when Install & Restart is clicked', async () => {
    useUpdaterStore.setState({ status: 'ready', update: { currentVersion: '0.0.1', version: '0.0.2' } });
    await renderWithAct(<GeneralTab />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Install & Restart/i }));
      await Promise.resolve();
    });

    expect(updaterApi.restartToUpdate).toHaveBeenCalled();
  });

  it('calls dismissUpdate when Later is clicked', async () => {
    useUpdaterStore.setState({ status: 'ready', update: { currentVersion: '0.0.1', version: '0.0.2' } });
    await renderWithAct(<GeneralTab />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Later/i }));
      await Promise.resolve();
    });

    expect(updaterApi.dismissUpdate).toHaveBeenCalled();
  });

  it('saves notification volume and disables the slider when sounds are off', async () => {
    const user = userEvent.setup();
    await renderWithAct(<GeneralTab />);

    const slider = screen.getByRole('slider', { name: /Notification sound volume/i });
    expect(slider).toHaveValue('50');
    expect(slider).toBeEnabled();
    fireEvent.change(slider, { target: { value: '75' } });
    expect(getInitialSettings().notificationSoundsVolume).toBe(75);

    await user.click(screen.getByRole('switch', { name: 'Notification sounds' }));
    expect(slider).toBeDisabled();
    expect(getInitialSettings()).toMatchObject({ notificationSoundsEnabled: false, notificationSoundsVolume: 75 });
  });

  it('keeps the insecure certificates toggle at the same width as other toggles', async () => {
    await renderWithAct(<GeneralTab />);

    const label = screen.getByText('Allow insecure certificates in embedded browser');
    const toggle = label.parentElement?.parentElement?.querySelector('button');

    expect(toggle).toHaveClass('shrink-0');
  });

  it('persists switches immediately without a save or cancel action', async () => {
    const user = userEvent.setup();
    const view = await renderWithAct(<GeneralTab />);
    await user.click(screen.getByRole('switch', { name: /Reopen last workspace/i }));
    expect(getInitialSettings().reopenLastWorkspace).toBe(true);
    await user.click(screen.getByRole('switch', { name: /Use Ctrl\/Cmd/i }));
    expect(getInitialSettings().useModifierToSubmit).toBe(false);
    await user.click(screen.getByRole('switch', { name: /Check for updates automatically/i }));
    expect(getInitialSettings().autoCheckUpdates).toBe(false);
    expect(screen.queryByRole('button', { name: /^(Save|Cancel)$/i })).not.toBeInTheDocument();

    view.unmount();
    await renderWithAct(<GeneralTab />);
    expect(screen.getByRole('switch', { name: /Reopen last workspace/i })).toBeChecked();
    expect(screen.getByRole('switch', { name: /Use Ctrl\/Cmd/i })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: /Check for updates automatically/i })).not.toBeChecked();
  });

  it('commits archive days on Enter or blur and restores the last valid value for invalid input', async () => {
    const user = userEvent.setup();
    await renderWithAct(<GeneralTab />);
    const days = screen.getByRole('spinbutton', { name: /Archive Threshold/i });
    await user.clear(days);
    await user.type(days, '30');
    expect(getInitialSettings().archiveThresholdDays).toBe(14);
    await user.keyboard('{Enter}');
    expect(getInitialSettings().archiveThresholdDays).toBe(30);

    await user.clear(days);
    await user.type(days, '60');
    await user.tab();
    expect(getInitialSettings().archiveThresholdDays).toBe(60);
    for (const invalid of ['', '0', '-1', '2.5']) {
      await user.clear(days);
      if (invalid) await user.type(days, invalid);
      await user.tab();
      expect(days).toHaveValue(60);
      expect(getInitialSettings().archiveThresholdDays).toBe(60);
    }
  });
});
