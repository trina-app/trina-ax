// What the composer's engine / model picker may offer this person (GET /api/engines). The engine and model are the
// admin's choice (Admin > AI providers): owner and admins always pick; other people only when the admin allows them.
// Everyone else never sees a picker and never sends an engine or model (the server would refuse it).
import { create } from 'zustand'
import type { Effort, EngineId } from '@mycel/shared/api'
import { api, API } from '../lib/api'

/** `efforts`: the levels this model takes where they are fewer than its engine's (Local Claude Code); `older`: folded
 * under "Show more" */
type Models = { id: string; label: string; efforts?: Effort[]; older?: true }[]

interface EnginesState {
  loaded: boolean
  canChoose: boolean
  /** engines this person may pick (switched on), in order; never Local Claude Code (`local`) */
  engines: EngineId[]
  /** Local Claude Code when it is switched on for this person (ChatEngines `local`): offered only in a chat where it
   * runs, the person's own private chat in the desktop app (pages/Chat.tsx localEngineHere) */
  local: EngineId[]
  models: Partial<Record<EngineId, Models>>
  defaultEngine: EngineId
  defaultModel: string | null
  /** the team's default depth (null = 보통) */
  defaultEffort: Effort | null
  /** the engines that take a depth (빠르게 · 보통 · 꼼꼼하게: Claude Code, Codex; not the API engine) */
  effort: Partial<Record<EngineId, boolean>>
  /** the levels each engine takes, lowest first (an older server: Low, Medium, High for an engine with `effort`) */
  efforts: Partial<Record<EngineId, Effort[]>>
  /** how this person's connection of an engine is paid, for the model hints: a subscription's limits or an API key's cost */
  billing: Partial<Record<EngineId, 'limit' | 'cost'>>
  load: (force?: boolean) => Promise<void>
  /** signed out, or another person signed in in this window: nothing of the last person's list stays */
  reset: () => void
}

// the request on its way: everything that asks while it is (each answer's "answered by" button) waits for that one
let loading: Promise<void> | null = null
/** the last read failed: no picker is shown, and the next load() asks again (instead of keeping that until a reload) */
let failed = false
/** bumped by reset: an answer to a request made before it (the last person's) is dropped */
let generation = 0

const EMPTY = { loaded: false, canChoose: false, engines: [] as EngineId[], local: [] as EngineId[], models: {}, defaultEngine: 'claude-code' as EngineId, defaultModel: null, defaultEffort: null, effort: {}, efforts: {}, billing: {} }

export const useEngines = create<EnginesState>((set, get) => ({
  ...EMPTY,
  load(force) {
    if (get().loaded && !failed && !force) return Promise.resolve()
    if (loading && !force) return loading
    const gen = generation
    const run: Promise<void> = api.call(API.chatEngines).then((r) => {
      if (gen !== generation) return
      const models: EnginesState['models'] = {}
      const effort: EnginesState['effort'] = {}
      const efforts: EnginesState['efforts'] = {}
      const billing: EnginesState['billing'] = {}
      for (const e of r.engines) {
        models[e.id] = e.models
        if (e.effort) { effort[e.id] = true; efforts[e.id] = e.efforts ?? ['quick', 'normal', 'thorough'] }
        if (e.billing) billing[e.id] = e.billing
      }
      failed = false
      // Local Claude Code (`local`) apart: offered only where it runs (a new chat, Settings' default and "retry with
      // another model" never list it)
      set({ loaded: true, canChoose: r.canChoose, engines: r.engines.filter((e) => !e.local).map((e) => e.id), local: r.engines.filter((e) => e.local).map((e) => e.id), models, defaultEngine: r.defaultEngine, defaultModel: r.defaultModel, defaultEffort: r.defaultEffort ?? null, effort, efforts, billing })
    }, () => {
      if (gen !== generation) return
      failed = true
      set({ loaded: true, canChoose: false, engines: [], local: [], models: {}, effort: {}, efforts: {}, billing: {} })
    }).finally(() => {
      if (loading === run) loading = null
    })
    loading = run
    return run
  },
  reset() {
    generation++
    loading = null
    failed = false
    set({ ...EMPTY })
  },
}))
