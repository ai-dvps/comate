import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import BotUserList from './BotUserList';
import type { BotUser } from '../stores/bot-store';

function renderWithI18n(ui: React.ReactElement) {
  return render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
}

describe('BotUserList', () => {
  beforeEach(() => {
    cleanup();
    baseProps.onSetRole.mockClear();
    baseProps.onTransferOwnership.mockClear();
    baseProps.onRemoveMember.mockClear();
    baseProps.onSetPlaintext.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const baseProps = {
    botId: 'bot-1',
    members: [],
    onSetRole: vi.fn().mockResolvedValue(undefined),
    onTransferOwnership: vi.fn().mockResolvedValue(undefined),
    onRemoveMember: vi.fn().mockResolvedValue(undefined),
    onRefreshMembers: vi.fn().mockResolvedValue(undefined),
    onResolvePending: vi.fn().mockResolvedValue(undefined),
    onSetPlaintext: vi.fn().mockResolvedValue(undefined),
  };

  it('renders empty state when no members', () => {
    renderWithI18n(<BotUserList {...baseProps} />);
    expect(screen.getByText('No members yet.')).toBeInTheDocument();
  });

  it('groups members by channel and sorts each group by role', () => {
    const members: BotUser[] = [
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-normal', roleKey: 'normal', createdAt: '', updatedAt: '', plaintextUserId: null, displayName: null, resolutionStatus: 'pending' },
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-owner', roleKey: 'owner', createdAt: '', updatedAt: '', plaintextUserId: null, displayName: null, resolutionStatus: 'pending' },
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'feishu', channelUserId: 'u-admin', roleKey: 'admin', createdAt: '', updatedAt: '', plaintextUserId: null, displayName: null, resolutionStatus: 'pending' },
    ];

    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    const ids = screen.getAllByText(/u-/).map((el) => el.textContent);
    expect(ids).toEqual(['u-owner', 'u-normal', 'u-admin']);
  });

  it('updates role when select changes', async () => {
    const members: BotUser[] = [
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-1', roleKey: 'normal', createdAt: '', updatedAt: '', plaintextUserId: null, displayName: null, resolutionStatus: 'pending' },
    ];
    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    const triggers = screen.getAllByRole('combobox');
    const memberRoleTrigger = triggers[triggers.length - 1];
    await userEvent.click(memberRoleTrigger);
    await userEvent.click(screen.getByRole('option', { name: 'Admin' }));

    await waitFor(() => {
      expect(baseProps.onSetRole).toHaveBeenCalledWith('wecom', 'u-1', 'admin');
    });
  });

  it('transfers ownership after confirmation when picking owner on a channel that already has one', async () => {
    const members: BotUser[] = [
      { id: 'u1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-owner', roleKey: 'owner', createdAt: '', updatedAt: '', plaintextUserId: null, displayName: null, resolutionStatus: 'pending' },
      { id: 'u2', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-normal', roleKey: 'normal', createdAt: '', updatedAt: '', plaintextUserId: null, displayName: null, resolutionStatus: 'pending' },
    ];
    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    // Open the non-owner member's role select and pick Owner.
    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.click(screen.getByRole('option', { name: 'Owner' }));

    // Confirm dialog appears naming the prior owner; nothing transferred yet.
    expect(screen.getByText(/will become an admin/)).toBeInTheDocument();
    expect(baseProps.onTransferOwnership).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(baseProps.onTransferOwnership).toHaveBeenCalledWith('wecom', 'u-normal');
    });
    // Direct role-set was not used for the swap.
    expect(baseProps.onSetRole).not.toHaveBeenCalled();
  });

  it('assigns owner directly on an owner-less channel without a transfer dialog', async () => {
    const members: BotUser[] = [
      { id: 'u1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-1', roleKey: 'normal', createdAt: '', updatedAt: '', plaintextUserId: null, displayName: null, resolutionStatus: 'pending' },
    ];
    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.click(screen.getByRole('option', { name: 'Owner' }));

    await waitFor(() => {
      expect(baseProps.onSetRole).toHaveBeenCalledWith('wecom', 'u-1', 'owner');
    });
    expect(baseProps.onTransferOwnership).not.toHaveBeenCalled();
  });

  it('renders owner badge and no role select for owner rows', () => {
    const members: BotUser[] = [
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-owner', roleKey: 'owner', createdAt: '', updatedAt: '', plaintextUserId: null, displayName: null, resolutionStatus: 'pending' },
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-normal', roleKey: 'normal', createdAt: '', updatedAt: '', plaintextUserId: null, displayName: null, resolutionStatus: 'pending' },
    ];
    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    expect(screen.getAllByText('Owner').length).toBeGreaterThanOrEqual(1);
    // One role selector for the normal member only; owners do not get a role selector.
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
  });

  it('shows owner assigned status when channel has an owner', () => {
    const members: BotUser[] = [
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-owner', roleKey: 'owner', createdAt: '', updatedAt: '', plaintextUserId: null, displayName: null, resolutionStatus: 'pending' },
    ];
    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    expect(screen.getByText('Owner assigned')).toBeInTheDocument();
  });

  it('shows owner-less warning for channels without an owner', () => {
    const members: BotUser[] = [
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-normal', roleKey: 'normal', createdAt: '', updatedAt: '', plaintextUserId: null, displayName: null, resolutionStatus: 'pending' },
    ];
    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    expect(screen.getByText('Owner-less channel')).toBeInTheDocument();
  });

  it('shows inline confirmation before removing the last owner', async () => {
    const members: BotUser[] = [
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-owner', roleKey: 'owner', createdAt: '', updatedAt: '', plaintextUserId: null, displayName: null, resolutionStatus: 'pending' },
    ];
    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    const buttons = screen.getAllByRole('button');
    fireEvent.click(buttons[buttons.length - 1]);

    await waitFor(() => {
      expect(screen.getByText('Removing the last owner will leave this channel unmanageable. Are you sure?')).toBeInTheDocument();
    });
    expect(baseProps.onRemoveMember).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Confirm'));

    await waitFor(() => {
      expect(baseProps.onRemoveMember).toHaveBeenCalledWith('wecom', 'u-owner');
    });
  });

  it('shows no-members-in-channel placeholder for empty channels', () => {
    const members: BotUser[] = [
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-normal', roleKey: 'normal', createdAt: '', updatedAt: '', plaintextUserId: null, displayName: null, resolutionStatus: 'pending' },
    ];
    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    expect(screen.getByText('No members in this channel yet.')).toBeInTheDocument();
  });

  it('calls refresh and resolve-pending handlers', async () => {
    renderWithI18n(<BotUserList {...baseProps} />);

    fireEvent.click(screen.getByText('Resolve pending'));
    await waitFor(() => {
      expect(baseProps.onResolvePending).toHaveBeenCalled();
    });

    const refreshButton = screen.getByTitle('Refresh members');
    fireEvent.click(refreshButton);
    await waitFor(() => {
      expect(baseProps.onRefreshMembers).toHaveBeenCalled();
    });
  });

  it('does not show a plaintext input by default', () => {
    const members: BotUser[] = [
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-1', roleKey: 'normal', plaintextUserId: null, displayName: null, resolutionStatus: 'pending', createdAt: '', updatedAt: '' },
    ];
    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    expect(screen.queryByPlaceholderText('Plaintext user ID')).not.toBeInTheDocument();
    expect(screen.getByText('Plaintext user ID')).toBeInTheDocument();
  });

  it('opens inline plaintext editor on placeholder click and saves on Enter', async () => {
    const members: BotUser[] = [
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-1', roleKey: 'normal', plaintextUserId: null, displayName: null, resolutionStatus: 'pending', createdAt: '', updatedAt: '' },
    ];
    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    await userEvent.click(screen.getByText('Plaintext user ID'));
    const input = screen.getByPlaceholderText('Plaintext user ID');
    await userEvent.clear(input);
    await userEvent.type(input, 'new-id');
    await userEvent.keyboard('{Enter}');

    await waitFor(() => {
      expect(baseProps.onSetPlaintext).toHaveBeenCalledWith('wecom', 'u-1', 'new-id');
    });
  });

  it('opens inline editor on resolved plaintext click and saves on blur', async () => {
    const members: BotUser[] = [
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'feishu', channelUserId: 'ou-1', roleKey: 'normal', plaintextUserId: 'user-1', displayName: 'Alice', resolutionStatus: 'resolved', createdAt: '', updatedAt: '' },
    ];
    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    await userEvent.click(screen.getByText('user-1'));
    const input = screen.getByDisplayValue('user-1');
    await userEvent.clear(input);
    await userEvent.type(input, 'user-2');
    fireEvent.blur(input);

    await waitFor(() => {
      expect(baseProps.onSetPlaintext).toHaveBeenCalledWith('feishu', 'ou-1', 'user-2');
    });
  });

  it('cancels plaintext editing on Escape', async () => {
    const members: BotUser[] = [
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-1', roleKey: 'normal', plaintextUserId: null, displayName: null, resolutionStatus: 'pending', createdAt: '', updatedAt: '' },
    ];
    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    await userEvent.click(screen.getByText('Plaintext user ID'));
    const input = screen.getByPlaceholderText('Plaintext user ID');
    await userEvent.type(input, 'new-id');
    await userEvent.keyboard('{Escape}');

    expect(screen.queryByPlaceholderText('Plaintext user ID')).not.toBeInTheDocument();
    expect(baseProps.onSetPlaintext).not.toHaveBeenCalled();
  });

  it('cancels plaintext editing on blur when value is empty', async () => {
    const members: BotUser[] = [
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'wecom', channelUserId: 'u-1', roleKey: 'normal', plaintextUserId: null, displayName: null, resolutionStatus: 'pending', createdAt: '', updatedAt: '' },
    ];
    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    await userEvent.click(screen.getByText('Plaintext user ID'));
    const input = screen.getByPlaceholderText('Plaintext user ID');
    fireEvent.blur(input);

    await waitFor(() => {
      expect(screen.queryByPlaceholderText('Plaintext user ID')).not.toBeInTheDocument();
    });
    expect(baseProps.onSetPlaintext).not.toHaveBeenCalled();
  });

  it('never duplicates a Feishu Open ID or treats it as a resolved name', () => {
    const member: BotUser = {
      id: 'owner', botId: 'bot-1', channelId: 'f', roleId: 'r', channelKey: 'feishu',
      channelUserId: 'ou_owner', plaintextUserId: 'ou_owner', roleKey: 'owner',
      resolutionStatus: 'resolved', createdAt: '', updatedAt: '',
    };
    renderWithI18n(<BotUserList {...baseProps} members={[member]} />);
    expect(screen.getAllByText('ou_owner')).toHaveLength(1);
    expect(screen.queryByText('Resolved')).not.toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeVisible();
  });

  it('shows a name, localized aliases and optional organization details without an employee ID', () => {
    const member: BotUser = {
      id: 'owner', botId: 'bot-1', channelId: 'f', roleId: 'r', channelKey: 'feishu',
      channelUserId: 'ou_owner', plaintextUserId: null, displayName: 'Alice', roleKey: 'owner',
      resolutionStatus: 'resolved', createdAt: '', updatedAt: '',
      feishuProfile: { displayName: 'Alice', alternateNames: ['林悦'], department: 'Research', jobTitle: 'Engineer',
        avatarUrl: 'https://s1.feishucdn.com/static-resource/avatar', syncedAt: 10 },
    };
    const { container } = renderWithI18n(<BotUserList {...baseProps} members={[member]} />);
    expect(screen.getByText('Alice')).toBeVisible();
    expect(screen.getByText('林悦')).toBeVisible();
    expect(screen.getByText('Research · Engineer')).toBeVisible();
    expect(screen.getAllByText('ou_owner')).toHaveLength(1);
    expect(screen.getByText('Resolved')).toBeVisible();
    fireEvent.error(container.querySelector('img')!);
    expect(screen.getByText('A')).toBeVisible();
  });

  it('shows resolved plaintext and display name', () => {
    const members: BotUser[] = [
      { id: 'user-1', botId: 'bot-1', channelId: 'chan-1', roleId: 'role-1', channelKey: 'feishu', channelUserId: 'ou-1', roleKey: 'normal', plaintextUserId: 'user-1', displayName: 'Alice', resolutionStatus: 'resolved', createdAt: '', updatedAt: '' },
    ];
    renderWithI18n(<BotUserList {...baseProps} members={members} />);

    expect(screen.getByText('user-1')).toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();
  });
});
