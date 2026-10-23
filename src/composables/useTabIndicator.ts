import { computed, watch } from 'vue'
import { isTauri } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useSettingsStore } from '@/stores/settings'
import { renderBadgedIcon } from '@/utils/runningBadge'
import { useRunningTaskTitle } from '@/composables/useRunningTaskTitle'
import { createLogger } from '@/utils/log'

const log = createLogger('tab-indicator')

/**
 * Put in front of the title while a timer runs. A plain dot: a sign with an
 * emoji form, such as ⏸, is drawn as a coloured picture in a browser tab.
 */
export const RUNNING_MARK = '●'

/** The window or tab title: the running task after the dot (`running`, null when none runs). */
export function runningTitle(base: string, running: string | null): string {
  return running ? `${RUNNING_MARK} ${running} — ${base}` : base
}

/**
 * Web only: the browser tab's version of the desktop's taskbar badge. While a
 * timer runs, the tab title names the running task after a dot and the
 * tab icon carries the pause badge in the user's indicator color; both go
 * back when it stops.
 */
export function useTabIndicator(): void {
  if (isTauri()) return
  const timer = useTimerStore()
  const settings = useSettingsStore()
  const running = computed(() => timer.runningEntries.length > 0)
  // The same words as the desktop's window title (`useDesktopTaskbar`).
  const runningTask = useRunningTaskTitle()

  const baseTitle = document.title
  const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'))
  const originals = links.map((l) => ({
    href: l.getAttribute('href'),
    type: l.getAttribute('type'),
  }))
  const source = links.find((l) => l.type === 'image/svg+xml') ?? links[0]
  let icon: Promise<HTMLImageElement | null> | null = null
  // A later change wins over a badge still waiting for the icon to load.
  let generation = 0

  function setIcons(href: string | null, type: string | null): void {
    links.forEach((l, i) => {
      const o = originals[i]
      setAttr(l, 'href', href ?? o.href)
      setAttr(l, 'type', href ? type : o.type)
    })
  }

  watch(runningTask, (task) => (document.title = runningTitle(baseTitle, task)), {
    immediate: true,
  })

  watch(
    [running, () => settings.indicatorColor],
    async ([isRunning, color]) => {
      const gen = ++generation
      if (!isRunning || !source) {
        setIcons(null, null)
        return
      }
      icon ??= loadImage(source.href)
      const img = await icon
      if (gen !== generation || !img) return
      const badged = renderBadgedIcon(img, color)
      if (badged) setIcons(badged, 'image/png')
    },
    { immediate: true },
  )
}

function setAttr(el: Element, name: string, value: string | null): void {
  if (value === null) el.removeAttribute(name)
  else el.setAttribute(name, value)
}

async function loadImage(href: string): Promise<HTMLImageElement | null> {
  const img = new Image()
  img.src = href
  try {
    await img.decode()
    return img
  } catch (e) {
    log.warn('could not load the app icon for the tab badge', e)
    return null
  }
}
