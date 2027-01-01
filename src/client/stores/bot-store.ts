import { create } from 'zustand';
import i18next from 'i18next';
import type { ChannelStatus } from '../hooks/use-channel-statuses';

export type BotChannel = 'wecom' | 'feishu';

export type BotRole = 'owner' | 'admin' | 'normal';

export interface WeComChannelConfig {
  disabledServices?: import('@comate/api-contracts').WecomCliService[];
  enabled?: boolean;
  botId?: string;
  botSecret?: string | true;
  botName?: string;
  corpId?: string;
  corpSecret?: string | true;
}

export interface FeishuChannelConfig {
  scanned?: boolean;
  autoMenu?: boolean;
  enabled?: boolean;
  appId?: string;
  appSecret?: string | true;
  encryptKey?: string | true;
  verificationToken?: string | true;
  serverUrl?: string;
  botName?: string;
}

export interface BotChannelSettings {
  wecom?: WeComChannelConfig;
  feishu?: FeishuChannelConfig;
}

/**
 * Provenance for a passlist rule (KTD-18): who added it and where it came
 * from. `approval` entries accumulate from "always allow" decisions;
 * `manual` entries are added by a desktop admin in the GUI.
 */
export interface PasslistRuleProvenance {
  addedBy: string;
  source: 'manual' | 'approval';
  createdAt: string;
}

/**
 * One out-of-sandbox passlist entry. Stored as an SDK structural rule
 * (e.g. `Bash(git status)`), never a bare prefix string (KTD-13).
 */
export interface PasslistRule {
  rule: string;
  provenance?: PasslistRuleProvenance;
}

export interface BotRolePolicy {
  normalToolPolicy: Record<string, unknown>;
  /**
   * @deprecated Legacy per-role skill allowlist — disabled under the sandbox
   * permission model (KTD-27, not migrated). Kept so old blobs parse.
   */
  skillAllowlist: string[];
  /**
   * @deprecated Legacy bash whitelist (string prefix matching) — disabled
   * under the sandbox permission model (KTD-27). Superseded by passlistRules.
   */
  bashWhitelist: string[];
  /** Bot-level mounted skill set (R8/KTD-14). Absent = all installed skills. */
  skills?: string[];
  /** Bot-level explicit skill deny list (KTD-14 backstop). */
  disabledSkills?: string[];
  /** Out-of-sandbox passlist (R7/KTD-13). Default empty — the correct default. */
  passlistRules?: PasslistRule[];
  /** Bot-level network domain allowlist merged over built-in defaults (R2/KTD-9). */
  networkAllowlist?: string[];
  /**
   * Per-MCP-server classification overrides (U9/KTD-20), keyed by server
   * name. Not editable in the desktop UI yet — round-tripped on save so an
   * API-set override is never wiped.
   */
  mcpClassification?: Record<string, unknown>;
}

export type BotPersonaMode = 'append' | 'replace';

export interface BotPersona {
  prompt: string;
  mode: BotPersonaMode;
}

export interface Bot {
  id: string;
  name: string;
  activeWorkspaceId: string | null;
  channelSettings: BotChannelSettings;
  rolePolicy: BotRolePolicy;
  persona?: BotPersona;
  rolePersonas?: Partial<Record<BotRole, BotPersona>>;
  createdAt: string;
  updatedAt: string;
}

export interface BotUser {
  id: string;
  botId: string;
  channelId: string;
  channelKey: BotChannel;
  roleId: string;
  channelUserId: string;
  plaintextUserId: string | null;
  displayName?: string | null;
  feishuProfile?: import('@comate/api-contracts').FeishuMemberProfile;
  createdAt: string;
  updatedAt: string;
  roleKey: BotRole;
  resolutionStatus: 'resolved' | 'pending';
}

export interface CreateBotInput {
  feishuScanId?: string;
  wecomScanId?: string;
  name: string;
  activeWorkspaceId?: string;
  channelSettings?: BotChannelSettings;
  rolePolicy?: BotRolePolicy;
  persona?: BotPersona;
  rolePersonas?: Partial<Record<BotRole, BotPersona>>;
}

export interface UpdateBotInput {
  feishuScanId?: string;
  wecomScanId?: string;
  name?: string;
  activeWorkspaceId?: string | null;
  channelSettings?: BotChannelSettings;
  rolePolicy?: BotRolePolicy;
  persona?: BotPersona | null;
  rolePersonas?: Partial<Record<BotRole, BotPersona>> | null;
}

