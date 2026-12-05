import { useTheme, type ThemePref } from '../theme'

const LABEL: Record<ThemePref, { icon: string; text: string }> = {
  system: { icon: '◐', text: 'Auto' },
  light: { icon: '☀\uFE0E', text: 'Light' },
  dark: { icon: '☾', text: 'Dark' },
}

/** One button that cycles Auto (follow the OS) → Light → Dark. The choice is kept in localStorage. */
export default function ThemeToggle({ className = '' }: { className?: string }) {
  const { pref, theme, cycle } = useTheme()
  const { icon, text } = LABEL[pref]
  const hint = pref === 'system' ? `Theme: auto (currently ${theme}, follows your OS)` : `Theme: ${pref}`
  return (
    <button type="button" className={`theme-toggle ${className}`} onClick={cycle} title={`${hint}. Click to change.`} aria-label={hint}>
      <span className="theme-icon" aria-hidden>
        {icon}
      </span>
      {text}
    </button>
  )
}
