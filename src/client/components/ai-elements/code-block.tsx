/**
 * Adapted from Vercel AI Elements (Apache 2.0).
 * Original source: github.com/vercel/ai-elements (packages/elements/src/code-block.tsx)
 * Modifications:
 *  - Import `createHighlighter` from `shiki/bundle/web` (instead of `shiki`) so common
 *    languages are pre-bundled and the WASM tokenizer does not lazy-load at runtime.
 *  - Removed the `CodeBlockLanguageSelector*` family (it depends on a shadcn `Select`
 *    primitive that this repo does not vendor).
 *  - Token names remapped to this repo's Tailwind palette.
 *  - The container carries `data-search-section-active` for the current search match
 *    so card bodies can scroll the matching section into view.
 */
'use client'

import type { CSSProperties, HTMLAttributes } from 'react'
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react'
import type {
  BundledLanguage,
  BundledTheme,
  HighlighterGeneric,
  ThemedToken,
} from 'shiki'
import { createHighlighter } from 'shiki/bundle/web'

import { cn } from '../ui/utils'
import { useTheme } from '../../hooks/use-theme'

// Shiki uses bitflags for font styles: 1=italic, 2=bold, 4=underline
const isItalic = (fontStyle: number | undefined) => fontStyle && fontStyle & 1
const isBold = (fontStyle: number | undefined) => fontStyle && fontStyle & 2
const isUnderline = (fontStyle: number | undefined) => fontStyle && fontStyle & 4

interface KeyedToken {
  token: ThemedToken
  key: string
}
interface KeyedLine {
  tokens: KeyedToken[]
  key: string
}

const addKeysToTokens = (lines: ThemedToken[][]): KeyedLine[] =>
  lines.map((line, lineIdx) => ({
    key: `line-${lineIdx}`,
    tokens: line.map((token, tokenIdx) => ({
      key: `line-${lineIdx}-${tokenIdx}`,
      token,
    })),
  }))

const TokenSpan = ({ token }: { token: ThemedToken }) => (
  <span
    style={
      {
        backgroundColor: token.bgColor,
        color: token.color,
        fontStyle: isItalic(token.fontStyle) ? 'italic' : undefined,
        fontWeight: isBold(token.fontStyle) ? 'bold' : undefined,
        textDecoration: isUnderline(token.fontStyle) ? 'underline' : undefined,
        ...(typeof token.htmlStyle === 'object' && token.htmlStyle !== null
          ? token.htmlStyle
          : {}),
      } as CSSProperties
    }
  >
    {token.content}
  </span>
)

const LINE_NUMBER_CLASSES = cn(
  'block',
  "before:content-[counter(line)]",
  'before:inline-block',
  'before:[counter-increment:line]',
  'before:w-8',
  'before:mr-4',
  'before:text-right',
  'before:text-text-tertiary/50',
  'before:font-mono',
  'before:select-none',
)

const LineSpan = ({
  keyedLine,
  showLineNumbers,
}: {
  keyedLine: KeyedLine
  showLineNumbers: boolean
}) => (
  <span className={showLineNumbers ? LINE_NUMBER_CLASSES : 'block'}>
    {keyedLine.tokens.length === 0
      ? '\n'
      : keyedLine.tokens.map(({ token, key }) => (
          <TokenSpan key={key} token={token} />
        ))}
  </span>
)

interface TokenizedCode {
  tokens: ThemedToken[][]
  fg: string
  bg: string
}

const highlighterCache = new Map<
  string,
  Promise<HighlighterGeneric<BundledLanguage, BundledTheme>>
>()

const tokensCache = new Map<string, TokenizedCode>()

const subscribers = new Map<string, Set<(result: TokenizedCode) => void>>()

const getTokensCacheKey = (
  code: string,
  language: BundledLanguage,
  theme: string,
) => {
  const start = code.slice(0, 100)
  const end = code.length > 100 ? code.slice(-100) : ''
  return `${language}:${theme}:${code.length}:${start}:${end}`
}

const getHighlighter = (
  language: BundledLanguage,
): Promise<HighlighterGeneric<BundledLanguage, BundledTheme>> => {
  const cached = highlighterCache.get(language)
  if (cached) {
    return cached
  }

  const highlighterPromise = createHighlighter({
    langs: [language],
    themes: ['github-light', 'github-dark'],
  }) as Promise<HighlighterGeneric<BundledLanguage, BundledTheme>>

  highlighterCache.set(language, highlighterPromise)
  return highlighterPromise
}

const createRawTokens = (code: string): TokenizedCode => ({
  bg: 'transparent',
  fg: 'inherit',
  tokens: code.split('\n').map((line) =>
    line === ''
      ? []
      : [
          {
            color: 'inherit',
            content: line,
          } as ThemedToken,
        ],
  ),
})

