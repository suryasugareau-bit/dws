/**
 * `/` — the project library (Phase 2).
 *
 * The first screen that reads the manuscript stores, so it is also the first place the
 * data layer and the UI meet. Three rules it follows:
 *
 *  - **One subscription, not a fetch-on-mount.** `useLiveQuery()` re-runs the query
 *    whenever `projects` changes, so a project created in the modal (or deleted in another
 *    tab) appears and disappears without a manual refresh, and there is no "stale list after
 *    a write" bug to chase later.
 *  - **Loading, empty and broken are three different screens.** `useLiveQuery` returns
 *    `undefined` until the first answer resolves (loading), the repositories return `[]` for
 *    an empty library, and a blocked/evicted IndexedDB *rejects* — which `useLiveQuery`
 *    re-throws during render (see `dexie-react-hooks`'s `useObservable`). The querier
 *    therefore catches and reports the failure as data, because a writer must never be told
 *    "you have no books" when the truth is "the database is unreachable" (§3.4).
 *  - **Cards are links.** Navigation uses React Router's `Link` rather than
 *    `useNavigate()`: a real `href` keeps middle-click, "open in new tab" and "copy link"
 *    working, and keyboard focus comes for free. The click also records the open project in
 *    `useAppStore`, so the editor the route leads to knows what to load.
 */
import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'

import { listAllProjects } from '@/data/repositories/projects.repo'
import type { Project } from '@/data/types'
import { selectActiveProjectId, useAppStore } from '@/store/useAppStore'

import { NewProjectModal } from './NewProjectModal'

/** Shown where a project has no blurb, so cards keep a constant shape. */
const NO_DESCRIPTION = 'No description yet.'

/** The project list, or the reason it could not be read. */
type LibraryState =
  | { status: 'ready'; projects: Project[] }
  | { status: 'error'; message: string }

/**
 * "Last updated" in the reader's own format and timezone.
 *
 * Built once: constructing an `Intl.DateTimeFormat` per card is the slow part, and a
 * library re-renders on every keystroke in the modal's title field.
 */
const LAST_UPDATED_FORMAT = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

function formatLastUpdated(timestamp: number): string {
  return LAST_UPDATED_FORMAT.format(new Date(timestamp))
}

export function DashboardPage() {
  const [isCreating, setIsCreating] = useState(false)
  const activeProjectId = useAppStore(selectActiveProjectId)
  const setActiveProject = useAppStore((state) => state.setActiveProject)

  // Stable, so the dialog's document-level Escape listener is not re-bound on every
  // keystroke in the title field.
  const closeModal = useCallback(() => setIsCreating(false), [])

  const library = useLiveQuery<LibraryState>(async () => {
    try {
      // `listAllProjects()` defaults to the app-wide `db`; `useLiveQuery` tracks the stores
      // that query touches, which is what makes the grid react to writes.
      return { status: 'ready', projects: await listAllProjects() }
    } catch (error) {
      // Storage-level failure. Reported, never disguised as an empty library.
      return {
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      }
    }
  }, [])

  return (
    <main className="dashboard">
      <div className="dashboard__header">
        <div>
          <h2>Your library</h2>
          <p className="dashboard__intro">
            Every book in this browser. Nothing leaves the machine unless you ask the
            model to read it.
          </p>
        </div>
        <button type="button" className="dashboard__new" onClick={() => setIsCreating(true)}>
          + New Project
        </button>
      </div>

      {library === undefined ? (
        <p className="dashboard__status" role="status">
          Opening your library…
        </p>
      ) : library.status === 'error' ? (
        <p className="dashboard__error" role="alert">
          Your library could not be opened: {library.message}. Reload the page to try
          again — your writing is still in the database.
        </p>
      ) : library.projects.length === 0 ? (
        <p className="dashboard__empty">No projects yet. Create your first novel!</p>
      ) : (
        <ul className="project-grid">
          {library.projects.map((project) => (
            <li key={project.id}>
              <article
                className={
                  project.id === activeProjectId
                    ? 'project-card project-card--active'
                    : 'project-card'
                }
              >
                <h3 className="project-card__title">
                  {/* The whole card is clickable via a stretched pseudo-element; the link
                      stays a normal inline link for assistive technology and middle-click. */}
                  <Link
                    className="project-card__link"
                    to={`/project/${project.id}`}
                    onClick={() => setActiveProject(project.id)}
                  >
                    {project.title}
                  </Link>
                </h3>
                <p className="project-card__description">
                  {project.description === '' ? NO_DESCRIPTION : project.description}
                </p>
                <p className="project-card__meta">
                  Last updated{' '}
                  <time dateTime={new Date(project.updatedAt).toISOString()}>
                    {formatLastUpdated(project.updatedAt)}
                  </time>
                </p>
              </article>
            </li>
          ))}
        </ul>
      )}

      <NewProjectModal open={isCreating} onClose={closeModal} />
    </main>
  )
}
