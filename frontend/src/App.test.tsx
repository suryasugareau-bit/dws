import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// Imported through the `@` alias on purpose: this test fails loudly if the
// alias ever drifts between vite.config.ts and tsconfig.app.json.
import App from '@/App'
import { db } from '@/data/db'

/** Routes are exercised through `MemoryRouter`; `main.tsx` owns the real history. */
function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

// `/` is now the project library and `/project/:projectId` reads the outline, so both touch
// IndexedDB. An empty store is the state these route tests assert; fake-indexeddb is
// in-memory per worker.
beforeEach(async () => {
  await db.projects.clear()
  await db.chapters.clear()
  await db.scenes.clear()
})

afterEach(async () => {
  await db.projects.clear()
  await db.chapters.clear()
  await db.scenes.clear()
})

describe('App routes', () => {
  it('renders the shell heading and primary nav on every route', () => {
    renderAt('/settings/provider')

    expect(screen.getByRole('heading', { name: 'DeepSeek Writing Studio' })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument()
  })

  it('renders the project library at /', async () => {
    renderAt('/')

    expect(screen.getByRole('heading', { name: 'Your library' })).toBeInTheDocument()
    expect(await screen.findByText('No projects yet. Create your first novel!')).toBeInTheDocument()
  })

  it('routes /project/:projectId to the workspace, which reports an unknown id', async () => {
    renderAt('/project/abc-123')

    // The id is real input as far as the workspace is concerned: it is read from the URL and
    // looked up, so a card for a deleted project gets a way home instead of an empty outline.
    expect(await screen.findByRole('heading', { name: 'Project not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to your library' })).toHaveAttribute('href', '/')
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
