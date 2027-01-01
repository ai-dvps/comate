import type { BotChannelKey, BotRoleKey } from './bot.js';
import type { FeishuMemberProfile } from '@comate/api-contracts';

export interface BotUser {
  id: string;
  botId: string;
  channelId: string;
  channelKey: BotChannelKey;
  roleId: string;
  channelUserId: string;
  plaintextUserId: string | null;
  displayName?: string;
  feishuProfile?: FeishuMemberProfile;
  createdAt: string;
  updatedAt: string;
  /** Derived from the linked role row for backward-compatible checks. */
  roleKey: BotRoleKey;
  /** A profile name or an explicit ID mapping is available. */
  resolutionStatus: 'resolved' | 'pending';
}

export interface CreateBotUserInput {
  botId: string;
  channelId: string;
  roleId: string;
  channelUserId: string;
  plaintextUserId?: string | null;
}

export interface UpdateBotUserInput {
  roleId?: string;
  plaintextUserId?: string | null;
  feishuProfile?: FeishuMemberProfile;
}

export interface UserSession {
  id: string;
  workspaceId: string;
  sessionId: string;
  userId: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateUserSessionInput {
  workspaceId: string;
  sessionId: string;
  userId: string;
  isActive?: boolean;
}
