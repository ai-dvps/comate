import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useTodoStore, MAX_TODO_CONTENT_LENGTH, MAX_TODO_TEXT_LENGTH, type TodoExecutionType } from '../../stores/todo-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import ModalPanel from '../ModalPanel'

export default function CreateTodo({ workspaceId, onCreated }: { workspaceId?: string; onCreated?: () => void }) {
  const { t } = useTranslation('todos')
  const { t: common } = useTranslation('common')
  const workspaces = useWorkspaceStore(s => s.workspaces)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [workspace, setWorkspace] = useState('')
  const [date, setDate] = useState('')
  const [content, setContent] = useState('')
  const [execution, setExecution] = useState<TodoExecutionType>('manual')
  const [schedule, setSchedule] = useState('')
  const [cron, setCron] = useState('')
  const close = () => {
    if (busy) return
    setOpen(false)
    setError('')
  }
  const automatic = execution !== 'manual'
  const valid = text.trim() && (!automatic || workspaces.some(item => item.id === workspace))
    && (execution !== 'once' || schedule)
    && (execution !== 'recurring' || cron.trim())
  const field = 'rounded-lg border border-border bg-work px-3 py-2 text-sm text-text-primary outline-none focus:border-accent'
  return (
    <>
      <button type="button" className="desk-btn new-todo" title={common('shell.todo')} aria-label={common('shell.todo')}
        onClick={() => { if (!text) setWorkspace(workspaceId ?? ''); setOpen(true) }}>
        <Plus aria-hidden="true" /><span>{common('shell.todo')}</span>
      </button>
      {createPortal(
        <ModalPanel open={open} onClose={close} className="!h-auto w-full max-w-lg max-h-[85vh] !rounded-2xl !bg-work">
          <form className="flex min-h-0 flex-col gap-4 overflow-y-auto p-6 text-[13px] text-text-primary" onKeyDown={event => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) close()
          }} onSubmit={async event => {
            event.preventDefault()
            if (busy || !valid) return
            setBusy(true)
            try {
              const todo = await useTodoStore.getState().createTodo(text, {
                workspaceId: workspace || null,
                dueDate: date || null,
                content: content.trim() ? content : null,
                executionType: execution,
                scheduleTime: execution === 'once' ? new Date(schedule).toISOString() : null,
                cronExpr: execution === 'recurring' ? cron.trim() : null,
              })
              if (!todo) { setError(useTodoStore.getState().error || t('createFailed')); return }
              setText('')
              setContent('')
              setExecution('manual')
              setSchedule('')
              setCron('')
              setError('')
              setDate('')
              setOpen(false)
              onCreated?.()
            } finally { setBusy(false) }
          }}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">{common('shell.todo')}</h2>
              <button type="button" className="desk-icon" title={t('close')} aria-label={t('close')} onClick={close}><X /></button>
            </div>
            <div className="tool-group self-start" role="group" aria-label={t('executionType')}>
              {(['manual', 'once', 'recurring', 'idle'] as const).map(mode => (
                <button key={mode} type="button" disabled={busy} aria-pressed={execution === mode}
                  onClick={() => setExecution(mode)}>
                  {t(({ manual: 'executionManual', once: 'executionOnce', recurring: 'executionRecurring', idle: 'executionIdle' } as const)[mode])}
                </button>
              ))}
            </div>
            <label className="flex flex-col gap-2">{t('titlePlaceholder')}
              <input autoFocus required className={field} maxLength={MAX_TODO_TEXT_LENGTH}
                placeholder={t('addPlaceholder')} value={text} onChange={event => setText(event.target.value)} />
            </label>
            <label className="flex flex-col gap-2">{t('detailContent')}
              <textarea className={field} rows={3} maxLength={MAX_TODO_CONTENT_LENGTH}
                value={content} onChange={event => setContent(event.target.value)} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-2 text-text-secondary">{t('detailWorkspace')}
                <select value={workspace} className={field} onChange={event => setWorkspace(event.target.value)}>
                  <option value="">{t('noWorkspace')}</option>
                  {workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-2 text-text-secondary">{t('detailDue')}
                <input className={field} type="date" value={date} onChange={event => setDate(event.target.value)} />
              </label>
            </div>
            {automatic && !workspace && <p className="text-attention">{t('executionWorkspaceRequired')}</p>}
            {execution === 'once' && (
              <label className="page-enter flex flex-col gap-2">{t('executionAt')}
                <input required type="datetime-local" className={field} value={schedule} onChange={event => setSchedule(event.target.value)} />
              </label>
            )}
            {execution === 'recurring' && (
              <label className="page-enter flex flex-col gap-2">{t('executionCron')}
                <input required className={field} placeholder="0 9 * * *" value={cron} onChange={event => setCron(event.target.value)} />
              </label>
            )}
            {execution === 'idle' && <p className="page-enter text-text-secondary">{t('executionIdleHint')}</p>}
            {error && <div role="alert" className="text-destructive">{error}</div>}
            <button className="self-end rounded-lg bg-text-primary px-5 py-2 text-work disabled:opacity-40" disabled={!valid || busy}>{t('add')}</button>
          </form>
        </ModalPanel>, document.body)}
    </>
  )
}
