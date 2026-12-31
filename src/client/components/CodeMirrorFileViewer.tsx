import { useTranslation } from 'react-i18next'
import { insertInPrompt } from '../lib/prompt-insertion'
import { AtSign, Quote, Copy, FileAudio, FileWarning } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { cn } from './ui/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import MarkdownPreview from './MarkdownPreview'
import CodeMirrorEditor from './CodeMirrorEditor'
import { getCodeMirrorLanguage } from '../lib/codemirror-language'
import { getPathDisplayInfo } from '../lib/path-utils'
import { isMarkdown } from '../lib/file-helpers'
import { useAppSettings } from '../hooks/use-app-settings'
import { fontSizeValue } from '../lib/font-size'
import type { FileContextTab } from '../stores/context-tab-store'
import { useFileAutoReload } from '../hooks/use-file-auto-reload'

interface CodeMirrorFileViewerProps {
  tab: FileContextTab
  workspacePath?: string
  /** Extra actions rendered at the header's top-right (e.g. the navigator toggle). */
  headerActions?: ReactNode
}

export default function CodeMirrorFileViewer({
  tab,
  workspacePath,
  headerActions,
}: CodeMirrorFileViewerProps) {
  const { t } = useTranslation('common')
  const { chatFontSize } = useAppSettings()
  const reloadFailed = useFileAutoReload(tab.workspaceId, tab.id, tab.path)
  const absolutePath = getPathDisplayInfo(tab.path, workspacePath).displayAbsolute
  const language = useMemo(() => getCodeMirrorLanguage(tab.name), [tab.name])
  const fontSize = fontSizeValue(chatFontSize)
  const [failedMediaUrl, setFailedMediaUrl] = useState<string>()
  const videoLoadFailed = Boolean(tab.videoUrl && failedMediaUrl === tab.videoUrl)
  const audioLoadFailed = Boolean(tab.audioUrl && failedMediaUrl === tab.audioUrl)

  const content = useRef<HTMLDivElement>(null)
  const [excerpt, setExcerpt] = useState('')
  useEffect(() => {
    setExcerpt('')
    const readSelection = () => {
      const selection = window.getSelection()
      setExcerpt(selection && content.current?.contains(selection.anchorNode)
        && content.current.contains(selection.focusNode) ? selection.toString() : '')
    }
    document.addEventListener('selectionchange', readSelection)
    return () => document.removeEventListener('selectionchange', readSelection)
  }, [tab.path, tab.content])

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(tab.content)
    } catch (err) {
      console.error('Failed to copy content:', err)
    }
  }, [tab.content])

  return (
    <div className="file-viewer flex flex-col h-full">
      <div
        data-testid="file-viewer-header"
        className="file-viewer-header flex items-center justify-between px-4 py-1.5 border-b border-border/50 flex-shrink-0"
      >
        <div className="flex items-center gap-2 min-w-0">
          <svg
            className="w-4 h-4 text-text-tertiary flex-shrink-0"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.5}
              d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
            />
          </svg>
          <span
            className="truncate text-[13px] font-semibold"
            title={absolutePath}
          >
            {tab.name}
          </span>
        </div>

        <div className="flex flex-shrink-0 items-center gap-0.5">
          {!tab.isBinary && !tab.imageDataUrl && !tab.videoUrl && !tab.audioUrl && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  onClick={handleCopy}
                  className="px-2 py-1.5 rounded-md text-xs text-text-tertiary hover:text-text-secondary hover:bg-surface-hover transition-colors"
                  aria-label={t('copyContent')}
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t('copyContent')}</TooltipContent>
            </Tooltip>
          )}
          {headerActions}
          <button type="button" className="desk-btn reference-file" aria-label={t('shell.mention')} title={t('shell.mention')}
            onClick={() => insertInPrompt(tab.workspaceId, { path: tab.path })}>
            <AtSign aria-hidden="true" /><span>{t('shell.mention')}</span>
          </button>
        </div>
      </div>

      {tab.path.includes('/') && <div className="file-breadcrumb" title={absolutePath}>
        <button type="button" className="truncate" title={t('shell.showInTree')}
          onClick={() => window.dispatchEvent(new Event('comate:reveal-file'))}>{tab.path.split('/').join('  ›  ')}</button>
      </div>}
      {(reloadFailed || tab.reloaded) && (
        <div role="status" className="px-4 py-1.5 text-xs text-text-secondary border-b border-border/50 flex-shrink-0">
          {t(reloadFailed ? 'fileReloadFailed' : 'fileReloaded')}
        </div>
      )}
      <div className={cn('flex-1 overflow-auto', isMarkdown(tab.name) && 'p-0')} ref={content} data-testid="file-viewer-content">
        {tab.videoUrl && !videoLoadFailed ? (
          <div className="flex items-center justify-center h-full p-4 bg-black/90">
            <video
              src={tab.videoUrl}
              controls
              preload="metadata"
              onError={() => setFailedMediaUrl(tab.videoUrl)}
              aria-label={t('videoPreviewLabel', { name: tab.name })}
              className="max-w-full max-h-full"
            />
          </div>
        ) : videoLoadFailed ? (
          <div className="flex flex-col items-center justify-center h-full gap-3 px-6 text-center text-text-secondary">
            <FileWarning className="w-8 h-8" />
            <p className="text-sm">{t('videoPreviewError')}</p>
          </div>
        ) : tab.audioUrl && !audioLoadFailed ? (
          <div className="flex flex-col items-center justify-center h-full gap-4 px-6 bg-surface/50">
            <FileAudio className="w-10 h-10 text-text-secondary" aria-hidden="true" />
            <span
              className="text-sm font-mono text-text-secondary break-all text-center max-w-full"
              title={tab.name}
            >
              {absolutePath}
            </span>
            <audio
              src={tab.audioUrl}
              controls
              preload="metadata"
              onError={() => setFailedMediaUrl(tab.audioUrl)}
              aria-label={t('audioPreviewLabel', { name: tab.name })}
              className="w-full max-w-xl"
            />
          </div>
        ) : audioLoadFailed ? (
          <div className="flex flex-col items-center justify-center h-full gap-3 px-6 text-center text-text-secondary">
            <FileWarning className="w-8 h-8" />
            <p className="text-sm">{t('audioPreviewError')}</p>
          </div>
        ) : tab.imageDataUrl ? (
          <div className="flex items-center justify-center h-full p-4 bg-surface/50">
            <img
              src={tab.imageDataUrl}
              alt={tab.name}
              className="max-w-full max-h-full object-contain"
            />
          </div>
        ) : tab.isBinary ? (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-text-secondary">
            <FileWarning className="w-8 h-8" />
            <p className="text-sm">{t('gitChanges.binaryPlaceholder')}</p>
          </div>
        ) : isMarkdown(tab.name) ? (
          <MarkdownPreview content={tab.content} style={{ fontSize }} />
        ) : (
          <CodeMirrorEditor
            value={tab.content}
            language={language}
            readOnly={true}
            className="h-full"
            fontSize={fontSize}
            fillHeight
          />
        )}
      </div>
      {!tab.isBinary && !tab.imageDataUrl && !tab.videoUrl && !tab.audioUrl && (
        <button className="quote-file" type="button" disabled={!excerpt.trim()}
          onMouseDown={event => event.preventDefault()}
          onClick={() => insertInPrompt(tab.workspaceId, { path: tab.path, excerpt })}>
          <Quote size={14} />{t(excerpt.trim() ? 'shell.quote' : 'shell.quoteHint')}
        </button>
      )}
    </div>
  )
}
