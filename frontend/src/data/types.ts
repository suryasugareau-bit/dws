/**
 * The manuscript model (Phase 2).
 *
 * Four records describe a book: one {@link Project} per book, its {@link Chapter}s, the
 * {@link Scene}s inside those chapters, and the {@link CompendiumEntry}s the prompt
 * assembler is allowed to feed the model.
 *
 * **These are plain interfaces, not Zod schemas**, which is a deliberate departure from
 * `project-ai-settings.ts`. A settings row is untrusted on arrival — it round-trips
 * through `localStorage`, a hand-editable DevTools panel and an older app version — so
 * that module validates on both sides. A manuscript record is only ever produced by
 * `./repositories/*.repo.ts` (or, in a later phase, by an importer that parses first),
 * and the rules that actually matter for it are enforced there: ids are non-empty,
 * `order` is a finite number, a blank title falls back to a placeholder, and `content`
 * is never trimmed. Keeping these shapes runtime-free also means `db.ts` can type five
 * tables — and a component can import a repository — without dragging a validator into
 * the initial bundle.
 *
 * Four invariants hold across the whole model:
 *
 *  1. **`id` is a `crypto.randomUUID()` string.** Never reused, never derived from
 *     content: renaming a chapter must not move it, and a scene must keep its identity
 *     while the writer retypes every word of it.
 *  2. **Timestamps are epoch milliseconds** (`Date.now()`), integers, so they sort
 *     numerically and survive IndexedDB's structured clone unchanged.
 *  3. **Parents are referenced by id, never nested.** A scene has to be readable — and
 *     autosavable — without loading its chapter, and renaming a chapter must not rewrite
 *     every scene beneath it.
 *  4. **`order` is a number, not an array index.** Reordering writes one row (the item
 *     that moved), not N; gaps are legal; the repositories append at `max + 1`.
 */

/**
 * The kinds of compendium record the legacy app kept in `compendium/*.json`.
 *
 * A closed union rather than a free string so the UI can render a fixed set of tabs and
 * the prompt assembler can word a section heading per type. `'other'` is the escape
 * hatch that keeps an imported record instead of dropping it.
 */
export type CompendiumEntryType = 'character' | 'place' | 'item' | 'lore' | 'other'

/**
 * Whether a compendium entry reaches the model without being asked for.
 *
 *  - `'always'` — prepended to every prompt that touches this project. Costs tokens on
 *    every request, so it is for the protagonist and the setting, not the whole cast.
 *  - `'on-demand'` — retrievable by the workshop/prompt layer, never injected unseen.
 *  - `'never'` — kept for the writer's reference only and withheld from the model, which
 *    is what a spoiler or a discarded draft needs.
 */
export type InjectionPolicy = 'always' | 'on-demand' | 'never'

/** A book. The root of the tree and the unit a project switcher lists. */
export interface Project {
  /** `crypto.randomUUID()`; primary key of the `projects` store. */
  id: string
  /** Shown in the switcher and the window title. Never empty — the repository supplies a placeholder. */
  title: string
  /** Free-form blurb, shown on the project card. `''` when the writer skipped it. */
  description: string
  /** Epoch milliseconds, stamped once by `createProject()` and never rewritten. */
  createdAt: number
  /** Epoch milliseconds, bumped by every `updateProject()`. Sorts a switcher by recency. */
  updatedAt: number
}

/**
 * A chapter: an ordering unit and a summary carrier, not a container of prose.
 *
 * The prose lives in {@link Scene}. Keeping the summary on the chapter is what lets the
 * prompt assembler describe a whole book from chapter summaries alone, instead of
 * dragging every scene into the context window.
 */
export interface Chapter {
  /** `crypto.randomUUID()`; primary key of the `chapters` store. */
  id: string
  /** Owning {@link Project}. Indexed, so a book's chapters load as one range read. */
  projectId: string
  /** Chapter heading. Never empty — the repository supplies a placeholder. */
  title: string
  /** One-paragraph recap used by the outline view and by prompt assembly. `''` when unset. */
  summary: string
  /**
   * Position within its project, ascending. A number (not an array index) so reordering
   * rewrites one row; gaps are legal because the repositories only ever append at
   * `max + 1`, and a future "insert between" can take a midpoint.
   */
  order: number
}

/**
 * A scene: the unit the editor opens, autosaves and the AI rewrites.
 *
 * "Scene" rather than "chapter body" because autosave granularity *is* the data model
 * here: a writer typing in scene 12 must not force a rewrite of the other 40.
 */
export interface Scene {
  /** `crypto.randomUUID()`; primary key of the `scenes` store. */
  id: string
  /** Owning {@link Project}. Denormalised from the chapter so a whole book loads without a join. */
  projectId: string
  /** Owning {@link Chapter}. Indexed together with `order`, which is the reading order. */
  chapterId: string
  /** Scene label shown in the outline. Never empty — the repository supplies a placeholder. */
  title: string
  /**
   * The prose, verbatim. The one field the repositories never trim: leading indentation,
   * trailing blank lines and Markdown hard breaks belong to the writer, not to us.
   */
  content: string
  /** Position within its chapter, ascending. Same rules as {@link Chapter.order}. */
  order: number
  /**
   * Whitespace-delimited word count of {@link content}, maintained by
   * `createScene()` / `updateScene()` (see `countWords()`).
   *
   * Cached-and-derived rather than computed on demand because the outline and the
   * session statistics need totals for a whole book without loading every scene body.
   */
  wordCount: number
  /**
   * Reasoning traces the writer chose to keep for this scene, oldest first.
   *
   * `deepseek-v4-pro` streams a `reasoning_content` trace beside its answer, and the AI output
   * pane offers "Save reasoning", which appends the finished trace here instead of letting it
   * vanish with the buffer. An array rather than one string because a scene is usually re-asked
   * several times and the earlier attempts are worth as much as the last one; appending rewrites
   * the same single row either way.
   *
   * Not indexed: the log is read as part of its own row and never queried across scenes, so it is
   * a plain field rather than a store. Rows written before the field existed read as `[]` —
   * `normalizeReasoningLog()` in `scenes.repo.ts` is what makes that true, which is why adding it
   * needed no schema version bump.
   */
  reasoningLog: string[]
  /** Epoch milliseconds of the last content or metadata change. Drives "recently edited". */
  updatedAt: number
}

/**
 * One compendium record: a character, a place, an item, a piece of lore.
 *
 * Flat instead of one table per type because the query that matters is "everything in
 * this project", and because `type` is already indexed: filtering the cast out of the
 * compendium is a range read, not a different store.
 */
export interface CompendiumEntry {
  /** `crypto.randomUUID()`; primary key of the `compendium` store. */
  id: string
  /** Owning {@link Project}. */
  projectId: string
  /** Which tab the entry lives under. */
  type: CompendiumEntryType
  /** Display name — "Mira Vale", "The Salt Flats". Indexed with `projectId` for name lookups. */
  name: string
  /** The entry body: traits, history, rules of the world. `''` when the writer only stubbed it out. */
  description: string
  /** Whether prompt assembly may inject this entry; see {@link InjectionPolicy}. */
  injectionPolicy: InjectionPolicy
}
