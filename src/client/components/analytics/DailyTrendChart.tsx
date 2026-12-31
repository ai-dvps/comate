/**
 * DailyTrendChart — compact bar chart for daily activity.
 * Ported from the reference app; consumes comate's camelCase DailyStatEntry.
 */

import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Tooltip, TooltipTrigger } from '../ui/tooltip.js'
import { ChartTooltip } from '../ui/chart-tooltip.js'
import { formatNumber } from './analytics-utils.js'
import type { DailyStatEntry } from '@server/services/analytics-aggregation.js'

interface DailyTrendChartProps {
  dailyData: DailyStatEntry[]
}

const BAR_HEIGHT = 142

// The server buckets usage by local calendar day. Keep empty dates in the
// selected window so that zero-usage days count toward the daily average.
function localDate(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

function recentDays(history: DailyStatEntry[], days: number, now: Date) {
  if (!days) return history
  const entries = new Map(history.map(item => [item.date, item]))
  return Array.from({ length: days }, (_, i) => {
    const date = localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1 + i))
    return entries.get(date) ?? { date, tokens: 0, messages: 0, durationMs: 0 }
  })
}

export const DailyTrendChart: React.FC<DailyTrendChartProps> = ({ dailyData: history }) => {
  const { t } = useTranslation('analytics')

  const [days, setDays] = useState(7)
  const now = new Date()
  const today = localDate(now)
  const dailyData = history.length ? recentDays(history, days, now) : []

  if (!dailyData.length) {
    return <div className="text-xs text-text-tertiary italic py-4 text-center">{t('noActivity')}</div>
  }

  const maxTokens = Math.max(...dailyData.map((d) => d.tokens), 1)
  const totalTokens = dailyData.reduce((sum, d) => sum + d.tokens, 0)
  const totalMessages = dailyData.reduce((sum, d) => sum + d.messages, 0)
  const activeDays = dailyData.filter((d) => d.tokens > 0).length

  const getDayName = (dateStr: string) => {
    const dayNames = t('weekdayNamesShort', { returnObjects: true }) as string[]
    const day = new Date(dateStr + 'T00:00:00').getDay()
    return dayNames[day] || ''
  }

  return (
    <div className="daily-trend space-y-3">
      <div className="trend-range tool-group" role="group" aria-label={t('recentActivityTrend')}>
        {[7, 30, 0].map(period => <button type="button" key={period} onClick={() => setDays(period)} aria-pressed={period === days}>
          {period === 0 ? t('common:shell.all') : t('lastDays', { count: period })}
        </button>)}
      </div>
      <div key={days} className="trend-plot flex gap-2 overflow-x-auto pb-2 scrollbar-thin">
        {dailyData.map((stat) => {
          const isToday = stat.date === today
          const ratio = stat.tokens / maxTokens
          const barHeight = stat.tokens > 0 ? Math.max(ratio * BAR_HEIGHT, 4) : 2
          const hasActivity = stat.tokens > 0

          return (
            <Tooltip key={stat.date}>
              <TooltipTrigger asChild>
                <div tabIndex={0} aria-label={`${stat.date} · ${stat.tokens} ${t('tooltip.tokens')}`} className="flex-1 min-w-[12px] flex flex-col items-center cursor-pointer group">
                  <div
                    className="w-full flex items-end justify-center relative"
                    style={{ height: `${BAR_HEIGHT}px` }}
                  >
                    <div
                      className="trend-bar relative w-full rounded-t-md transition-colors group-hover:brightness-110"
                      style={{
                        height: `${barHeight}px`,
                        backgroundColor: isToday
                          ? 'var(--brand)'
                          : hasActivity
                            ? 'color-mix(in srgb, var(--brand) 58%, var(--paper))'
                            : 'hsl(var(--color-text-tertiary) / 0.15)',
                      }}
                    >
                      {days === 7 && <span className="absolute inset-x-0 bottom-full mb-1 text-center text-xs tabular-nums text-text-secondary">{formatNumber(stat.tokens)}</span>}
                    </div>
                  </div>
                  <span
                    className="text-[9px] font-mono tabular-nums mt-1 whitespace-nowrap"
                    style={{
                      fontWeight: isToday ? 600 : 400,
                      color: isToday
                        ? 'var(--brand)'
                        : 'hsl(var(--color-text-tertiary))',
                      opacity: isToday ? 1 : 0.9,
                    }}
                  >
                    {days === 7 ? stat.date.slice(5).replace('-', '/') : stat.date.slice(8)}
                  </span>
                </div>
              </TooltipTrigger>
              <ChartTooltip
                title={stat.date}
                subtitle={`(${getDayName(stat.date)})`}
                className="z-50"
                rows={[
                  {
                    label: t('tooltip.tokens'),
                    value: formatNumber(stat.tokens),
                    color: 'var(--brand)',
                  },
                  { label: t('tooltip.messages'), value: stat.messages },
                ]}
              />
            </Tooltip>
          )
        })}
      </div>

      <div className="flex items-center justify-between text-[10px] pt-2 border-t border-border/20">
        <div className="flex items-center gap-4">
          <div>
            <span className="text-text-tertiary">{t('dailyAvgTokens')}: </span>
            <span className="font-mono font-semibold text-text-primary">
              {formatNumber(Math.round(totalTokens / dailyData.length))}
            </span>
          </div>
          <div>
            <span className="text-text-tertiary">{t('dailyAvgMessages')}: </span>
            <span className="font-mono font-semibold text-text-primary">
              {Math.round(totalMessages / dailyData.length)}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-text-tertiary/60">
          <div
            className="w-1.5 h-1.5 rounded-full"
            style={{ backgroundColor: 'var(--brand)' }}
          />
          <span>
            {activeDays}/{dailyData.length} {t('activeDays')}
          </span>
        </div>
      </div>
    </div>
  )
}

DailyTrendChart.displayName = 'DailyTrendChart'
