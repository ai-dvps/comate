import { useTranslation } from 'react-i18next'
import { Popover, PopoverTrigger, PopoverContent, Portal } from '@radix-ui/react-popover'
import {
  Circle,
  Loader2,
  CheckCircle2,
  XCircle,
  PauseCircle,
  Ban,
  ListTodo,
} from 'lucide-react'

import { useChatStore, type TaskItem } from '../stores/chat-store'
import { useAppSettings } from '../hooks/use-app-settings'
import { cn } from './ui/utils'

const EMPTY_ARRAY: [] = []

interface TaskPanelProps {
  sessionId: string
}

const statusConfig = {
  pending: {
    icon: Circle,
    iconClass: 'text-text-tertiary',
    label: 'Pending',
  },
  in_progress: {
    icon: Loader2,
    iconClass: 'text-agent animate-spin',
    label: 'In progress',
  },
  completed: {
    icon: CheckCircle2,
    iconClass: 'text-success',
    label: 'Completed',
  },
  failed: {
    icon: XCircle,
    iconClass: 'text-destructive',
    label: 'Failed',
  },
  killed: {
    icon: Ban,
    iconClass: 'text-text-tertiary',
    label: 'Killed',
  },
  paused: {
    icon: PauseCircle,
    iconClass: 'text-warning',
    label: 'Paused',
  },
}

function TaskRow({ task }: { task: TaskItem }) {
  const { t } = useTranslation('common')
  const config = statusConfig[task.status] ?? statusConfig.pending
  const Icon = config.icon
  const isDone = task.status === 'completed' || task.status === 'killed'
  const isActive = task.status === 'in_progress' || task.status === 'paused'

  return (
    <div className="flex items-start gap-2.5 px-3 py-2">
      <Icon className={cn('size-4 mt-0.5 shrink-0', config.iconClass)} />
      <div className="min-w-0 flex-1">
        <span
          className={cn(
            'whitespace-normal break-words',
            isDone
              ? 'text-text-secondary'
              : task.status === 'failed'
                ? 'text-destructive'
                : 'text-text-primary',
          )}
        >
          {task.subject}
        </span>
        {isActive && task.activeForm && (
          <p className="text-xs text-text-tertiary mt-0.5">{task.activeForm}</p>
        )}
      </div>
      <span className="shrink-0 text-xs text-text-tertiary">{t(`taskState.${task.status}`, config.label)}</span>
    </div>
  )
}

export default function TaskPanel({ sessionId }: TaskPanelProps) {
  const { t } = useTranslation('chat')
  const tasks = useChatStore((s) => s.tasks[sessionId] ?? EMPTY_ARRAY)
  const { chatFontSize } = useAppSettings()

  const finishedCount = tasks.filter(
    (t) => t.status === 'completed' || t.status === 'failed' || t.status === 'killed',
  ).length
  const failedCount = tasks.filter((t) => t.status === 'failed').length
  const total = tasks.length
  if (total === 0) return null

  const progressPercent = total > 0 ? (finishedCount / total) * 100 : 0

  return (
    <Popover key={sessionId}>
      <PopoverTrigger aria-label={t('taskPanelTitle')} title={t('taskPanelTitle')}>
        <ListTodo aria-hidden="true" />
        <span>{t('taskPanelTitle')}</span>
        {failedCount > 0 && <small className="rounded bg-destructive/10 px-1 text-destructive">{failedCount}</small>}
        <small className={failedCount ? 'text-destructive' : 'text-text-tertiary'}>{finishedCount}/{total}</small>
      </PopoverTrigger>
      <Portal>
        <PopoverContent onOpenAutoFocus={event => event.preventDefault()} align="end" sideOffset={9} aria-label={t('taskPanelTitle')} className="float-panel w-[352px]">
          <div className="flex items-center justify-between px-3 py-2">
            <strong>{t('taskPanelTitle')}</strong>
            <span className="text-xs tabular-nums text-text-secondary">{finishedCount}/{total}</span>
          </div>
          <div className="mx-3 mb-2 h-1 overflow-hidden rounded-full bg-surface-active">
            <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${progressPercent}%` }} />
          </div>
          <div className="max-h-80 overflow-y-auto" style={{ fontSize: chatFontSize }}>
            {tasks.map(task => <TaskRow key={task.id} task={task} />)}
          </div>
        </PopoverContent>
      </Portal>
    </Popover>
  )
}