const highlightCode = (
  code: string,
  language: BundledLanguage,
  theme: 'dark' | 'light' = 'dark',
  callback?: (result: TokenizedCode) => void,
): TokenizedCode | null => {
  const themeName = theme === 'light' ? 'github-light' : 'github-dark'
  const tokensCacheKey = getTokensCacheKey(code, language, themeName)

  const cached = tokensCache.get(tokensCacheKey)
  if (cached) {
    return cached
  }

  if (callback) {
    if (!subscribers.has(tokensCacheKey)) {
      subscribers.set(tokensCacheKey, new Set())
    }
    subscribers.get(tokensCacheKey)?.add(callback)
  }

  getHighlighter(language)
    .then((highlighter) => {
      const result = highlighter.codeToTokens(code, {
        lang: language,
        theme: themeName,
      })

      const tokenized: TokenizedCode = {
        bg: result.bg ?? 'transparent',
        fg: result.fg ?? 'inherit',
        tokens: result.tokens,
      }

      tokensCache.set(tokensCacheKey, tokenized)

      const subs = subscribers.get(tokensCacheKey)
      if (subs) {
        for (const sub of subs) {
          sub(tokenized)
        }
        subscribers.delete(tokensCacheKey)
      }
    })
    .catch((error) => {
      console.error('Failed to highlight code:', error)
      subscribers.delete(tokensCacheKey)
    })

  return null
}

const CodeBlockBody = memo(
  ({
    tokenized,
    showLineNumbers,
    className,
  }: {
    tokenized: TokenizedCode
    showLineNumbers: boolean
    className?: string
  }) => {
    const preStyle = useMemo(
      () => ({
        backgroundColor: tokenized.bg,
        color: tokenized.fg,
      }),
      [tokenized.bg, tokenized.fg],
    )

    const keyedLines = useMemo(
      () => addKeysToTokens(tokenized.tokens),
      [tokenized.tokens],
    )

    return (
      <pre
        className={cn(
          'm-0 p-2',
          className,
        )}
        style={preStyle}
      >
        <code
          className={cn(
            'font-mono',
            showLineNumbers && '[counter-increment:line_0] [counter-reset:line]',
          )}
        >
          {keyedLines.map((keyedLine) => (
            <LineSpan
              key={keyedLine.key}
              keyedLine={keyedLine}
              showLineNumbers={showLineNumbers}
            />
          ))}
        </code>
      </pre>
    )
  },
  (prevProps, nextProps) =>
    prevProps.tokenized === nextProps.tokenized &&
    prevProps.showLineNumbers === nextProps.showLineNumbers &&
    prevProps.className === nextProps.className,
)

CodeBlockBody.displayName = 'CodeBlockBody'

export const CodeBlockContainer = ({
  className,
  language,
  style,
  hasSearchMatch = false,
  isCurrentSearchMatch = false,
  ...props
}: HTMLAttributes<HTMLDivElement> & { language: string; hasSearchMatch?: boolean; isCurrentSearchMatch?: boolean }) => (
  <div
    className={cn(
      'group relative w-full overflow-hidden rounded-md border bg-bg text-text-primary',
      hasSearchMatch && 'ring-1 bg-accent/5',
      isCurrentSearchMatch ? 'border-accent ring-accent' : 'border-border',
      hasSearchMatch && !isCurrentSearchMatch && 'ring-accent/30',
      className,
    )}
    data-language={language}
    data-search-section-active={isCurrentSearchMatch ? 'true' : undefined}
    style={{
      containIntrinsicSize: 'auto 200px',
      contentVisibility: 'auto',
      ...style,
    }}
    {...props}
  />
)

export const CodeBlockHeader = ({
  children,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      'flex items-center justify-between border-b border-border bg-surface-hover/80 px-3 py-2 text-text-tertiary',
      className,
    )}
    {...props}
  >
    {children}
  </div>
)

export const CodeBlockActions = ({
  children,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn('-my-1 -mr-1 flex items-center gap-2', className)}
    {...props}
  >
    {children}
  </div>
)

export const CodeBlockContent = ({
  code,
  language,
  showLineNumbers = false,
  className,
}: {
  code: string
  language: BundledLanguage
  showLineNumbers?: boolean
  className?: string
}) => {
  const { theme } = useTheme()
  const rawTokens = useMemo(() => createRawTokens(code), [code])

  const syncTokens = useMemo(
    () => highlightCode(code, language, theme) ?? rawTokens,
    [code, language, theme, rawTokens],
  )

  const [asyncTokens, setAsyncTokens] = useState<TokenizedCode | null>(null)

  useLayoutEffect(() => {
    setAsyncTokens(null)
  }, [code, language, theme])

  useEffect(() => {
    let cancelled = false

    highlightCode(code, language, theme, (result) => {
      if (!cancelled) {
        setAsyncTokens(result)
      }
    })

    return () => {
      cancelled = true
    }
  }, [code, language, theme])

  const tokenized = asyncTokens ?? syncTokens

  return (
    <div className="relative overflow-auto">
      <CodeBlockBody
        showLineNumbers={showLineNumbers}
        tokenized={tokenized}
        className={cn('min-w-fit', className)}
      />
    </div>
  )
}

export const CodeBlock = ({ code, language }: { code: string; language: BundledLanguage }) => (
  <CodeBlockContainer language={language}>
    <CodeBlockContent code={code} language={language} />
  </CodeBlockContainer>
)
