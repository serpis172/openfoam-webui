import React from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  Home,
  FolderOpen,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { useUIStore } from '@/stores/uiStore'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'

interface SidebarProps {
  collapsed: boolean
}

const navigation = [
  { href: '/', icon: Home, label: 'Dashboard' },
  { href: '/projects', icon: FolderOpen, label: 'Progetti' },
]


export function Sidebar({ collapsed }: SidebarProps) {
  const location = useLocation()
  const { toggleSidebar } = useUIStore()
  const { t } = useI18n()

  // ponytail: niente useParams() qui. Sidebar viene renderizzata da
  // AppShell come SORELLA di <Routes>, non discendente di una <Route>
  // matchata - useParams() in questa posizione dell'albero non vede
  // mai :projectId, resterebbe sempre undefined a runtime anche se
  // TypeScript non lo segnala. useLocation() invece funziona ovunque
  // sotto <BrowserRouter>, quindi si estrae l'id dal path a mano.

  return (
    <aside
      className={cn(
        'border-r bg-card flex flex-col transition-all duration-200',
        collapsed ? 'w-16' : 'w-64'
      )}
    >
      {/* Toggle button */}
      <div className="flex justify-end p-2">
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleSidebar}
          aria-label={collapsed ? t('Espandi la barra laterale') : t('Comprimi la barra laterale')}
          aria-expanded={!collapsed}
          title={collapsed ? t('Espandi la barra laterale') : t('Comprimi la barra laterale')}
        >
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </Button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-2 space-y-1">
        {navigation.map((item) => (
          <Link
            key={item.href}
            to={item.href}
            className={cn(
              'flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors',
              location.pathname === item.href
                ? 'bg-primary/10 text-primary font-medium'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground'
            )}
          >
            <item.icon className="w-4 h-4 flex-shrink-0" />
            {!collapsed && <span>{t(item.label)}</span>}
          </Link>
        ))}


      </nav>

      {/* Footer */}
      <div className="p-4 border-t">
        {!collapsed && (
          <p className="text-xs text-muted-foreground">
            {t('Versione {version}', { version: __APP_VERSION__ })}
          </p>
        )}
      </div>
    </aside>
  )
}