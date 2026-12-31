import type { KeyboardEvent, ReactNode } from 'react'

interface SettingsTab<T extends string> {
  id: T
  icon: ReactNode
  name: string
  subtitle: ReactNode
  title: string
  badge?: string
  dirtyLabel?: string
}

interface SettingsTabsProps<T extends string> {
  id: string
  label: string
  items: SettingsTab<T>[]
  selected: T
  onSelect: (id: T) => void
  disabled?: boolean
}

/** Vertical navigation for a settings list and its adjacent detail panel. */
export default function SettingsTabs<T extends string>({
  id, label, items, selected, onSelect, disabled,
}: SettingsTabsProps<T>) {
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = items.length - 1
    let next: number
    switch (event.key) {
      case 'ArrowUp': next = index === 0 ? last : index - 1; break
      case 'ArrowDown': next = index === last ? 0 : index + 1; break
      case 'Home': next = 0; break
      case 'End': next = last; break
      default: return
    }
    event.preventDefault()
    const target = items[next].id
    onSelect(target)
    document.getElementById(`${id}-tab-${target}`)?.focus()
  }

  return (
    <div role="tablist" aria-orientation="vertical" aria-label={label}>
      {items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          id={`${id}-tab-${item.id}`}
          aria-selected={selected === item.id}
          aria-controls={selected === item.id ? `${id}-panel-${item.id}` : undefined}
          tabIndex={selected === item.id ? 0 : -1}
          title={item.title}
          disabled={disabled}
          onClick={() => onSelect(item.id)}
          onKeyDown={(event) => navigate(event, index)}
          className="settings-choice"
        >
          {item.icon}
          <span className="settings-choice-copy">
            <span className="block font-medium">{item.name}</span>
            <span className="mt-1 flex items-center gap-1.5 text-[11px] text-text-tertiary">
              {item.subtitle}
              {item.badge && <span className="settings-default-tag">{item.badge}</span>}
            </span>
          </span>
          {item.dirtyLabel && (
            <span className="absolute right-2 top-2 size-1.5 rounded-full bg-attention" title={item.dirtyLabel}>
              <span className="sr-only">{item.dirtyLabel}</span>
            </span>
          )}
        </button>
      ))}
    </div>
  )
}