export interface BotChannelStatuses {
  wecom: ChannelStatus;
  feishu: ChannelStatus;
  errors?: { wecom?: string; feishu?: string };
}

export interface MigrationResult {
  success: boolean;
  dryRun: boolean;
  createdBots: number;
  migratedWorkspaces: number;
  skippedWorkspaces: number;
  errors: string[];
  preview?: Array<{
    workspaceId: string;
    workspaceName: string;
    botName: string;
    channels: BotChannel[];
    members: Array<{ channel: BotChannel; channelUserId: string; role: Exclude<BotRole, 'owner'> }>;
  }>;
}

export interface BotState {
  bots: Bot[];
  membersByBotId: Record<string, BotUser[]>;
  channelStatusByBotId: Record<string, BotChannelStatuses>;
  isLoading: boolean;
  isSaving: boolean;
  migrationResult: MigrationResult | null;
  error: string | null;

  fetchBots: () => Promise<void>;
  createBot: (input: CreateBotInput) => Promise<Bot | null>;
  updateBot: (id: string, input: UpdateBotInput) => Promise<Bot | null>;
  deleteBot: (id: string) => Promise<boolean>;
  switchWorkspace: (botId: string, workspaceId: string) => Promise<Bot | null>;
  fetchMembers: (botId: string, mode?: 'auto' | 'refresh' | 'local') => Promise<void>;
  addMember: (botId: string, input: { channel: BotChannel; channelUserId: string; role: BotRole }) => Promise<BotUser | null>;
  setMemberRole: (botId: string, channel: BotChannel, channelUserId: string, role: BotRole) => Promise<boolean>;
  transferOwnership: (botId: string, channel: BotChannel, newOwnerChannelUserId: string) => Promise<boolean>;
  removeMember: (botId: string, channel: BotChannel, channelUserId: string) => Promise<boolean>;
  resolvePendingMembers: (botId: string) => Promise<{ resolved: number; failed: number } | null>;
  setMemberPlaintext: (
    botId: string,
    channel: BotChannel,
    channelUserId: string,
    plaintextUserId: string,
  ) => Promise<BotUser | null>;
  refreshMembers: (botId: string) => Promise<void>;
  fetchStatus: (botId: string) => Promise<BotChannelStatuses | null>;
  reconnectChannel: (botId: string, channelKey: BotChannel) => Promise<{ ok: boolean; statuses?: BotChannelStatuses; error?: string }>;
  fetchChannelCredentials: (botId: string, channelKey: BotChannel) => Promise<WeComChannelConfig | FeishuChannelConfig | null>;
  runMigration: (dryRun?: boolean) => Promise<MigrationResult | null>;
  clearError: () => void;
}

const API_BASE = '/api';

function channelStatusesEqual(a: BotChannelStatuses, b: BotChannelStatuses): boolean {
  if (a.wecom !== b.wecom || a.feishu !== b.feishu) return false;
  const aErrors = a.errors ?? {};
  const bErrors = b.errors ?? {};
  const aKeys = Object.keys(aErrors) as (keyof typeof aErrors)[];
  const bKeys = Object.keys(bErrors) as (keyof typeof bErrors)[];
  if (aKeys.length !== bKeys.length) return false;
  return bKeys.every((k) => aErrors[k] === bErrors[k]);
}

async function handleError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    return data.error || i18next.t('common:requestFailed', 'Request failed');
  } catch {
    return i18next.t('common:requestFailed', 'Request failed');
  }
}

