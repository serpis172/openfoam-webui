import React from 'react'
import { useLocation } from 'react-router-dom'
import { Topbar } from './Topbar'
import { Sidebar } from './Sidebar'
import { CommandPalette } from './CommandPalette'
import { useUIStore } from '@/stores/uiStore'
import { cn } from '@/lib/utils'

interface AppShellProps {
  children: React.ReactNode
}

export function AppShell({ children }: AppShellProps) {
  const { sidebarCollapsed } = useUIStore()
  // dentro un progetto la navigazione e' l'albero dei passi del workspace
  const inProject = /^\/projects\/[^/]+/.test(useLocation().pathname)

  return (
    <div className="h-screen flex flex-col bg-background">
      <Topbar />
      
      <div className="flex flex-1 overflow-hidden">
        {!inProject && <Sidebar collapsed={sidebarCollapsed} />}
        
        <main className={inProject ? 'flex-1 overflow-hidden' : 'flex-1 overflow-auto'}>
          {children}
        </main>
      </div>
      
      <CommandPalette />
    </div>
  )
}