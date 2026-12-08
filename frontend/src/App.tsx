/**
 * DWS frontend shell and routes.
 *
 * Routing is declared here, with `BrowserRouter` mounted in `main.tsx`, so tests can
 * render `<App />` inside a `MemoryRouter` and drive any URL without touching the
 * history API.
 *
 * | path                 | element                        |
 * | -------------------- | ------------------------------ |
 * | `/`                  | `DashboardPage` (project library) |
 * | `/project/:projectId`| `ProjectWorkspace` (outline + open scene) |
 * | `/settings/provider` | `ProviderSettingsPage`         |
 * | `/dev/provider-test` | `ProviderTestPage` (dev-only harness) |
 *
 * Everything else falls through to a small not-found page rather than a blank
 * screen. The legacy PyQt application in the repository root is untouched by any of
 * this. `/dev/provider-test` renders only in a development build: in production the
 * page redirects itself to `/`, so a shipped bundle carries no harness.
 *
 * `/project/:projectId` reads the id from the URL rather than from a click handler, so a
 * pasted link, a reload and a middle-clicked card all land in the same place. The
 * workspace records that id in `useAppStore` on mount; the editor pane itself is Phase 3.
 */
import { Link, Route, Routes } from 'react-router-dom'

import { ProviderSettingsPage } from '@/components/provider-settings/ProviderSettingsPage'
import { DashboardPage } from '@/pages/dashboard/DashboardPage'
import { ProjectWorkspace } from '@/pages/project/ProjectWorkspace'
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

/**
 * The shell: one header, one route per surface.
 *
 * `/project/:projectId` is a real surface now — `ProjectWorkspace` — rather than the
 * scaffold that used to keep a dashboard card from dead-ending.
 */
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
        <Route path="/" element={<DashboardPage />} />
        <Route path="/project/:projectId" element={<ProjectWorkspace />} />
        <Route path="/settings/provider" element={<ProviderSettingsPage />} />
        <Route path="/dev/provider-test" element={<ProviderTestPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </div>
  )
}

export default App
