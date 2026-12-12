import { useState } from 'react'

export type Theme = 'dark' | 'light'
const KEY = 'red-skull.theme'

/** The saved choice, else the system setting. index.html applies the same rule before the first paint. */
function current(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
}

function apply(theme: Theme) {
  const root = document.documentElement
  // Fade colours for the moment of the switch only, so normal hovers stay instant.
  root.classList.add('theme-switching')
  root.dataset.theme = theme
  window.setTimeout(() => root.classList.remove('theme-switching'), 300)
  try {
    localStorage.setItem(KEY, theme)
  } catch {
    // storage blocked: the choice lasts for this page only
  }
}

/** Dark / light switch, the same as PGaas's. The choice is kept in this browser. `compact`: one icon button that flips it. */
export function ThemeSwitch({ className = '', compact = false }: { className?: string; compact?: boolean }) {
  const [theme, setTheme] = useState<Theme>(current)
  const pick = (t: Theme) => {
    if (t !== theme) {
      apply(t)
      setTheme(t)
    }
  }
  if (compact) {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    return (
      <button type="button" className={`icon-btn ${className}`} onClick={() => pick(next)} title={`Switch to ${next} theme`} aria-label={`Switch to ${next} theme`}>
        {theme === 'dark' ? <Moon /> : <Sun />}
      </button>
    )
  }
  return (
    <div className={`theme-switch ${className}`} role="radiogroup" aria-label="Colour theme">
      <button type="button" role="radio" aria-checked={theme === 'dark'} className={theme === 'dark' ? 'on' : ''} onClick={() => pick('dark')}>
        <Moon /> Dark
      </button>
      <button type="button" role="radio" aria-checked={theme === 'light'} className={theme === 'light' ? 'on' : ''} onClick={() => pick('light')}>
        <Sun /> Light
      </button>
    </div>
  )
}

const icon = { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, 'aria-hidden': true }

function Moon() {
  return (
    <svg {...icon}>
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
    </svg>
  )
}

function Sun() {
  return (
    <svg {...icon}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  )
}
