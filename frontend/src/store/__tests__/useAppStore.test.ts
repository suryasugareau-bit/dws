// The store is a module-level singleton, so every test starts from `clearActiveContext()`:
// an id left behind by an earlier test would make the next "starts empty" assertion pass
// for the wrong reason.
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import {
  selectActiveChapterId,
  selectActiveProjectId,
  selectActiveSceneId,
  useAppStore,
} from '../useAppStore'

/** Reads the three ids at once, for assertions about what an action left alone. */
function selection() {
  const { activeProjectId, activeChapterId, activeSceneId } = useAppStore.getState()
  return { activeProjectId, activeChapterId, activeSceneId }
}

beforeEach(() => {
  useAppStore.getState().clearActiveContext()
})

describe('initial state', () => {
  it('has nothing open', () => {
    expect(selection()).toEqual({
      activeProjectId: null,
      activeChapterId: null,
      activeSceneId: null,
    })
  })
})

describe('setActiveProject', () => {
  it('opens a project and leaves the chapter and scene alone', () => {
    useAppStore.getState().setActiveChapter('chapter-1')
    useAppStore.getState().setActiveScene('scene-1')

    useAppStore.getState().setActiveProject('project-1')

    // Independent setters by design: the cascade is `clearActiveContext()` (see the module
    // comment), so a caller moving between projects opts into it instead of guessing.
    expect(selection()).toEqual({
      activeProjectId: 'project-1',
      activeChapterId: 'chapter-1',
      activeSceneId: 'scene-1',
    })
  })

  it('closes the project on null', () => {
    useAppStore.getState().setActiveProject('project-1')
    useAppStore.getState().setActiveProject(null)

    expect(useAppStore.getState().activeProjectId).toBeNull()
  })
})

describe('setActiveChapter', () => {
  it('opens a chapter without touching the project or the scene', () => {
    useAppStore.getState().setActiveProject('project-1')
    useAppStore.getState().setActiveScene('scene-1')

    useAppStore.getState().setActiveChapter('chapter-1')

    expect(selection()).toEqual({
      activeProjectId: 'project-1',
      activeChapterId: 'chapter-1',
      activeSceneId: 'scene-1',
    })
  })

  it('closes the chapter on null', () => {
    useAppStore.getState().setActiveChapter('chapter-1')
    useAppStore.getState().setActiveChapter(null)

    expect(useAppStore.getState().activeChapterId).toBeNull()
  })
})

describe('setActiveScene', () => {
  it('opens a scene without touching the project or the chapter', () => {
    useAppStore.getState().setActiveProject('project-1')
    useAppStore.getState().setActiveChapter('chapter-1')

    useAppStore.getState().setActiveScene('scene-1')

    expect(selection()).toEqual({
      activeProjectId: 'project-1',
      activeChapterId: 'chapter-1',
      activeSceneId: 'scene-1',
    })
  })

  it('closes the scene on null', () => {
    useAppStore.getState().setActiveScene('scene-1')
    useAppStore.getState().setActiveScene(null)

    expect(useAppStore.getState().activeSceneId).toBeNull()
  })
})

describe('id normalization', () => {
  it('treats a blank id as no selection', () => {
    // What an empty `<select>` value, a hand-built link or a cleared text field yields.
    useAppStore.getState().setActiveProject('   ')
    useAppStore.getState().setActiveChapter('')
    useAppStore.getState().setActiveScene('\n\t ')

    expect(selection()).toEqual({
      activeProjectId: null,
      activeChapterId: null,
      activeSceneId: null,
    })
  })

  it('trims padding but keeps a real id intact', () => {
    useAppStore.getState().setActiveScene('  scene-1  ')

    expect(useAppStore.getState().activeSceneId).toBe('scene-1')
  })
})

describe('clearActiveContext', () => {
  it('resets all three ids at once', () => {
    useAppStore.getState().setActiveProject('project-1')
    useAppStore.getState().setActiveChapter('chapter-1')
    useAppStore.getState().setActiveScene('scene-1')

    useAppStore.getState().clearActiveContext()

    expect(selection()).toEqual({
      activeProjectId: null,
      activeChapterId: null,
      activeSceneId: null,
    })
  })

  it('is safe to call when nothing is open', () => {
    expect(() => useAppStore.getState().clearActiveContext()).not.toThrow()
    expect(useAppStore.getState().activeProjectId).toBeNull()
  })
})

describe('action identity', () => {
  it('keeps the same function references across state changes', () => {
    const { setActiveProject, setActiveChapter, setActiveScene, clearActiveContext } =
      useAppStore.getState()

    useAppStore.getState().setActiveProject('project-1')
    useAppStore.getState().clearActiveContext()

    // Effects and `useCallback` deps hold these; a fresh function per update would make
    // every `useEffect(..., [setActiveChapter])` fire whenever anything else changed.
    const state = useAppStore.getState()
    expect(state.setActiveProject).toBe(setActiveProject)
    expect(state.setActiveChapter).toBe(setActiveChapter)
    expect(state.setActiveScene).toBe(setActiveScene)
    expect(state.clearActiveContext).toBe(clearActiveContext)
  })
})

describe('selectors', () => {
  it('each read the id they name', () => {
    useAppStore.getState().setActiveProject('project-1')
    useAppStore.getState().setActiveChapter('chapter-1')
    useAppStore.getState().setActiveScene('scene-1')

    const state = useAppStore.getState()
    expect(selectActiveProjectId(state)).toBe('project-1')
    expect(selectActiveChapterId(state)).toBe('chapter-1')
    expect(selectActiveSceneId(state)).toBe('scene-1')
  })

  it('re-render a subscriber when its own id changes', () => {
    const { result } = renderHook(() => useAppStore(selectActiveSceneId))

    expect(result.current).toBeNull()

    act(() => useAppStore.getState().setActiveScene('scene-1'))

    expect(result.current).toBe('scene-1')
  })

  it('leave a subscriber alone when a different id changes', () => {
    let renders = 0
    const { result } = renderHook(() => {
      renders += 1
      return useAppStore(selectActiveProjectId)
    })
    const rendersBefore = renders

    act(() => useAppStore.getState().setActiveScene('scene-1'))

    // The whole point of selecting one field: typing in a scene must not re-render the
    // outline that only cares which project is open.
    expect(renders).toBe(rendersBefore)
    expect(result.current).toBeNull()
  })
})
