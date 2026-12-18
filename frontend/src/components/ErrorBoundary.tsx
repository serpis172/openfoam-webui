import React from 'react'
import { Button } from '@/components/ui/Button'
import { translate } from '@/i18n'

interface Props {
  children: React.ReactNode
}

interface State {
  error: Error | null
}

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null }

  private t(key: string): string {
    const lang = document.documentElement.lang === 'en' ? 'en' : 'it'
    return translate(lang, key)
  }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('ErrorBoundary:', error, info)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="p-6 space-y-3">
          <h2 className="text-lg font-semibold text-bad-strong">{this.t('Si è verificato un errore')}</h2>
          <p className="text-sm text-muted-foreground break-words">{this.state.error.message}</p>
          <Button onClick={() => window.location.reload()}>{this.t('Ricarica')}</Button>
        </div>
      )
    }
    return this.props.children
  }
}
