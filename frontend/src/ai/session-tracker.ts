/**
 * Session-scoped usage and cost aggregation (Phase 1).
 *
 * One tracker per chat session. It answers the two questions the UI asks all the
 * time — "what has this session cost so far?" and "which model spent it?" — by
 * accumulating every `usage` block the client hands back. Pricing lives in
 * `cost.ts`; the tracker only sums.
 *
 * Sums stay per bucket, never averaged: cache-hit and cache-miss prompt tokens are
 * added up separately, because a blended "input rate" mis-reports spend as the hit
 * rate drifts over a long session.
 */
import { estimateCost, formatUsd, roundUsd, splitPromptTokens, type CostBreakdown } from './cost'
import { CANONICAL_MODEL_IDS, type CanonicalModelId, type DeepSeekUsage } from './types'

/** One recorded call: which model, when, what it used and what it cost. */
export interface SessionTurn {
  model: CanonicalModelId
  /** Epoch ms from the tracker's clock (injectable so tests are deterministic). */
  at: number
  usage?: DeepSeekUsage
  cost: CostBreakdown
}

/**
 * Anything the client returns that can be recorded — `DeepSeekCompletion` and
 * `StreamResult` both satisfy this structurally.
 */
export interface RecordableResult {
  model: CanonicalModelId
  usage?: DeepSeekUsage
  cost?: CostBreakdown
}

/** Running totals over one bucket (a single model, or the whole session). */
export interface UsageAccumulator {
  turns: number
  promptTokens: number
  cacheHitTokens: number
  cacheMissTokens: number
  completionTokens: number
  totalTokens: number
  costUsd: number
}

export interface ModelUsageTotals extends UsageAccumulator {
  model: CanonicalModelId
}

export interface SessionUsageTotals extends UsageAccumulator {
  /** Every canonical model is present, zeroed until it is used. */
  byModel: Record<CanonicalModelId, ModelUsageTotals>
}

export interface SessionUsageTrackerOptions {
  /** Clock seam for `SessionTurn.at`; defaults to `Date.now`. */
  now?: () => number
}

interface TokenCounts {
  promptTokens: number
  cacheHitTokens: number
  cacheMissTokens: number
  completionTokens: number
  totalTokens: number
}

/** Zeroed accumulator — every read path starts from a full, predictable shape. */
function emptyAccumulator(): UsageAccumulator {
  return {
    turns: 0,
    promptTokens: 0,
    cacheHitTokens: 0,
    cacheMissTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    costUsd: 0,
  }
}

/** The five counters one `usage` block contributes; all zero when it is missing. */
function tokenCountsOf(usage?: DeepSeekUsage): TokenCounts {
  if (!usage) {
    return {
      promptTokens: 0,
      cacheHitTokens: 0,
      cacheMissTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    }
  }

  const { cacheHitTokens, cacheMissTokens } = splitPromptTokens(usage)

  return {
    promptTokens: usage.prompt_tokens,
    cacheHitTokens,
    cacheMissTokens,
    completionTokens: usage.completion_tokens,
    totalTokens: usage.total_tokens,
  }
}

function accumulate(bucket: UsageAccumulator, tokens: TokenCounts, costUsd: number): void {
  bucket.turns += 1
  bucket.promptTokens += tokens.promptTokens
  bucket.cacheHitTokens += tokens.cacheHitTokens
  bucket.cacheMissTokens += tokens.cacheMissTokens
  bucket.completionTokens += tokens.completionTokens
  bucket.totalTokens += tokens.totalTokens
  bucket.costUsd += costUsd
}

/**
 * Accumulates spend for one chat session.
 *
 * Not a singleton: the app shell creates one per session so "reset the session"
 * and "new window" stay the same operation. `totals` is recomputed from the
 * recorded turns on every read, so it can never drift from `turns()`.
 */
export class SessionUsageTracker {
  private readonly clock: () => number
  private readonly history: SessionTurn[] = []

  constructor(options: SessionUsageTrackerOptions = {}) {
    this.clock = options.now ?? (() => Date.now())
  }

  /** How many calls have been recorded. */
  get turnCount(): number {
    return this.history.length
  }

  /** Recorded turns, oldest first (a copy — mutate only through `record()`). */
  turns(): readonly SessionTurn[] {
    return [...this.history]
  }

  /**
   * Records one call and returns its cost breakdown.
   *
   * A call whose `usage` is missing is still counted as a turn — it consumed
   * latency and retry budget even if the API reported no tokens — but contributes
   * zero tokens and zero cost.
   */
  record(model: CanonicalModelId, usage?: DeepSeekUsage): CostBreakdown {
    return this.push({ model, at: this.clock(), usage, cost: estimateCost(usage, model) })
  }

  /**
   * Records a client result, reusing the `cost` it already carries (the client
   * prices every response that has `usage`) instead of re-deriving it.
   */
  recordResult(result: RecordableResult): CostBreakdown {
    const cost = result.cost ?? estimateCost(result.usage, result.model)

    return this.push({ model: result.model, at: this.clock(), usage: result.usage, cost })
  }

  /** Snapshot of everything recorded so far. */
  get totals(): SessionUsageTotals {
    const byModel = {} as Record<CanonicalModelId, ModelUsageTotals>
    for (const model of CANONICAL_MODEL_IDS) {
      byModel[model] = { model, ...emptyAccumulator() }
    }

    const totals: SessionUsageTotals = { ...emptyAccumulator(), byModel }

    for (const turn of this.history) {
      const tokens = tokenCountsOf(turn.usage)
      accumulate(byModel[turn.model], tokens, turn.cost.totalUsd)
      accumulate(totals, tokens, turn.cost.totalUsd)
    }

    for (const model of CANONICAL_MODEL_IDS) {
      byModel[model].costUsd = roundUsd(byModel[model].costUsd)
    }
    totals.costUsd = roundUsd(totals.costUsd)

    return totals
  }

  /**
   * One-line, human-readable summary of the session — for a status bar, a debug
   * readout or a bug report.
   *
   * Built from `totals`, so the string can never disagree with the numbers: e.g.
   * `2 calls · 3,000 tokens · $0.002268 · deepseek-flash ×1, deepseek-v4-pro ×1`.
   * Only models that were actually used are listed, and an untouched session says
   * so instead of reporting a meaningless zero row.
   */
  summary(): string {
    const totals = this.totals

    if (totals.turns === 0) return 'No calls recorded yet.'

    const models = CANONICAL_MODEL_IDS.filter((model) => totals.byModel[model].turns > 0)
      .map((model) => `${model} ×${totals.byModel[model].turns}`)
      .join(', ')

    const calls = `${totals.turns} ${totals.turns === 1 ? 'call' : 'calls'}`
    const tokens = `${totals.totalTokens.toLocaleString('en-US')} tokens`

    return `${calls} · ${tokens} · ${formatUsd(totals.costUsd)} · ${models}`
  }

  /** Starts a new session: drops every recorded turn (the instance stays usable). */
  reset(): void {
    this.history.length = 0
  }

  private push(turn: SessionTurn): CostBreakdown {
    this.history.push(turn)
    return turn.cost
  }
}