export const useBotStore = create<BotState>((set, get) => ({
  bots: [],
  membersByBotId: {},
  channelStatusByBotId: {},
  isLoading: false,
  isSaving: false,
  migrationResult: null,
  error: null,

  fetchBots: async () => {
    set({ isLoading: true, error: null });
    try {
      const res = await fetch(`${API_BASE}/bots`);
      if (!res.ok) throw new Error(await handleError(res));
      const data = (await res.json()) as { bots: Bot[] };
      set({ bots: data.bots || [], isLoading: false });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isLoading: false });
    }
  },

  createBot: async (input) => {
    set({ isSaving: true, error: null });
    try {
      const res = await fetch(`${API_BASE}/bots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!res.ok) throw new Error(await handleError(res));
      const data = (await res.json()) as { bot: Bot };
      set({ bots: [...get().bots, data.bot], isSaving: false });
      return data.bot;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isSaving: false });
      return null;
    }
  },

  updateBot: async (id, input) => {
    set({ isSaving: true, error: null });
    try {
      const res = await fetch(`${API_BASE}/bots/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!res.ok) throw new Error(await handleError(res));
      const data = (await res.json()) as { bot: Bot };
      set({
        bots: get().bots.map((b) => (b.id === id ? data.bot : b)),
        isSaving: false,
      });
      return data.bot;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isSaving: false });
      return null;
    }
  },

  deleteBot: async (id) => {
    set({ isSaving: true, error: null });
    try {
      const res = await fetch(`${API_BASE}/bots/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await handleError(res));
      set({
        bots: get().bots.filter((b) => b.id !== id),
        isSaving: false,
      });
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isSaving: false });
      return false;
    }
  },

  switchWorkspace: async (botId, workspaceId) => {
    set({ isSaving: true, error: null });
    try {
      const res = await fetch(`${API_BASE}/bots/${botId}/active-workspace`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId }),
      });
      if (!res.ok) throw new Error(await handleError(res));
      const data = (await res.json()) as { bot: Bot };
      set({
        bots: get().bots.map((b) => (b.id === botId ? data.bot : b)),
        isSaving: false,
      });
      return data.bot;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isSaving: false });
      return null;
    }
  },

  fetchMembers: async (botId, mode = 'auto') => {
    try {
      const res = await fetch(`${API_BASE}/bots/${botId}`);
      if (!res.ok) throw new Error(await handleError(res));
      const data = (await res.json()) as { bot: Bot; members: BotUser[] };
      const members = data.members || [];
      set({
        membersByBotId: { ...get().membersByBotId, [botId]: members },
      });
      const channel = data.bot?.channelSettings.feishu;
      if (mode === 'local' || !channel?.enabled || !channel.appId || !members.some(m => m.channelKey === 'feishu')) return;
      // Show local members immediately. A delayed profile refresh must not undo role edits or removals.
      const sync = await fetch(`${API_BASE}/bots/${botId}/feishu/members`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appId: channel.appId, refresh: mode === 'refresh' }),
      });
      if (!sync.ok) return;
      const updated = (await sync.json() as { members?: BotUser[] }).members;
      if (updated && get().membersByBotId[botId] === members) {
        set({ membersByBotId: { ...get().membersByBotId, [botId]: updated } });
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  addMember: async (botId, input) => {
    set({ isSaving: true, error: null });
    try {
      const res = await fetch(`${API_BASE}/bots/${botId}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!res.ok) throw new Error(await handleError(res));
      const data = (await res.json()) as { member: BotUser };
      const current = get().membersByBotId[botId] || [];
      set({
        membersByBotId: { ...get().membersByBotId, [botId]: [...current, data.member] },
        isSaving: false,
      });
      return data.member;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isSaving: false });
      return null;
    }
  },

  setMemberRole: async (botId, channel, channelUserId, role) => {
    set({ isSaving: true, error: null });
    try {
      const res = await fetch(
        `${API_BASE}/bots/${botId}/members/${encodeURIComponent(channelUserId)}/role?channel=${channel}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role }),
        },
      );
      if (!res.ok) throw new Error(await handleError(res));
      const current = get().membersByBotId[botId] || [];
      set({
        membersByBotId: {
          ...get().membersByBotId,
          [botId]: current.map((m) =>
            m.channelKey === channel && m.channelUserId === channelUserId ? { ...m, roleKey: role } : m,
          ),
        },
        isSaving: false,
      });
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isSaving: false });
      return false;
    }
  },

  transferOwnership: async (botId, channel, newOwnerChannelUserId) => {
    set({ isSaving: true, error: null });
    try {
      const res = await fetch(
        `${API_BASE}/bots/${botId}/members/${encodeURIComponent(newOwnerChannelUserId)}/transfer-ownership?channel=${channel}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' } },
      );
      if (!res.ok) throw new Error(await handleError(res));
      // The endpoint returns the refreshed member list; trust it over an optimistic
      // local rewrite so the new owner and the demoted prior owner are both correct.
      const data = (await res.json()) as { members: BotUser[] };
      set({
        membersByBotId: { ...get().membersByBotId, [botId]: data.members },
        isSaving: false,
      });
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isSaving: false });
      return false;
    }
  },

  removeMember: async (botId, channel, channelUserId) => {
    set({ isSaving: true, error: null });
    try {
      const res = await fetch(
        `${API_BASE}/bots/${botId}/members/${encodeURIComponent(channelUserId)}?channel=${channel}`,
        { method: 'DELETE' },
      );
      if (!res.ok) throw new Error(await handleError(res));
      const current = get().membersByBotId[botId] || [];
      set({
        membersByBotId: {
          ...get().membersByBotId,
          [botId]: current.filter(
            (m) => !(m.channelKey === channel && m.channelUserId === channelUserId),
          ),
        },
        isSaving: false,
      });
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isSaving: false });
      return false;
    }
  },

  resolvePendingMembers: async (botId) => {
    set({ isSaving: true, error: null });
    try {
      const res = await fetch(`${API_BASE}/bots/${botId}/members/resolve-pending`, { method: 'POST' });
      if (!res.ok) throw new Error(await handleError(res));
      const data = (await res.json()) as { resolved: number; failed: number };
      await get().fetchMembers(botId, 'local');
      set({ isSaving: false });
      return data;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isSaving: false });
      return null;
    }
  },

  setMemberPlaintext: async (botId, channel, channelUserId, plaintextUserId) => {
    set({ isSaving: true, error: null });
    try {
      const res = await fetch(
        `${API_BASE}/bots/${botId}/members/${encodeURIComponent(channelUserId)}/plaintext?channel=${channel}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ plaintextUserId: plaintextUserId.trim() }),
        },
      );
      if (!res.ok) throw new Error(await handleError(res));
      const data = (await res.json()) as { member: BotUser };
      const current = get().membersByBotId[botId] || [];
      set({
        membersByBotId: {
          ...get().membersByBotId,
          [botId]: current.map((m) =>
            m.channelKey === channel && m.channelUserId === channelUserId ? data.member : m,
          ),
        },
        isSaving: false,
      });
      return data.member;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isSaving: false });
      return null;
    }
  },

  refreshMembers: async (botId) => {
    set({ isLoading: true, error: null });
    try {
      await get().fetchMembers(botId, 'refresh');
    } finally {
      set({ isLoading: false });
    }
  },

  fetchStatus: async (botId) => {
    try {
      const res = await fetch(`${API_BASE}/bots/${botId}/status`);
      if (!res.ok) return null;
      const data = (await res.json()) as BotChannelStatuses;
      // Skip the store write when nothing changed — an unconditional set would
      // re-render every store subscriber on each poll tick.
      const current = get().channelStatusByBotId[botId];
      if (!current || !channelStatusesEqual(current, data)) {
        set({
          channelStatusByBotId: { ...get().channelStatusByBotId, [botId]: data },
        });
      }
      return data;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  reconnectChannel: async (botId, channelKey) => {
    try {
      const res = await fetch(`${API_BASE}/bots/${botId}/channels/${channelKey}/reconnect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = (await res.json()) as BotChannelStatuses & { error?: string };
      if (!res.ok) {
        const message = data.error || i18next.t('common:requestFailed', 'Request failed');
        set({ error: message });
        return { ok: false, error: message };
      }
      set({
        channelStatusByBotId: { ...get().channelStatusByBotId, [botId]: data },
      });
      return { ok: true, statuses: data };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ error: message });
      return { ok: false, error: message };
    }
  },

  fetchChannelCredentials: async (botId, channelKey) => {
    try {
      const res = await fetch(`${API_BASE}/bots/${botId}/channels/${channelKey}/credentials`);
      if (!res.ok) {
        set({ error: await handleError(res) });
        return null;
      }
      const data = (await res.json()) as { credentials: WeComChannelConfig | FeishuChannelConfig };
      return data.credentials;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  runMigration: async (dryRun = false) => {
    set({ isSaving: true, error: null, migrationResult: null });
    try {
      const res = await fetch(`${API_BASE}/bots/migrate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun }),
      });
      if (!res.ok) throw new Error(await handleError(res));
      const data = (await res.json()) as { result: MigrationResult };
      set({ migrationResult: data.result, isSaving: false });
      if (!dryRun) {
        await get().fetchBots();
      }
      return data.result;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isSaving: false });
      return null;
    }
  },

  clearError: () => set({ error: null }),
}));
