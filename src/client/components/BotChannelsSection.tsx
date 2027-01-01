import { useTranslation } from 'react-i18next';
import { Loader2, RefreshCw, QrCode } from 'lucide-react';
import type { Bot } from '../stores/bot-store';
import { type BotFormData, botToForm } from './bot-form-utils';
import WecomAccess from './WecomAccess';
import WecomProfileGuide from './WecomProfileGuide';
import WecomBotName from './WecomBotName';
import FeishuAccessPanel from './FeishuAccessPanel';
import type { FeishuIdentity } from '../hooks/use-feishu-identity';
import type { WecomIdentity } from '../hooks/use-wecom-identity';
import { WECOM_CLI_SERVICES } from '@comate/api-contracts';
import SecretInput from './SecretInput';
import {
  CHANNEL_STATUS_DOT,
  type ChannelStatus,
} from '../hooks/use-channel-statuses';

interface BotChannelsSectionProps {
  form: BotFormData;
  onUpdate: (patch: Partial<BotFormData>) => void;
  originalBot?: Bot | null;
  nameSync?: WecomIdentity;
  onScan?: () => void;
  onScanFeishu?: () => void;
  feishuIdentity?: FeishuIdentity;
  justScannedFeishu?: boolean;
  scanDisabled?: boolean;
  justScanned?: boolean;
  channelStatus?: { wecom: ChannelStatus; feishu: ChannelStatus; errors?: { wecom?: string; feishu?: string } };
  pendingActions?: Record<'wecom' | 'feishu', 'connect' | 'disconnect' | null>;
  onReconnect?: (channelKey: 'wecom' | 'feishu') => void;
  onRevealCredential?: (fieldKey: string) => Promise<string | undefined>;
  revealedCredentials?: Record<string, string>;
  /**
   * Remounts the secret inputs when it changes (bot switch, save, discard), so
   * their local visibility/edited state does not leak across form resets.
   */
  secretsResetKey?: string;
}

function getChannelLabel(
  channel: 'wecom' | 'feishu',
  status: ChannelStatus,
  t: (key: string) => string,
): string {
  const suffix: Record<ChannelStatus, string> = {
    connected: 'Connected',
    disconnected: 'Disconnected',
    error: 'Error',
    not_configured: 'NotConfigured',
    connecting: 'Connecting',
  };
  const key = channel === 'wecom' ? `wecomStatus${suffix[status]}` : `feishuStatus${suffix[status]}`;
  return t(`bots.${key}`);
}

function isChannelDirty(
  form: BotFormData,
  originalBot: Bot | null | undefined,
  channel: 'wecom' | 'feishu',
): boolean {
  if (!originalBot) return false;
  const snapshot = botToForm(originalBot);
  if (channel === 'wecom') {
    return (
      form.wecomEnabled !== snapshot.wecomEnabled ||
      form.wecomBotId !== snapshot.wecomBotId ||
      form.wecomBotSecret !== snapshot.wecomBotSecret ||
      form.wecomCorpId !== snapshot.wecomCorpId ||
      form.wecomCorpSecret !== snapshot.wecomCorpSecret
    );
  }
  return (
    form.feishuEnabled !== snapshot.feishuEnabled ||
    form.feishuAppId !== snapshot.feishuAppId ||
    form.feishuAppSecret !== snapshot.feishuAppSecret ||
    form.feishuServerUrl !== snapshot.feishuServerUrl ||
    form.feishuBotName !== snapshot.feishuBotName ||
    form.feishuEncryptKey !== snapshot.feishuEncryptKey ||
    form.feishuVerificationToken !== snapshot.feishuVerificationToken
  );
}

interface ToggleProps {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}

