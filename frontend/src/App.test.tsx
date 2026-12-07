import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

// Imported through the `@` alias on purpose: this test fails loudly if the
// alias ever drifts between vite.config.ts and tsconfig.app.json.
import App from '@/App'

/** Routes are exercised through `MemoryRouter`; `main.tsx` owns the real history. */
function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

describe('App routes', () => {
  it('renders the shell heading and primary nav on every route', () => {
    renderAt('/')

    expect(screen.getByRole('heading', { name: 'DeepSeek Writing Studio' })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument()
  })

  it('renders the home placeholder at /', () => {
    renderAt('/')

    expect(screen.getByRole('heading', { name: 'Phase 1 scaffold' })).toBeInTheDocument()
  })

  it('renders provider settings at /settings/provider', () => {
    renderAt('/settings/provider')

    expect(screen.getByRole('heading', { name: 'Provider settings' })).toBeInTheDocument()
    expect(screen.getByLabelText('DeepSeek API key')).toBeInTheDocument()
    expect(screen.getByLabelText('Model')).toBeInTheDocument()
  })

  it('renders the dev-only provider harness at /dev/provider-test', () => {
    renderAt('/dev/provider-test')

    expect(screen.getByRole('heading', { name: 'Provider test harness' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '3. Streaming' })).toBeInTheDocument()
  })

  it('falls back to a not-found page, keeping the shell', () => {
    renderAt('/nope')

    expect(screen.getByRole('heading', { name: 'Not found' })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument()
  })
})
