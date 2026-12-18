import React from 'react'
import { Link } from 'react-router-dom'
import {
  Box,
  Search,
  Moon,
  Sun,
  Settings,
  Command,
  HelpCircle,
  LogOut,
} from 'lucide-react'
import { useAuthStore } from '@/stores/authStore'
import { Button } from '@/components/ui/Button'
import { useUIStore } from '@/stores/uiStore'
import { useProjectStore } from '@/stores/projectStore'
import { useI18n } from '@/i18n'

/** Documentazione utente nel repository, nella lingua dell'interfaccia. */
export function docsUrl(language: 'it' | 'en'): string {
  return `https://github.com/serpis172/openfoam-webui/blob/main/docs/${language}/README.md`
}

export function Topbar() {
  const { theme, setTheme, setCommandPalette } = useUIStore()
  const { currentProject } = useProjectStore()
  const { status, username, logout } = useAuthStore()
  const { language, t, setLanguage } = useI18n()

  return (
    <header className="h-14 border-b bg-card flex items-center px-4 gap-4">
      {/* Logo */}
      <Link to="/" className="flex items-center gap-2">
        <Box className="w-6 h-6 text-primary" />
        <span className="font-semibold text-lg">OpenFOAM Web UI</span>
      </Link>

      {/* Breadcrumb progetto corrente */}
      {currentProject && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>/</span>
          <Link to={`/projects/${currentProject.id}`} className="hover:text-foreground">
            {currentProject.name}
          </Link>
        </div>
      )}

      {/* Spacer */}
      <div className="flex-1" />

      {/* Search */}
      <Button
        variant="outline"
        size="sm"
        className="gap-2 text-muted-foreground"
        onClick={() => setCommandPalette(true)}
        aria-label={`${t('Cerca...')} K`}
      >
        <Search className="w-4 h-4" />
        <span className="hidden md:inline">{t('Cerca...')}</span>
        {/* La scorciatoia "K" e' visibile nel pulsante: deve comparire
            nell'aria-label, altrimenti axe segnala
            label-content-name-mismatch (WCAG 2.5.3). */}
        <kbd className="hidden md:inline-flex items-center gap-1 rounded border bg-muted px-1.5 text-xs">
          <Command className="w-3 h-3" />K
        </kbd>
      </Button>

      {/* Theme toggle */}
      <Button
        variant="ghost"
        size="icon"
        onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        title={theme === 'dark' ? t('Passa al tema chiaro') : t('Passa al tema scuro')}
        aria-label={theme === 'dark' ? t('Passa al tema chiaro') : t('Passa al tema scuro')}
      >
        {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
      </Button>

      {/* Lingua: IT / EN */}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setLanguage(language === 'it' ? 'en' : 'it')}
        title={t('Lingua dell\'interfaccia')}
        aria-label={`${t('Lingua dell\'interfaccia')}: ${language.toUpperCase()}`}
      >
        {language.toUpperCase()}
      </Button>

      {/* Aiuto: la documentazione è nel repository, non serve una pagina nuova. */}
      <a
        href={docsUrl(language)}
        target="_blank"
        rel="noreferrer"
        title={t('Apri la documentazione')}
        aria-label={t('Apri la documentazione')}
        className="inline-flex h-9 w-9 items-center justify-center rounded-md hover:bg-accent hover:text-accent-foreground"
      >
        <HelpCircle className="w-4 h-4" />
      </a>

      <Link
        to="/settings"
        title={t('Impostazioni')}
        aria-label={t('Impostazioni')}
        className="inline-flex h-9 w-9 items-center justify-center rounded-md hover:bg-accent hover:text-accent-foreground"
      >
        <Settings className="w-4 h-4" />
      </Link>

      {/* Utente: con una sessione attiva il bottone fa il logout */}
      {status === 'authenticated' ? (
        <Button
          variant="ghost"
          size="sm"
          className="gap-2"
          title={t('Esci ({user})', { user: username ?? 'utente' })}
          aria-label={t('Esci ({user})', { user: username ?? 'utente' })}
          onClick={() => void logout()}
        >
          <span className="hidden md:inline text-xs">{username}</span>
          <LogOut className="w-4 h-4" />
        </Button>
      ) : null}
    </header>
  )
}
