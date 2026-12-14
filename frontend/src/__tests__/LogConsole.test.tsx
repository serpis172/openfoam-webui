// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { LogConsole } from '@/components/panels/LogConsole'

describe('LogConsole', () => {
  afterEach(cleanup)

  it('senza log lo dice', () => {
    render(<LogConsole logs={[]} />)
    expect(screen.getByText('Nessun log disponibile')).toBeTruthy()
  })

  it('unisce le righe di ogni file', () => {
    render(
      <LogConsole
        logs={[
          { name: 'log.blockMesh', size: 2048, tail: ['Creating block mesh', 'done'] },
          { name: 'log.simpleFoam', size: 0, tail: [] },
        ]}
      />,
    )

    expect(screen.getByText('log.blockMesh')).toBeTruthy()
    expect(screen.getByText(/Creating block mesh/)).toBeTruthy()
    expect(screen.getByText('File vuoto')).toBeTruthy()
  })
})
