/**
 * What the writer currently has open: one project, one chapter, one scene (Phase 2).
 *
 * This is **selection**, not persistence. DATA_MODEL.md §1 says a value that must survive
 * a reload belongs to exactly one stored row; "which scene is on screen" is not such a
 * value. It is rebuilt on every launch from the outline (first project → first chapter →
 * first scene), so it is kept in memory where it costs nothing, cannot go stale against
 * the database, and cannot disagree with the row it points at after an import or a cascade
 * delete. Nothing here is written to `localStorage` and nothing should be: a remembered
 * scene id that no longer exists is exactly the kind of ghost that makes an app feel broken.
 *
 * Every id is stored as `string | null`, where `null` means "nothing is open" — never
 * `''`, never `undefined`. Blank ids are normalized to `null` here so that a stray
 * `''` from a `<select>` or a hand-built link cannot masquerade as a selection; the
 * repositories read ids the same way (§3.4).
 *
 * The three setters are deliberately **independent**: switching projects does not silently
 * clear the chapter and scene, because that cascade is a decision about the editor, not
 * about a value. Callers that move to another project call `clearActiveContext()` first —
 * an explicit operation, in the same spirit as the "no side effects" patch rules in §3.3.
 */
import { create } from 'zustand'

export interface AppState {
  /** The open project, or `null` for the project list. */
  activeProjectId: string | null
  /** The open chapter inside `activeProjectId`, or `null` for none. */
  activeChapterId: string | null
  /** The open scene inside `activeChapterId` — the one the editor and the AI work on. */
  activeSceneId: string | null

  /** Opens a project, or clears the selection with `null`. Leaves chapter/scene untouched. */
  setActiveProject: (id: string | null) => void
  /** Opens a chapter, or clears it with `null`. Leaves project/scene untouched. */
  setActiveChapter: (id: string | null) => void
  /** Opens a scene, or clears it with `null`. Leaves project/chapter untouched. */
  setActiveScene: (id: string | null) => void
  /** Resets all three ids to `null` — "back to the project list", not a partial selection. */
  clearActiveContext: () => void
}

/**
 * `null` for "no selection", including a blank or whitespace-only id.
 *
 * Mirrors the repositories: an id that trims to nothing is not an id, and treating it as
 * one would send a query for `''` and then render an empty editor instead of a list.
 */
function normalizeId(id: string | null): string | null {
  if (id === null) return null
  const trimmed = id.trim()
  return trimmed === '' ? null : trimmed
}

/** The one description of "nothing is open", shared by the initial state and the reset. */
const EMPTY_SELECTION = {
  activeProjectId: null,
  activeChapterId: null,
  activeSceneId: null,
} as const

export const useAppStore = create<AppState>()((set) => ({
  ...EMPTY_SELECTION,

  setActiveProject: (id) => set({ activeProjectId: normalizeId(id) }),
  setActiveChapter: (id) => set({ activeChapterId: normalizeId(id) }),
  setActiveScene: (id) => set({ activeSceneId: normalizeId(id) }),

  clearActiveContext: () => set({ ...EMPTY_SELECTION }),
}))

/*
 * Selectors, for components that need one id each.
 *
 * `useAppStore()` with no selector subscribes to the whole object and re-renders on every
 * change; a component that only needs `activeSceneId` should call
 * `useAppStore(selectActiveSceneId)`. To read two or three ids at once, wrap them in
 * `useShallow(...)` from `zustand/react/shallow` — a bare object selector makes a new
 * reference on every store change and would re-render forever.
 */
export const selectActiveProjectId = (state: AppState): string | null => state.activeProjectId
export const selectActiveChapterId = (state: AppState): string | null => state.activeChapterId
export const selectActiveSceneId = (state: AppState): string | null => state.activeSceneId
