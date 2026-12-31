import { useEffect, useState } from 'react'
import { ArrowUpRight, Bug, ChevronDown, Lightbulb, MessagesSquare } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import logo from '../../../build/icon.png'
import { feedbackLinks, repositoryUrl } from '../../shared/feedback/links'
import contactCode from '../../shared/feedback/wechat-contact.png'
import { getAppVersion } from '../lib/updater-api'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'

const rowClass = 'flex w-full items-center gap-3 px-4 py-3 text-left text-text-primary transition-colors hover:bg-surface-hover focus-visible:-outline-offset-2'
const linkClass = 'inline-flex items-center gap-1 py-1 text-xs text-text-secondary transition-colors hover:text-accent'

export default function AboutSettingsPage() {
  const { t, i18n } = useTranslation('settings')
  const zh = i18n.resolvedLanguage === 'zh-CN'
  const [version, setVersion] = useState<string | null>(null)
  useEffect(() => {
    void getAppVersion().then(setVersion)
  }, [])
  const links = feedbackLinks(zh ? 'zh' : 'en', version)
  const website = zh ? 'https://comate.syintelli.cn/comate/zh/' : 'https://ai-dvps.github.io/comate/en/'

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <img src={logo} alt="" className="h-14 w-14" />
          <div>
            <h3 className="text-lg font-semibold text-text-primary">Comate</h3>
            {version && <p className="text-xs text-text-secondary">{t('general.updaterVersion', { version })}</p>}
          </div>
        </div>
        <div className="flex items-center gap-4">
          <a className={linkClass} href={website} target="_blank" rel="noopener noreferrer">
            {t('about.website')}<ArrowUpRight size={14} />
          </a>
          <a className={linkClass} href={repositoryUrl} target="_blank" rel="noopener noreferrer">
            GitHub<ArrowUpRight size={14} />
          </a>
        </div>
      </div>

      <h3 className="mb-2 text-xs font-medium text-text-secondary">{t('about.feedback')}</h3>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
        {([['bug', Bug], ['feature', Lightbulb]] as const).map(([kind, Icon]) => (
          <a key={kind} className={rowClass} href={links[kind]} target="_blank" rel="noopener noreferrer"
            aria-label={t(`about.${kind}`)} aria-describedby={`about-${kind}-hint`}>
            <Icon className="shrink-0 text-text-secondary" size={18} />
            <span className="flex-1">
              <span className="block text-[13px] font-medium">{t(`about.${kind}`)}</span>
              <span id={`about-${kind}-hint`} className="mt-1 block text-xs text-text-secondary">{t(`about.${kind}Hint`)}</span>
            </span>
            <span className="flex items-center gap-1 text-xs text-text-secondary">
              GitHub<ArrowUpRight size={15} />
            </span>
          </a>
        ))}
        {zh && (
          <Collapsible>
            <CollapsibleTrigger className={`group ${rowClass}`} aria-label={t('about.wechat')}>
              <MessagesSquare className="shrink-0 text-accent" size={18} />
              <span className="flex-1">
                <span className="block text-[13px] font-medium">{t('about.wechat')}</span>
                <span className="mt-1 block text-xs text-text-secondary">{t('about.wechatHint')}</span>
              </span>
              <ChevronDown className="text-text-secondary transition-transform group-data-[state=open]:rotate-180" size={16} />
            </CollapsibleTrigger>
            <CollapsibleContent className="animate-process-item overflow-hidden">
              <figure className="flex flex-wrap items-center gap-4 px-4 pb-4 pt-2">
                <img className="rounded-lg bg-white ring-1 ring-border" src={contactCode} width="188" height="188" alt={t('about.qrAlt')} />
                <figcaption className="flex-[1_1_120px] whitespace-pre-line text-[13px] leading-6 text-text-secondary">{t('about.invite')}</figcaption>
              </figure>
            </CollapsibleContent>
          </Collapsible>
        )}
      </div>
      <p className="mt-3 text-xs leading-5 text-text-secondary">{t('about.privacy')}</p>
    </div>
  )
}
