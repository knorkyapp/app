import { computed, ref, watch } from 'vue'

// The action strip of a task card on a phone (TaskTitleCell): the ⋯ button
// slides it over the title, with +, the star and the sun. One card has it open
// at a time; a tap outside that card, a scroll or Escape closes it.

const openId = ref<string | null>(null)

function closeOnOutside(e: Event): void {
  const card = (e.target as Element | null)?.closest?.('[data-task-id]')
  if (card?.getAttribute('data-task-id') !== openId.value) openId.value = null
}
function close(): void {
  openId.value = null
}
function closeOnEscape(e: Event): void {
  if ((e as KeyboardEvent).key === 'Escape') close()
}

// the listeners exist only while a strip is open
watch(openId, (id, before) => {
  if (typeof document === 'undefined' || !id === !before) return
  const method = id ? 'addEventListener' : 'removeEventListener'
  document[method]('pointerdown', closeOnOutside, true)
  document[method]('scroll', close, true)
  document[method]('keydown', closeOnEscape)
})

export function useCardStrip(taskId: () => string) {
  const open = computed(() => openId.value === taskId())
  return {
    open,
    toggle: () => (openId.value = open.value ? null : taskId()),
    close,
  }
}
