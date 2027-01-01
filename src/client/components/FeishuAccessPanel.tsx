import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, ChevronDown, ListChecks, QrCode, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  FEISHU_MENU_KEYS, FEISHU_MENU_SCOPES, FEISHU_OPTION_SCOPES, FEISHU_REQUIRED, FEISHU_SCOPES,
  type FeishuMenu, type FeishuMenuKey,
} from '@comate/api-contracts';
import { useBotStore, type BotUser } from '../stores/bot-store';
import { feishuRequest, type FeishuIdentity } from '../hooks/use-feishu-identity';

const button = 'rounded-lg border border-border px-3 py-2 font-medium text-text-primary hover:bg-surface-hover disabled:opacity-50';
const primary = 'rounded-lg bg-accent px-3 py-2 font-medium text-accent-foreground disabled:opacity-50';
const field = 'min-w-0 w-full rounded-lg border border-border bg-bg px-2 py-2 text-text-primary';
const summary = 'flex cursor-pointer list-none items-center gap-2 py-3 font-medium text-text-primary';
const memberName = (member: BotUser) => member.displayName || member.plaintextUserId || member.channelUserId;

function Owner({ id, members, scannerRequired, appOwner }: {
  id: string; members: BotUser[]; scannerRequired: boolean; appOwner?: string;
}) {
  const { t } = useTranslation('settings', { keyPrefix: 'bots.fs' });
  const { addMember, setMemberRole, fetchMembers } = useBotStore();
  const [openId, setOpenId] = useState('');
  const [pending, setPending] = useState(false);
  const owner = members.find(m => m.roleKey === 'owner');
  async function bind() {
    const user = openId.trim();
    setPending(true);
    try {
      if (members.some(m => m.channelUserId === user)) {
        await setMemberRole(id, 'feishu', user, 'owner');
      } else {
        await addMember(id, { channel: 'feishu', channelUserId: user, role: 'owner' });
      }
      await fetchMembers(id);
    } finally { setPending(false); }
  }
  return (
    <div className="space-y-2 pb-3">
      <p className="break-all"><span className="font-medium text-text-primary">{t('ownerLabel')}</span> · {owner ? memberName(owner) : t('unbound')}</p>
      {appOwner && <p className="break-all text-[11px]">{t('appOwner')} · {appOwner}</p>}
      {!owner && <>
        <p className="text-[11px] text-warning">{t(scannerRequired ? 'noScanner' : 'manualOwner')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <input value={openId} className={field + ' flex-1 basis-40'} placeholder="ou_…" aria-label={t('ownerId')}
            list="feishu-owner-options" onChange={e => setOpenId(e.target.value)} />
          <datalist id="feishu-owner-options">
            {appOwner && <option value={appOwner}>{t('appOwner')}</option>}
            {members.map(m => <option key={m.id} value={m.channelUserId}>{memberName(m)}</option>)}
          </datalist>
          <button type="button" className={button} onClick={() => void bind()}
            disabled={pending || !/^ou_[\w-]+$/.test(openId.trim())}>{t('bind')}</button>
        </div>
      </>}
    </div>
  );
}

function Permissions({ identity, onAuthorize, disabled, expanded }: {
  identity: FeishuIdentity; onAuthorize?: () => void; disabled?: boolean; expanded: boolean;
}) {
  const { t } = useTranslation('settings', { keyPrefix: 'bots.fs' });
  const { id, appId, info, failed } = identity;
  const [apply, setApply] = useState<'idle' | 'confirm' | 'pending' | 'submitted' | 'error'>('idle');
  const scopes = info?.scopes;
  const granted = (key: keyof typeof FEISHU_SCOPES) => scopes?.some(s =>
    s.type === 'tenant' && s.granted && s.name === FEISHU_SCOPES[key]);
  const count = FEISHU_REQUIRED.filter(granted).length;
  const extra = scopes?.filter(s => s.type === 'user' || !Object.values<string>(FEISHU_SCOPES).includes(s.name));
  async function requestApproval() {
    setApply('pending');
    try {
      await feishuRequest(id, appId, 'apply', { confirm: true });
      setApply('submitted');
    } catch { setApply('error'); }
  }
  return (
    <details open={expanded} className="group border-t border-border">
      <summary className={summary}>
        <ShieldCheck className="size-4 shrink-0 text-accent" />
        <span className="flex-1">{t('permissions')}</span>
        {scopes && <span className={count === FEISHU_REQUIRED.length ? 'text-accent' : 'text-warning'}>
          {t('required')} {count}/{FEISHU_REQUIRED.length}
        </span>}
        <ChevronDown className="size-3.5 shrink-0 group-open:rotate-180" />
      </summary>
      <div className="space-y-3 pb-3">
        {!scopes && <p className="text-warning">{t(failed || info ? 'scopesError' : 'syncing')}</p>}
        {[...FEISHU_REQUIRED, ...FEISHU_MENU_SCOPES, ...new Set(Object.values(FEISHU_OPTION_SCOPES).flat())].map(key => (
          <div key={key} className="flex flex-wrap items-start justify-between gap-x-2">
            <div className="min-w-0">{t(`scopes.${key}`)}
              <code className="block break-all text-[10px] text-text-tertiary">{FEISHU_SCOPES[key]}</code>
            </div>
            {scopes && <span className={granted(key) ? 'text-accent' : 'text-text-tertiary'}>
              {t(granted(key) ? 'granted' : FEISHU_REQUIRED.some(k => k === key) ? 'missing' : 'optional')}
            </span>}
          </div>
        ))}
        {!!extra?.length && <details>
          <summary className="cursor-pointer">{t('otherScopes')} ({extra.length})</summary>
          {extra.map(s => <p className="break-all pt-1 text-[11px]" key={s.type + s.name}>{s.name} · {s.type} · {t(s.granted ? 'granted' : 'missing')}</p>)}
        </details>}
        <p className="text-[11px] text-text-tertiary">{t('events')}</p>
        <div className="flex flex-wrap gap-2">
          {onAuthorize && <button type="button" disabled={disabled} onClick={onAuthorize} className={button + ' inline-flex items-center gap-1.5'}>
            <QrCode className="size-3.5" />{t('reauthorize')}
          </button>}
          {scopes?.some(s => !s.granted) && (apply === 'idle' || apply === 'error') && (
            <button type="button" className={button} onClick={() => setApply('confirm')}>{t('apply')}</button>
          )}
        </div>
        {apply === 'confirm' && <div className="space-y-2 rounded-lg bg-surface p-3">
          <p>{t('applyHint')}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={() => setApply('idle')}>{t('cancel')}</button>
            <button type="button" className={primary} onClick={() => void requestApproval()}>{t('confirmApply')}</button>
          </div>
        </div>}
        {['submitted', 'pending', 'error'].includes(apply) &&
          <p role="status" className={apply === 'error' ? 'text-warning' : 'text-accent'}>{t(`applyState.${apply}`)}</p>}
      </div>
    </details>
  );
}

function MemberMenu({ identity, member }: { identity: FeishuIdentity; member: BotUser }) {
  const { t } = useTranslation('settings', { keyPrefix: 'bots.fs' });
  const { id, appId } = identity;
  const openId = member.channelUserId;
  const allowed = FEISHU_MENU_KEYS.filter(key => key !== 'workspace' || member.roleKey === 'owner');
  const [keys, setKeys] = useState<FeishuMenuKey[]>(allowed);
  const [remote, setRemote] = useState<FeishuMenu>();
  const [status, setStatus] = useState<'loading' | 'ready' | 'saving' | 'published' | 'reset' | 'error'>('loading');
  const [confirm, setConfirm] = useState<'publish' | 'reset'>();
  const busy = status === 'loading' || status === 'saving';
  useEffect(() => {
    const controller = new AbortController();
    void feishuRequest<FeishuMenu>(id, appId, 'menu', { operation: 'read', openId }, controller.signal)
      .then(menu => {
        if (controller.signal.aborted) return;
        setRemote(menu);
        const selected = FEISHU_MENU_KEYS.filter(key => (key !== 'workspace' || member.roleKey === 'owner') &&
          menu.items.some(item => item.key === key));
        if (selected.length) setKeys(selected);
        setStatus('ready');
      }).catch(() => { if (!controller.signal.aborted) setStatus('error'); });
    return () => controller.abort();
  }, [id, appId, openId, member.roleKey]);
  async function update(operation: 'publish' | 'reset') {
    setConfirm(undefined);
    setStatus('saving');
    try {
      setRemote(await feishuRequest<FeishuMenu>(id, appId, 'menu', { openId, operation, keys }));
      setStatus(operation === 'publish' ? 'published' : 'reset');
    } catch { setStatus('error'); }
  }
  return (
    <div className="space-y-3">
      <p className="break-all text-[11px] text-text-tertiary">{openId}</p>
      {remote && <p className="break-words">{t('current')} · {remote.items.map(item => item.name).join(' / ') || t('defaultMenu')}</p>}
      <fieldset disabled={busy || !!confirm} className="flex flex-wrap gap-x-4 gap-y-2">
        {allowed.map(key => <label key={key} className="flex items-center gap-1.5">
          <input type="checkbox" checked={keys.includes(key)}
            onChange={e => setKeys(allowed.filter(k => k === key ? e.target.checked : keys.includes(k)))} />
          {t(`items.${key}`)}
        </label>)}
      </fieldset>
      {status !== 'ready' && <p role="status" className={status === 'error' ? 'text-warning' : 'text-accent'}>{t(`menuState.${status}`)}</p>}
      {confirm ? (
        <div className="space-y-2 rounded-lg bg-surface p-3">
          <p className="break-words">{t(confirm === 'publish' ? 'replaceHint' : 'resetHint', { member: memberName(member) })}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={() => setConfirm(undefined)}>{t('cancel')}</button>
            <button type="button" className={primary} onClick={() => void update(confirm)}>{t('confirm')}</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || !keys.length} className={primary} onClick={() => setConfirm('publish')}>{t('publish')}</button>
          <button type="button" disabled={busy} className={button} onClick={() => setConfirm('reset')}>{t('reset')}</button>
        </div>
      )}
    </div>
  );
}

