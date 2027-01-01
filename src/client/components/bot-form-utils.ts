import type { Bot, CreateBotInput, UpdateBotInput } from '../stores/bot-store';
import type { TFunction } from 'i18next';
import type { WecomCliService } from '@comate/api-contracts';

export interface BotFormData {
  name: string;
  activeWorkspaceId: string;
  wecomEnabled: boolean;
  wecomDisabledServices?: WecomCliService[];
  wecomBotId: string;
  wecomBotSecret: string;
  wecomCorpId: string;
  wecomCorpSecret: string;
  feishuEnabled: boolean;
  feishuAutoMenu?: boolean;
  feishuAppId: string;
  feishuAppSecret: string;
  feishuEncryptKey: string;
  feishuVerificationToken: string;
  feishuServerUrl: string;
  feishuBotName: string;
}

export function emptyForm(): BotFormData {
  return {
    name: '',
    activeWorkspaceId: '',
    wecomEnabled: false,
    wecomBotId: '',
    wecomBotSecret: '',
    wecomCorpId: '',
    wecomCorpSecret: '',
    feishuEnabled: false,
    feishuAppId: '',
    feishuAppSecret: '',
    feishuEncryptKey: '',
    feishuVerificationToken: '',
    feishuServerUrl: '',
    feishuBotName: '',
  };
}

export function botToForm(bot: Bot): BotFormData {
  const wecom = bot.channelSettings.wecom;
  const feishu = bot.channelSettings.feishu;
  return {
    name: bot.name,
    activeWorkspaceId: bot.activeWorkspaceId || '',
    wecomEnabled: !!wecom?.enabled,
    wecomDisabledServices: wecom?.disabledServices ?? [],
    wecomBotId: typeof wecom?.botId === 'string' ? wecom.botId : '',
    wecomBotSecret: typeof wecom?.botSecret === 'string' ? wecom.botSecret : '',
    wecomCorpId: typeof wecom?.corpId === 'string' ? wecom.corpId : '',
    wecomCorpSecret: typeof wecom?.corpSecret === 'string' ? wecom.corpSecret : '',
    feishuEnabled: !!feishu?.enabled,
    feishuAutoMenu: !!feishu?.autoMenu,
    feishuAppId: typeof feishu?.appId === 'string' ? feishu.appId : '',
    feishuAppSecret: typeof feishu?.appSecret === 'string' ? feishu.appSecret : '',
    feishuEncryptKey: typeof feishu?.encryptKey === 'string' ? feishu.encryptKey : '',
    feishuVerificationToken: typeof feishu?.verificationToken === 'string' ? feishu.verificationToken : '',
    feishuServerUrl: typeof feishu?.serverUrl === 'string' ? feishu.serverUrl : '',
    feishuBotName: typeof feishu?.botName === 'string' ? feishu.botName : '',
  };
}

export function isSecretSet(value: string | true | undefined): boolean {
  return value === true || (typeof value === 'string' && value.length > 0);
}

export function buildSecretValue(
  current: string,
  original: string | true | undefined,
): string | true | undefined {
  if (current.length > 0) return current;
  if (isSecretSet(original)) return true;
  return undefined;
}

export function buildCreateBotInput(form: BotFormData): CreateBotInput {
  const channelSettings: CreateBotInput['channelSettings'] = {};

  if (form.wecomEnabled) {
    channelSettings.wecom = {
      enabled: true,
      disabledServices: form.wecomDisabledServices,
      botId: form.wecomBotId.trim(),
      corpId: form.wecomCorpId.trim() || undefined,
    };
    channelSettings.wecom.botSecret = buildSecretValue(
      form.wecomBotSecret,
      undefined,
    );
    channelSettings.wecom.corpSecret = buildSecretValue(
      form.wecomCorpSecret,
      undefined,
    );
  }

  if (form.feishuEnabled) {
    channelSettings.feishu = {
      enabled: true,
      autoMenu: form.feishuAutoMenu,
      appId: form.feishuAppId.trim(),
      serverUrl: form.feishuServerUrl.trim() || undefined,
      botName: form.feishuBotName.trim() || undefined,
    };
    channelSettings.feishu.appSecret = buildSecretValue(
      form.feishuAppSecret,
      undefined,
    );
    channelSettings.feishu.encryptKey = buildSecretValue(
      form.feishuEncryptKey,
      undefined,
    );
    channelSettings.feishu.verificationToken = buildSecretValue(
      form.feishuVerificationToken,
      undefined,
    );
  }

  return {
    // The create API requires a name before the saved credentials can be used.
    name: form.wecomEnabled ? 'WeCom · ' + form.wecomBotId.trim().slice(-6) : form.name.trim(),
    activeWorkspaceId: form.activeWorkspaceId || undefined,
    channelSettings,
  };
}

