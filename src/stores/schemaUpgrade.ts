import { defineStore } from 'pinia'
import { ref } from 'vue'
import { createLogger } from '@/utils/log'

const log = createLogger('sync')

/** What the upgrade dialog shows while changes go up before a rebuild. */
export interface UpgradeHold {
  /** Changes that waited when the upgrade began. */
  pending: number
  /** Still waiting now. */
  remaining: number
  /** An upload is running. */
  uploading: boolean
  /** Why the last upload stopped; null while one runs or none has failed. */
  error: string | null
}

/** The user's way on after a failed upload. */
export type UpgradeAnswer = 'retry' | 'keep'

/**
 * The web app's database is rebuilt for a new schema at launch, and the
 * changes still waiting to upload go up first (`src/sync/web/schemaUpgrade.ts`).
 * This store is how that launch step and the dialog in front of the app
 * talk: the step sets `hold`, the dialog shows it and, once an upload has
 * failed, answers through `answer`. Nothing else happens meanwhile: the
 * repository does not open until the step resolves.
 */
export const useSchemaUpgradeStore = defineStore('schemaUpgrade', () => {
  const hold = ref<UpgradeHold | null>(null)
  let answered: ((answer: UpgradeAnswer) => void) | null = null

  /**
   * The rebuild waits for the server, which cannot be reached
   * (`src/sync/web/currentBuild.ts`): the dialog says so.
   */
  const needsConnection = ref(false)
  let askAgain: (() => void) | null = null

  /** Asks the server again now; with nothing waiting, ignored. */
  function retryConnection(): void {
    askAgain?.()
  }

  /** Shows the dialog until `retryConnection()` is called, or `ms` have passed. */
  async function waitForConnection(ms: number): Promise<void> {
    needsConnection.value = true
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms)
      askAgain = () => {
        clearTimeout(timer)
        resolve()
      }
    })
    askAgain = null
  }

  /** The user's answer to a failed upload; with no question open, ignored. */
  function answer(choice: UpgradeAnswer): void {
    const resolve = answered
    answered = null
    resolve?.(choice)
  }

  /**
   * Runs `upload` until it gets through, or the user chooses to keep what is
   * left in the not-saved list. Resolves once the rebuild may go on.
   */
  async function uploadBeforeRebuild(
    pending: number,
    upload: (onProgress: (remaining: number) => void) => Promise<void>,
  ): Promise<void> {
    let state: UpgradeHold = { pending, remaining: pending, uploading: true, error: null }
    const show = (next: Partial<UpgradeHold>) => {
      state = { ...state, ...next }
      hold.value = state
    }
    show({})
    try {
      for (;;) {
        try {
          await upload((remaining) => show({ remaining }))
          return
        } catch (err) {
          log.warn('could not upload the waiting changes before the rebuild', err)
          show({ uploading: false, error: err instanceof Error ? err.message : String(err) })
          const choice = await new Promise<UpgradeAnswer>((resolve) => (answered = resolve))
          if (choice === 'keep') return
          show({ uploading: true, error: null })
        }
      }
    } finally {
      answered = null
      hold.value = null
    }
  }

  return {
    hold,
    answer,
    uploadBeforeRebuild,
    needsConnection,
    retryConnection,
    waitForConnection,
  }
})