export default function FeishuAccessPanel({ identity, scanned, justScanned, autoMenu, onAutoMenu, onAuthorize, disabled }: {
  identity: FeishuIdentity; scanned: boolean; justScanned: boolean; autoMenu: boolean;
  onAutoMenu: (enabled: boolean) => void; onAuthorize?: () => void; disabled?: boolean;
}) {
  const { t } = useTranslation('settings', { keyPrefix: 'bots.fs' });
  const { id, info, failed } = identity;
  // A fresh profile can retry the same URL after a transient image failure.
  const [failedAvatar, setFailedAvatar] = useState<FeishuIdentity['info']>();
  const { membersByBotId } = useBotStore();
  const { t: settings } = useTranslation('settings');
  const roleLabels = { owner: settings('bots.roleOwner'), admin: settings('bots.roleAdmin'), normal: settings('bots.roleNormal') };
  const members = (membersByBotId[id] ?? []).filter(m => m.channelKey === 'feishu' && /^ou_[\w-]+$/.test(m.channelUserId));
  const [selected, setSelected] = useState('');
  const [showMenu, setShowMenu] = useState(justScanned && autoMenu);
  const scopes = info?.scopes;
  const missingMenuAccess = scopes && FEISHU_MENU_SCOPES.some(key =>
    !scopes.some(scope => scope.type === 'tenant' && scope.granted && scope.name === FEISHU_SCOPES[key]));
  const member = members.find(m => m.id === selected) ?? members.find(m => m.roleKey === 'owner') ?? members[0];
  return (
    <div className="min-w-0 text-xs leading-relaxed text-text-secondary">
      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-surface p-3">
        <div className="flex size-9 shrink-0 items-center justify-center">
          {info?.avatarUrl && info !== failedAvatar ? (
            <img className="size-full rounded-lg object-cover" referrerPolicy="no-referrer" alt=""
              src={info.avatarUrl} onError={() => setFailedAvatar(info)} />
          ) : <Bot className="size-6 text-accent" />}
        </div>
        <div className="min-w-0 flex-1 basis-28">
          <div className="break-words text-sm font-medium text-text-primary">{info?.botName || t(failed ? 'syncError' : 'syncing')}</div>
          <div className="break-all text-[11px] text-text-tertiary">{info?.openId || identity.appId}</div>
        </div>
        <button type="button" className="desk-icon" title={t('refresh')} aria-label={t('refresh')}
          disabled={!info && !failed} onClick={() => void identity.refresh()}>
          <RefreshCw className={info || failed ? 'size-4' : 'size-4 animate-spin'} />
        </button>
      </div>
      {info?.description && <p className="mb-2 whitespace-pre-wrap break-words">{info.description}</p>}
      {info?.active === false && <p className="mb-2 text-warning">{t('inactive')}</p>}
      <Owner id={id} scannerRequired={scanned} members={members} appOwner={info?.appOwner} />
      <Permissions identity={identity} onAuthorize={onAuthorize} disabled={disabled} expanded={justScanned} />
      <details open={showMenu} className="group border-y border-border" onToggle={e => setShowMenu(e.currentTarget.open)}>
        <summary className={summary}>
          <ListChecks className="size-4 text-accent" /><span className="flex-1">{t('menus')}</span>
          <ChevronDown className="size-3.5 group-open:rotate-180" />
        </summary>
        <div className="space-y-3 pb-3">
          {missingMenuAccess && <p className="text-warning">{t('menuAccess')}</p>}
          <label className="flex items-start gap-2">
            <input className="mt-0.5" type="checkbox" checked={autoMenu} onChange={e => onAutoMenu(e.target.checked)} />
            {t('autoMenu')}
          </label>
          {member ? <>
            <label className="block">{t('member')}
              <select value={member.id} onChange={e => setSelected(e.target.value)} className={field + ' mt-1'}>
                {members.map(m => <option key={m.id} value={m.id}>{memberName(m)} · {roleLabels[m.roleKey]}</option>)}
              </select>
            </label>
            {showMenu && <MemberMenu key={member.id + member.roleKey} identity={identity} member={member} />}
          </> : <p>{t('noMembers')}</p>}
        </div>
      </details>
    </div>
  );
}