export function buildUpdateBotInput(
  form: BotFormData,
  original: Bot | null | undefined,
): UpdateBotInput {
  const channelSettings: UpdateBotInput['channelSettings'] = {};

  if (form.wecomEnabled) {
    channelSettings.wecom = {
      enabled: true,
      disabledServices: form.wecomDisabledServices,
      botId: form.wecomBotId.trim(),
      corpId: form.wecomCorpId.trim() || undefined,
    };
    channelSettings.wecom.botSecret = buildSecretValue(
      form.wecomBotSecret,
      original?.channelSettings.wecom?.botSecret,
    );
    channelSettings.wecom.corpSecret = buildSecretValue(
      form.wecomCorpSecret,
      original?.channelSettings.wecom?.corpSecret,
    );
  } else if (original?.channelSettings.wecom?.enabled) {
    channelSettings.wecom = {
      enabled: false,
      disabledServices: form.wecomDisabledServices,
      botId: original.channelSettings.wecom.botId,
      corpId: original.channelSettings.wecom.corpId,
      botSecret: buildSecretValue(form.wecomBotSecret, original.channelSettings.wecom.botSecret),
      corpSecret: buildSecretValue(form.wecomCorpSecret, original.channelSettings.wecom.corpSecret),
    };
  }

  if (form.feishuEnabled) {
    channelSettings.feishu = {
      enabled: true,
      autoMenu: form.feishuAutoMenu,
      appId: form.feishuAppId.trim(),
      serverUrl: form.feishuServerUrl.trim() || undefined,
      botName: form.feishuBotName.trim() || undefined,
    };
    channelSettings.feishu.appSecret = buildSecretValue(
      form.feishuAppSecret,
      original?.channelSettings.feishu?.appSecret,
    );
    channelSettings.feishu.encryptKey = buildSecretValue(
      form.feishuEncryptKey,
      original?.channelSettings.feishu?.encryptKey,
    );
    channelSettings.feishu.verificationToken = buildSecretValue(
      form.feishuVerificationToken,
      original?.channelSettings.feishu?.verificationToken,
    );
  } else if (original?.channelSettings.feishu?.enabled) {
    channelSettings.feishu = {
      enabled: false,
      appId: original.channelSettings.feishu.appId,
      serverUrl: original.channelSettings.feishu.serverUrl,
      botName: original.channelSettings.feishu.botName,
      appSecret: buildSecretValue(form.feishuAppSecret, original.channelSettings.feishu.appSecret),
      encryptKey: buildSecretValue(form.feishuEncryptKey, original.channelSettings.feishu.encryptKey),
      verificationToken: buildSecretValue(form.feishuVerificationToken, original.channelSettings.feishu.verificationToken),
    };
  }

  return {
    // A settings save must not race a background rename with a stale draft.
    ...(!form.wecomEnabled && !(form.feishuEnabled && original?.channelSettings.feishu?.scanned) && { name: form.name.trim() }),
    activeWorkspaceId: form.activeWorkspaceId || null,
    channelSettings,
  };
}

export function validateBotForm(
  form: BotFormData,
  isEditing: boolean,
  t: TFunction,
): string | null {
  if (!form.wecomEnabled && !form.name.trim()) {
    return t('bots.nameRequired');
  }

  if (form.wecomEnabled && !form.wecomBotId.trim()) {
    return t('bots.wecomBotIdRequired');
  }
  if (form.wecomEnabled && !isEditing && !form.wecomBotSecret.trim()) {
    return t('bots.wecomBotSecretRequired');
  }
  if (form.feishuEnabled && !form.feishuAppId.trim()) {
    return t('bots.feishuAppIdRequired');
  }
  if (form.feishuEnabled && !isEditing && !form.feishuAppSecret.trim()) {
    return t('bots.feishuAppSecretRequired');
  }
  if (form.feishuEnabled && !isValidFeishuServerUrl(form.feishuServerUrl)) {
    return t('bots.feishuServerUrlInvalid');
  }

  return null;
}

function isValidFeishuServerUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;

  try {
    const url = new URL(trimmed);
    return (
      url.protocol === 'https:'
      && url.username === ''
      && url.password === ''
      && url.search === ''
      && url.hash === ''
      && url.pathname === '/'
    );
  } catch {
    return false;
  }
}
