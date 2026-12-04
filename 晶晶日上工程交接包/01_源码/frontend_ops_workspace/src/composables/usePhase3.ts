import { onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { ApiError, asApiError } from '@/api/client'
import { Phase3Commands, command, type Phase3Identity } from '@/api/modules/phase3'
import { useSessionStore } from '@/stores/session'

export function usePhase3(reset: () => void, scope: () => string) {
  const session = useSessionStore()
  const busy = ref(false)
  const error = shallowRef<ApiError | null>(null)
  const pending = ref(false)
  let controller = new AbortController()
  let commands = new Phase3Commands()
  const identity = (): Phase3Identity => ({ token: session.token ?? '', accountId: session.account?.id ?? '', partyId: session.selectedId ?? null })
  function clear() {
    controller.abort()
    controller = new AbortController()
    commands = new Phase3Commands()
    busy.value = pending.value = false
    error.value = null
    reset()
  }
  watch(() => [session.token, session.account?.id, session.selectedId, session.revision, scope()], clear, { flush: 'sync' })
  onBeforeUnmount(clear)

  async function run<T>(work: (i: Phase3Identity, signal: AbortSignal) => Promise<T>, use: (value: T) => void) {
    if (busy.value) return
    const captured = controller.signal
    busy.value = true
    error.value = null
    try {
      const value = await work(identity(), captured)
      if (!captured.aborted) use(value)
    } catch (e) {
      if (captured.aborted) return
      const failure = e instanceof Error && !(e instanceof ApiError)
        ? new ApiError({ status: 0, code: 'CLIENT_PHASE3', message: e.message })
        : asApiError(e)
      if ([401, 403, 404, 412, 428].includes(failure.status)) {
        commands = new Phase3Commands()
        pending.value = false
        reset()
      }
      error.value = failure
    } finally {
      if (!captured.aborted) busy.value = false
    }
  }

  async function write<T>(operation: ReturnType<typeof command> | null, use: (value: T) => void,
    before?: (i: Phase3Identity, signal: AbortSignal) => Promise<void>) {
    await run(async (i, signal) => {
      const current = commands
      await before?.(i, signal)
      signal.throwIfAborted()
      try { return await current.send<T>(i, operation, signal) }
      finally { if (!signal.aborted) pending.value = !!current.pending }
    }, use)
  }
  return { busy, error, pending, clear, run, write }
}
