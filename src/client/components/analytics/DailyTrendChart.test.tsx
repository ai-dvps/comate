import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { I18nextProvider } from 'react-i18next'
import i18n from '../../i18n'
import { DailyTrendChart } from './DailyTrendChart'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('uses calendar days for the selected window and keeps the full history available', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 30, 0, 20))
  const data = ['2026-10-01', '2026-12-15', '2026-12-30'].map(date => ({
    date, tokens: 70, messages: 7, durationMs: 4000,
  }))
  render(<I18nextProvider i18n={i18n}><DailyTrendChart dailyData={data} /></I18nextProvider>)
  expect(screen.getByText('1/7 active days')).toBeInTheDocument()
  expect(screen.getByLabelText('2026-12-24 · 0 Tokens')).toBeInTheDocument()
  expect(screen.queryByLabelText(/2026-12-15/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }))
  expect(screen.getByText('2/30 active days')).toBeInTheDocument()
  expect(screen.getByLabelText('2026-12-15 · 70 Tokens')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'All' }))
  expect(screen.getByLabelText('2026-10-01 · 70 Tokens')).toBeInTheDocument()
})
