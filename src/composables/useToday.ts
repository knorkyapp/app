import { onScopeDispose, readonly, ref } from 'vue'
import { localDay } from '@/utils/dueDate'
import { clockNow } from '@/utils/clock'

// Today's local day (YYYY-MM-DD), shared by every caller and moved on at
// midnight, so a "due today" label turns into "overdue" without a reload. A
// device that slept past midnight catches up when the page is shown again.
const today = ref(localDay())
let users = 0
let timer: ReturnType<typeof setTimeout> | null = null

function refresh() {
  today.value = localDay()
}

function msToMidnight(): number {
  const now = new Date(clockNow())
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return next.getTime() - now.getTime() + 1_000
}

function schedule() {
  timer = setTimeout(() => {
    refresh()
    schedule()
  }, msToMidnight())
}

function onVisible() {
  if (document.visibilityState === 'visible') refresh()
}

export function useToday() {
  if (users++ === 0) {
    refresh()
    schedule()
    document.addEventListener('visibilitychange', onVisible)
  }
  onScopeDispose(() => {
    if (--users > 0) return
    if (timer) clearTimeout(timer)
    timer = null
    document.removeEventListener('visibilitychange', onVisible)
  })
  return readonly(today)
}