function Toggle({ checked, onChange, label }: ToggleProps) {
  return (
    <div className="flex items-center justify-between">
      <label className="text-xs font-medium text-text-secondary">{label}</label>
      <button
        type="button"
        onClick={() => onChange(!checked)}
        aria-label={label}
        title={label}
        className={`relative w-9 h-5 rounded-full transition-colors ${
          checked ? 'bg-accent' : 'bg-border'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}

interface ChannelCardProps {
  channel: 'wecom' | 'feishu';
  title: string;
  enabled: boolean;
  status: ChannelStatus;
  pending?: 'connect' | 'disconnect' | null;
  errorMessage?: string;
  dirty: boolean;
  toggleLabel: string;
  onToggle: (value: boolean) => void;
  onReconnect?: (channelKey: 'wecom' | 'feishu') => void;
  children: React.ReactNode;
}

function ChannelCard({
  channel,
  title,
  enabled,
  status,
  pending,
  errorMessage,
  dirty,
  toggleLabel,
  onToggle,
  onReconnect,
  children,
}: ChannelCardProps) {
  const { t } = useTranslation('settings');
  const canReconnect =
    enabled &&
    !dirty &&
    (status === 'disconnected' || (channel === 'feishu' && status === 'error')) &&
    !pending &&
    !!onReconnect;

  const statusLabel = pending
    ? t(`bots.${pending === 'connect' ? 'channelReconnecting' : 'channelDisconnecting'}`)
    : getChannelLabel(channel, status, t);

  return (
    <div className="border border-border rounded-lg p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 className="text-xs font-medium text-text-secondary">{title}</h4>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`flex items-center gap-1.5 text-xs ${enabled ? 'text-text-secondary' : 'text-text-tertiary opacity-60'}`}
            role="status"
            aria-live="polite"
            aria-atomic="true"
            aria-describedby={errorMessage ? `${channel}-error` : undefined}
          >
            <span
              className={`w-2 h-2 rounded-full flex-shrink-0 ${
                pending ? 'bg-agent animate-pulse' : CHANNEL_STATUS_DOT[status]
              }`}
              aria-hidden="true"
            />
            {pending && (
              <Loader2 className="w-3 h-3 animate-spin text-text-tertiary" aria-hidden="true" />
            )}
            <span>
              {statusLabel}
              {!enabled && !pending && ` ${t('bots.channelStatusDisabled')}`}
            </span>
          </span>
          {canReconnect && (
            <button
              type="button"
              onClick={() => onReconnect?.(channel)}
              className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-text-secondary hover:text-text-primary bg-surface-hover hover:bg-surface-active rounded-md transition-colors"
            >
              <RefreshCw className="w-3 h-3" />
              {t('bots.reconnectButton')}
            </button>
          )}
        </div>
      </div>

      {errorMessage && (
        <p
          id={`${channel}-error`}
          className="break-words text-[11px] text-warning"
        >
          {errorMessage}
        </p>
      )}

      <Toggle label={toggleLabel} checked={enabled} onChange={onToggle} />

      {children}
    </div>
  );
}

export default function BotChannelsSection({
  form,
  onUpdate,
  originalBot,
  nameSync,
  onScan,
  onScanFeishu,
  feishuIdentity,
  justScannedFeishu,
  scanDisabled,
  justScanned,
  channelStatus,
  pendingActions,
  onReconnect,
  onRevealCredential,
  revealedCredentials,
  secretsResetKey,
}: BotChannelsSectionProps) {
  const { t } = useTranslation('settings');
  const getOriginal = (fieldKey: string, channelValue: string | true | undefined) =>
    revealedCredentials?.[fieldKey] ?? channelValue;
  const secretKey = (id: string) => (secretsResetKey ? `${secretsResetKey}-${id}` : undefined);
  const savedWecom = originalBot?.channelSettings.wecom;
  const savedFeishu = originalBot?.channelSettings.feishu;
  const feishuDirty = isChannelDirty(form, originalBot, 'feishu');
  const official = !savedFeishu?.serverUrl ||
    ['https://open.feishu.cn', 'https://open.larksuite.com'].includes(savedFeishu.serverUrl);
  const sameBot = savedWecom?.botId === form.wecomBotId.trim();
  const appsDisabled = form.wecomDisabledServices?.length === WECOM_CLI_SERVICES.length;
  const savedAppsDisabled = savedWecom?.disabledServices?.length === WECOM_CLI_SERVICES.length;

  return (
    <div className="space-y-6">
      <ChannelCard
        channel="wecom"
        title={t('bots.channelWecom')}
        enabled={form.wecomEnabled}
        status={channelStatus?.wecom ?? 'not_configured'}
        pending={pendingActions?.wecom}
        errorMessage={channelStatus?.errors?.wecom}
        dirty={isChannelDirty(form, originalBot, 'wecom')}
        toggleLabel={t('bots.wecomEnable')}
        onToggle={(value) => onUpdate({ wecomEnabled: value })}
        onReconnect={onReconnect}
      >
        {onScan && !originalBot?.channelSettings.wecom?.botId && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onScan} disabled={scanDisabled} className="desk-btn disabled:opacity-50">
              <QrCode className="size-3.5" />
              {t('bots.scan.connect')}
            </button>
            <span className="text-[11px] text-text-tertiary">
              {scanDisabled ? t('bots.scan.saveFirst') : !form.wecomEnabled && t('bots.scan.manual')}
            </span>
          </div>
        )}
        {form.wecomEnabled && <WecomBotName name={form.name} sync={sameBot ? nameSync : undefined} />}
        {form.wecomEnabled && (
          <WecomProfileGuide
            key={`${originalBot?.id}:${savedWecom?.botId}`}
            wecomId={sameBot ? savedWecom?.botId : undefined}
            suggestedName={sameBot ? form.name : ''}
            justScanned={justScanned}
            appAccess={!appsDisabled ? 'enabled' : savedAppsDisabled ? 'disabled' : 'pending'}
            onDisableApps={() => onUpdate({ wecomDisabledServices: [...WECOM_CLI_SERVICES] })}
          />
        )}
        {form.wecomEnabled && (
          <WecomAccess
            key={secretsResetKey}
            nameSync={nameSync}
            justScanned={justScanned}
            botId={savedWecom?.enabled && !isChannelDirty(form, originalBot, 'wecom') ? originalBot?.id : undefined}
            disabled={form.wecomDisabledServices ?? []}
            savedDisabled={savedWecom?.disabledServices}
            onChange={wecomDisabledServices => onUpdate({ wecomDisabledServices })}
          />
        )}
        {form.wecomEnabled && (
          <div className="space-y-3 pl-1 border-l-2 border-border/50">
            <label className="block text-[11px] font-medium text-text-tertiary">
              {t('bots.wecomBotId')} *
              <input
                value={form.wecomBotId}
                onChange={(e) => onUpdate({ wecomBotId: e.target.value })}
                placeholder={t('bots.wecomBotIdPlaceholder')}
                className="mt-1 w-full px-3 py-2 text-sm bg-bg border border-border rounded-lg focus:outline-none focus:border-accent text-text-primary placeholder:text-text-tertiary"
              />
            </label>
            <SecretInput
              key={secretKey('wecomBotSecret')}
              id="wecomBotSecret"
              label={`${t('bots.wecomBotSecret')}${savedWecom?.botSecret ? '' : ' *'}`}
              value={form.wecomBotSecret}
              placeholder={t('bots.wecomBotSecretPlaceholder')}
              original={getOriginal('wecomBotSecret', originalBot?.channelSettings.wecom?.botSecret)}
              onChange={(value) => onUpdate({ wecomBotSecret: value })}
              onReveal={onRevealCredential ? () => onRevealCredential('wecomBotSecret') : undefined}
            />
            <div className="bot-channel-fields grid gap-3">
              <div>
                <label className="block text-[11px] font-medium text-text-tertiary mb-1">
                  {t('bots.wecomCorpId')}
                </label>
                <input
                  value={form.wecomCorpId}
                  onChange={(e) => onUpdate({ wecomCorpId: e.target.value })}
                  placeholder={t('bots.wecomCorpIdPlaceholder')}
                  className="w-full px-3 py-2 text-sm bg-bg border border-border rounded-lg focus:outline-none focus:border-accent text-text-primary placeholder:text-text-tertiary"
                />
              </div>
              <SecretInput
                key={secretKey('wecomCorpSecret')}
                id="wecomCorpSecret"
                label={t('bots.wecomCorpSecret')}
                value={form.wecomCorpSecret}
                placeholder={t('bots.wecomCorpSecretPlaceholder')}
                original={getOriginal('wecomCorpSecret', originalBot?.channelSettings.wecom?.corpSecret)}
                onChange={(value) => onUpdate({ wecomCorpSecret: value })}
                onReveal={onRevealCredential ? () => onRevealCredential('wecomCorpSecret') : undefined}
              />
            </div>
          </div>
        )}
      </ChannelCard>

      <ChannelCard
        channel="feishu"
        title={t('bots.channelFeishu')}
        enabled={form.feishuEnabled}
        status={channelStatus?.feishu ?? 'not_configured'}
        pending={pendingActions?.feishu}
        errorMessage={channelStatus?.errors?.feishu}
        dirty={feishuDirty}
        toggleLabel={t('bots.feishuEnable')}
        onToggle={(value) => onUpdate({ feishuEnabled: value })}
        onReconnect={onReconnect}
      >
        {onScanFeishu && !savedFeishu?.appId && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onScanFeishu} disabled={scanDisabled} className="desk-btn disabled:opacity-50">
              <QrCode className="size-3.5" />{t('bots.fs.connect')}
            </button>
            <span className="text-[11px] text-text-tertiary">
              {scanDisabled ? t('bots.scan.saveFirst') : !form.feishuEnabled && t('bots.fs.manual')}
            </span>
          </div>
        )}
        {form.feishuEnabled && feishuIdentity && !feishuDirty && (
          <FeishuAccessPanel key={secretsResetKey}
            identity={feishuIdentity} scanned={!!savedFeishu?.scanned}
            justScanned={!!justScannedFeishu} autoMenu={!!form.feishuAutoMenu}
            onAutoMenu={feishuAutoMenu => onUpdate({ feishuAutoMenu })}
            onAuthorize={official ? onScanFeishu : undefined} disabled={scanDisabled} />
        )}
        {form.feishuEnabled && (
          <details open={!savedFeishu?.scanned}>
            <summary className="mb-3 cursor-pointer text-xs font-medium text-text-secondary">{t('bots.fs.credentials')}</summary>
          <div className="space-y-3 pl-1 border-l-2 border-border/50">
            <div className="bot-channel-fields grid gap-3">
              <div>
                <label className="block text-[11px] font-medium text-text-tertiary mb-1">
                  {t('bots.feishuAppId')} *
                </label>
                <input
                  value={form.feishuAppId}
                  onChange={(e) => onUpdate({ feishuAppId: e.target.value })}
                  placeholder={t('bots.feishuAppIdPlaceholder')}
                  className="w-full px-3 py-2 text-sm bg-bg border border-border rounded-lg focus:outline-none focus:border-accent text-text-primary placeholder:text-text-tertiary"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-text-tertiary mb-1">
                  {t('bots.feishuBotName')}
                </label>
                <input
                  value={form.feishuBotName}
                  readOnly={!!savedFeishu?.scanned && !feishuDirty}
                  onChange={(e) => onUpdate({ feishuBotName: e.target.value })}
                  placeholder={t('bots.feishuBotNamePlaceholder')}
                  className="w-full px-3 py-2 text-sm bg-bg border border-border rounded-lg focus:outline-none focus:border-accent text-text-primary placeholder:text-text-tertiary"
                />
              </div>
            </div>
            <div>
              <label
                htmlFor="feishuServerUrl"
                className="block text-[11px] font-medium text-text-tertiary mb-1"
              >
                {t('bots.feishuServerUrl')}
              </label>
              <input
                id="feishuServerUrl"
                type="url"
                inputMode="url"
                value={form.feishuServerUrl}
                onChange={(e) => onUpdate({ feishuServerUrl: e.target.value })}
                placeholder={t('bots.feishuServerUrlPlaceholder')}
                aria-describedby="feishuServerUrlHint"
                className="w-full px-3 py-2 text-sm bg-bg border border-border rounded-lg focus:outline-none focus:border-accent text-text-primary placeholder:text-text-tertiary"
              />
              <p id="feishuServerUrlHint" className="mt-1 text-[10px] text-text-tertiary">
                {t('bots.feishuServerUrlHint')}
              </p>
            </div>
            <SecretInput
              key={secretKey('feishuAppSecret')}
              id="feishuAppSecret"
              label={`${t('bots.feishuAppSecret')}${savedFeishu?.appSecret ? '' : ' *'}`}
              value={form.feishuAppSecret}
              placeholder={t('bots.feishuAppSecretPlaceholder')}
              original={getOriginal('feishuAppSecret', originalBot?.channelSettings.feishu?.appSecret)}
              onChange={(value) => onUpdate({ feishuAppSecret: value })}
              onReveal={onRevealCredential ? () => onRevealCredential('feishuAppSecret') : undefined}
            />
            <div className="bot-channel-fields grid gap-3">
              <SecretInput
                key={secretKey('feishuEncryptKey')}
                id="feishuEncryptKey"
                label={t('bots.feishuEncryptKey')}
                value={form.feishuEncryptKey}
                placeholder={t('bots.feishuEncryptKeyPlaceholder')}
                original={getOriginal('feishuEncryptKey', originalBot?.channelSettings.feishu?.encryptKey)}
                onChange={(value) => onUpdate({ feishuEncryptKey: value })}
                onReveal={onRevealCredential ? () => onRevealCredential('feishuEncryptKey') : undefined}
              />
              <SecretInput
                key={secretKey('feishuVerificationToken')}
                id="feishuVerificationToken"
                label={t('bots.feishuVerificationToken')}
                value={form.feishuVerificationToken}
                placeholder={t('bots.feishuVerificationTokenPlaceholder')}
                original={getOriginal('feishuVerificationToken', originalBot?.channelSettings.feishu?.verificationToken)}
                onChange={(value) => onUpdate({ feishuVerificationToken: value })}
                onReveal={onRevealCredential ? () => onRevealCredential('feishuVerificationToken') : undefined}
              />
            </div>
          </div>
          </details>
        )}
      </ChannelCard>
    </div>
  );
}
