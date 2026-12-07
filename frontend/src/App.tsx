/**
 * DWS frontend shell and routes (Phase 1).
 *
 * Routing is declared here, with `BrowserRouter` mounted in `main.tsx`, so tests can
 * render `<App />` inside a `MemoryRouter` and drive any URL without touching the
 * history API.
 *
 * | path                 | element                  |
 * | -------------------- | ------------------------ |
 * | `/`                  | `HomePage` (placeholder) |
 * | `/settings/provider` | `ProviderSettingsPage`   |
 * | `/dev/provider-test` | `ProviderTestPage` (dev-only harness) |
 *
 * Everything else falls through to a small not-found page rather than a blank
 * screen. The legacy PyQt application in the repository root is untouched by any of
 * this. `/dev/provider-test` renders only in a development build: in production the
 * page redirects itself to `/`, so a shipped bundle carries no harness.
 */
import { Link, Route, Routes } from 'react-router-dom'

import { ProviderSettingsPage } from '@/components/provider-settings/ProviderSettingsPage'
import { HomePage } from '@/pages/home/HomePage'
import { ProviderTestPage } from '@/pages/provider-test/ProviderTestPage'

function NotFoundPage() {
  return (
    <main className="not-found">
      <h1>Not found</h1>
      <p>
        That route does not exist yet. Start from <Link to="/">the home page</Link>.
      </p>
    </main>
  )
}

function App() {
  return (
    <div className="app-shell">
      <header className="app-shell__header">
        <h1>DeepSeek Writing Studio</h1>
        <nav className="app-shell__nav" aria-label="Primary">
          <Link to="/">Home</Link>
          <Link to="/settings/provider">Provider settings</Link>
          <Link to="/dev/provider-test">Provider test</Link>
        </nav>
      </header>

      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/settings/provider" element={<ProviderSettingsPage />} />
        <Route path="/dev/provider-test" element={<ProviderTestPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </div>
  )
}

export default App
