/** Scopes and callbacks understood by Comate. QR callers cannot add arbitrary permissions. */
export const FEISHU_SCOPES = {
  receive: 'im:message.p2p_msg:readonly',
  send: 'im:message:send_as_bot',
  cards: 'cardkit:card:write',
  menuRead: 'application:bot.menu:readonly',
  menuWrite: 'application:bot.menu:write',
  contacts: 'contact:user.basic_profile:readonly',
  directory: 'directory:employee:read',
  profile: 'directory:employee.base.base:read',
  departments: 'directory:employee.base.department:read',
  departmentNames: 'directory:department.name:read',
  titles: 'directory:employee.work.job_title:read',
  titleNames: 'directory:job_title.base:read',
  appInfo: 'application:application:self_manage',
} as const;
export const FEISHU_REQUIRED = ['receive', 'send', 'cards'] as const;
export const FEISHU_MENU_SCOPES = ['menuRead', 'menuWrite'] as const;
export const FEISHU_OPTIONAL = ['contacts', 'profile', 'organization', 'appInfo'] as const;
export type FeishuOption = typeof FEISHU_OPTIONAL[number];
export const FEISHU_OPTION_SCOPES = {
  contacts: ['contacts'],
  profile: ['directory', 'profile'],
  organization: ['contacts', 'directory', 'departments', 'departmentNames', 'titles', 'titleNames'],
  appInfo: ['appInfo'],
} as const satisfies Record<FeishuOption, readonly (keyof typeof FEISHU_SCOPES)[]>;

/** Presentation only. These fields never identify a member or authorize a session. */
export interface FeishuMemberProfile {
  displayName: string;
  alternateNames?: string[];
  avatarUrl?: string;
  department?: string;
  jobTitle?: string;
  syncedAt: number;
}
export const FEISHU_MENU_KEYS = ['new', 'resume', 'stop', 'status', 'workspace'] as const;
export type FeishuMenuKey = typeof FEISHU_MENU_KEYS[number];

export interface FeishuAccess {
  botName?: string;
  openId?: string;
  avatarUrl?: string;
  active?: boolean;
  appOwner?: string;
  description?: string;
  /** null means the tenant grant query failed, not that there are no grants. */
  scopes: Array<{ name: string; granted: boolean; type: 'user' | 'tenant' }> | null;
}
export interface FeishuMenu {
  items: Array<{ name: string; key?: string }>;
}
