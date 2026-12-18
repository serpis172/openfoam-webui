import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Command } from 'cmdk'
import {
  Home,
  FolderOpen,
  Plus,
  Search,
  Play,
} from 'lucide-react'
import { useUIStore } from '@/stores/uiStore'
import { useProjectStore } from '@/stores/projectStore'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { useI18n } from '@/i18n'

export function CommandPalette() {
  const { t } = useI18n()
  const { commandPaletteOpen, setCommandPalette, setCreateProjectOpen } = useUIStore()
  const { currentProject } = useProjectStore()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')

  // Keyboard shortcut
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setCommandPalette(!commandPaletteOpen)
      }
    }

    document.addEventListener('keydown', down)
    return () => document.removeEventListener('keydown', down)
  }, [commandPaletteOpen, setCommandPalette])

  const commands = [
    {
      group: t('Navigazione'),
      items: [
        { icon: Home, label: t('Dashboard'), action: () => navigate('/') },
        { icon: FolderOpen, label: t('Progetti'), action: () => navigate('/projects') },
      ],
    },
    {
      group: t('Azioni'),
      items: [
        // Il modale di creazione vive in Dashboard ma lo stato e' nello
        // store condiviso: qui si naviga alla Dashboard e lo si apre (B6).
        { icon: Plus, label: t('Nuovo Progetto'), action: () => { navigate('/projects'); setCreateProjectOpen(true) } },
        // "Avvia Simulazione" prima faceva solo console.log('Run') - non
        // succedeva nulla di visibile. Ora porta davvero alla pagina
        // Runs del progetto aperto, se ce n'è uno.
        ...(currentProject
          ? [{ icon: Play, label: t('Avvia Simulazione ({name})', { name: currentProject.name }), action: () => navigate(`/projects/${currentProject.id}/runs`) }]
          : []),
      ],
    },
  ]

  return (
    <Dialog open={commandPaletteOpen} onOpenChange={setCommandPalette}>
      <DialogContent className="p-0 max-w-lg" ariaLabel={t('Cerca comandi...')}>
        <Command className="rounded-lg border shadow-md">
          <div className="flex items-center border-b px-3">
            <Search className="w-4 h-4 text-muted-foreground" />
            <Command.Input
              value={search}
              onValueChange={setSearch}
              placeholder={t('Cerca comandi...')}
              className="flex h-11 w-full rounded-md bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 px-3"
            />
          </div>

          <Command.List className="max-h-96 overflow-y-auto p-2">
            <Command.Empty className="py-6 text-center text-sm text-muted-foreground">
              {t('Nessun risultato trovato.')}
            </Command.Empty>

            {commands.map((group) => (
              <Command.Group key={group.group} heading={group.group}>
                {group.items.map((item) => (
                  <Command.Item
                    key={item.label}
                    onSelect={() => {
                      item.action()
                      setCommandPalette(false)
                    }}
                    className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm cursor-pointer hover:bg-accent"
                  >
                    <item.icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ))}
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  )
}