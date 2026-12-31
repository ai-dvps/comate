import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import ManagementWorkspace from './ManagementWorkspace'

vi.mock('./TodosPanel', () => ({ default: () => <div>Todos content</div> }))
vi.mock('./AnalyticsPanel', () => ({ default: () => <div>Analytics content</div> }))
vi.mock('./SettingsPanel', () => ({ default: ({ initialWorkspaceId }: { initialWorkspaceId?: string }) => <div>Settings content{initialWorkspaceId ? `:${initialWorkspaceId}` : ''}</div> }))
vi.mock('./SkillsPage', () => ({ default: () => <div>Skills content</div> }))

describe('ManagementWorkspace', () => {
  it('renders a first-level management destination', () => {
    render(<ManagementWorkspace destination="todos" onClose={vi.fn()} />)
    expect(screen.getByText('Todos content')).toBeInTheDocument()
  })

  it('replaces the current page when switching to analytics', () => {
    const view = render(<ManagementWorkspace destination="todos" onClose={vi.fn()} />)
    view.rerender(<ManagementWorkspace destination="analytics" onClose={vi.fn()} />)
    expect(screen.getByText('Analytics content')).toBeVisible()
    expect(screen.queryByText('Todos content')).not.toBeInTheDocument()
  })

  it('opens the installed Skills destination', () => {
    render(<ManagementWorkspace destination="capabilities" workspaceId="ws-1" onClose={vi.fn()} />)
    expect(screen.getByText('Skills content')).toBeInTheDocument()
  })

  it('threads the settings workspace target into SettingsPanel as its initial selection', () => {
    render(<ManagementWorkspace destination="settings" settingsWorkspaceId="ws-9" onClose={vi.fn()} />)
    expect(screen.getByText('Settings content:ws-9')).toBeInTheDocument()
  })

  it('opens settings without a target when none is given', () => {
    render(<ManagementWorkspace destination="settings" onClose={vi.fn()} />)
    expect(screen.getByText('Settings content')).toBeInTheDocument()
  })
})
