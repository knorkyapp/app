// Functions the responsive audit runs inside the page (page.evaluate). Each
// one is self-contained: Playwright sends its source text, not its closure.

/** The first ids of each list, read from the Pinia stores. */
export function readIds() {
  const stores = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
  const first = (name) => {
    const s = stores.get(name)
    return (s?.items ?? s?.all ?? s?.tasks ?? [])[0]?.id
  }
  return {
    client: first('clients'),
    project: first('projects'),
    workspace: first('workspaces'),
    // the task list loads per project; the lookup holds every task seen so far
    task: first('tasks') ?? [...(stores.get('tasks')?.lookup?.values() ?? [])][0]?.id,
  }
}

/** Opens a route through the app's own router. */
export function go(route) {
  return document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(route)
}

/**
 * The visible elements that reach past either side of the screen, or of the
 * page's scroll region for the elements in it (it ends a few pixels short of
 * the screen, and cuts off what passes that). One inside
 * a box that clips or scrolls sideways, and that box itself fits, is fine:
 * that is a scroller doing its job. The search stops at the page's own scroll
 * region: a page that scrolls sideways in it is wider than the screen, and
 * the app's frame around it hides the rest without scrolling at all.
 */
export function measure() {
  const screen = { left: 0, right: window.innerWidth }
  const scroller = document.querySelector('.page-scroll')
  const region = scroller && {
    left: scroller.getBoundingClientRect().left + scroller.clientLeft,
    right: scroller.getBoundingClientRect().left + scroller.clientLeft + scroller.clientWidth,
  }
  // a dialog in the page's markup still covers the whole screen
  const pinned = (el) => {
    for (let a = el; a && a !== scroller; a = a.parentElement)
      if (getComputedStyle(a).position === 'fixed') return true
    return false
  }
  const fits = (r, bounds) => r.right <= bounds.right + 1 && r.left >= bounds.left - 1
  const offenders = []
  const sideways = scroller ? scroller.scrollWidth - scroller.clientWidth : 0
  if (sideways > 1) offenders.push(`the page scrolls sideways (${sideways} px)`)
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden') continue
    // clipped to nothing on purpose: a form field a control keeps for screen
    // readers and forms (reka's hidden input), never seen on the screen
    if (cs.clipPath === 'inset(50%)' || cs.clip === 'rect(0px, 0px, 0px, 0px)') continue
    if (el.closest('.sidebar.drawer:not(.open)')) continue
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) continue
    const bounds =
      region && el !== scroller && scroller.contains(el) && !pinned(el) ? region : screen
    if (fits(r, bounds)) continue
    let clipped = false
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      if (a.matches('.page-scroll')) break
      if (getComputedStyle(a).overflowX === 'visible') continue
      if (fits(a.getBoundingClientRect(), bounds)) {
        clipped = true
        break
      }
    }
    if (clipped) continue
    const classes = typeof el.className === 'string' ? el.className.trim().split(/\s+/) : []
    const name = [el.tagName.toLowerCase(), ...classes.slice(0, 3)].join('.')
    offenders.push(
      `${name}${el.dataset.test ? `[${el.dataset.test}]` : ''} ${Math.round(r.left)}..${Math.round(r.right)}`,
    )
  }
  return {
    path: location.pathname,
    tooWide: offenders.slice(0, 5),
    height: scroller ? scroller.scrollHeight : document.documentElement.scrollHeight,
  }
}

/**
 * Sets one piece of state: a component's setup state (`target` is its file
 * name, such as `ReportsOverview.vue`) or a Pinia store's (`store:<id>`). A
 * value of `'$task'`, `'$project'`, `'$client'`, `'$workspace'` or `'$today'`, also deep inside an
 * object or list, becomes the first task's id, the first real project's id (not a
 * client's no-project one), the selected (else first) client's id, the selected (else first)
 * workspace's id or today's date. Returns 'ok', or why it could not.
 */
export function setState({ target, key, value }) {
  const app = document.querySelector('#app').__vue_app__
  const stores = app.config.globalProperties.$pinia._s
  const resolve = (v) =>
    Array.isArray(v)
      ? v.map(resolve)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)]))
        : v === '$task'
          ? [...stores.get('tasks').lookup.values()][0]?.id
          : v === '$project'
            ? [...stores.get('projects').lookup.values()].find((p) => !p.id.endsWith(':no-project'))
                ?.id
            : v === '$client'
              ? (stores.get('view').selectedClientId ?? stores.get('clients').items[0]?.id)
              : v === '$workspace'
                ? (stores.get('view').selectedWorkspaceId ?? stores.get('workspaces').items[0]?.id)
                : v === '$today'
                  ? new Date().toLocaleDateString('sv')
                  : v
  const resolved = resolve(value)

  if (target.startsWith('store:')) {
    const store = stores.get(target.slice(6))
    if (!store) return `no store ${target}`
    store[key] = resolved
    return 'ok'
  }
  const find = (vnode) => {
    if (!vnode) return null
    if (vnode.component) {
      const c = vnode.component
      const file = c.type.__file?.split('/').pop() ?? c.type.name
      return file === target ? c : find(c.subTree)
    }
    if (vnode.suspense?.activeBranch) return find(vnode.suspense.activeBranch)
    if (Array.isArray(vnode.children))
      for (const child of vnode.children) {
        const hit = find(child)
        if (hit) return hit
      }
    return null
  }
  const root = app._instance
  const inst = (root.type.__file?.split('/').pop() === target && root) || find(root.subTree)
  if (!inst) return `no component ${target} on this page`
  inst.setupState[key] = resolved
  return 'ok'
}

/**
 * Controls that lie on top of each other in the bars, setting rows and rows
 * of buttons, or that stick out of their row: an item squeezed out of its
 * place slides under its neighbour or past the card's edge without ever
 * leaving the screen, so `measure` does not see it. Also pills of uneven
 * height in a row of pills.
 */
export function overlaps() {
  const SCOPES = '.titlebar, .statusbar, .setting-row, .actions'
  const ITEMS = 'button, a, input, select, .setting-label, .sb-crumbs'
  const found = []
  const describe = (el) =>
    el.dataset.test ??
    [el.tagName.toLowerCase(), ...(el.className?.toString().trim().split(/\s+/) ?? [])]
      .slice(0, 2)
      .join('.')
  // the part of an element that shows: cut down by every box that clips it
  const shown = (el, scope) => {
    const r = el.getBoundingClientRect()
    const box = { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
    for (let a = el.parentElement; a && a !== scope.parentElement; a = a.parentElement) {
      if (getComputedStyle(a).overflowX === 'visible') continue
      const c = a.getBoundingClientRect()
      box.left = Math.max(box.left, c.left)
      box.right = Math.min(box.right, c.right)
    }
    return box
  }
  for (const scope of document.querySelectorAll(SCOPES)) {
    const items = [...scope.querySelectorAll(ITEMS)].filter((el) => {
      const cs = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      return cs.visibility !== 'hidden' && cs.display !== 'none' && r.width > 0 && r.height > 0
    })
    // a word wider than its squeezed box spills out of it, over whatever is next
    for (const el of items)
      if (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX === 'visible')
        found.push(`${describe(el)}: text spills out (${el.scrollWidth - el.clientWidth} px)`)
    const edge = scope.getBoundingClientRect()
    for (const el of items) {
      const r = shown(el, scope)
      const out = Math.max(r.right - edge.right, edge.left - r.left)
      if (out > 2) found.push(`${describe(el)}: sticks out of its row (${Math.round(out)} px)`)
    }
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i]
        const b = items[j]
        if (a.contains(b) || b.contains(a)) continue
        const ra = shown(a, scope)
        const rb = shown(b, scope)
        const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left)
        const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top)
        if (w > 2 && h > 2) found.push(`${describe(a)} over ${describe(b)} (${Math.round(w)} px)`)
      }
  }
  // A row of pills reads as one strip only when every pill, pencil and the
  // filter in it are equally tall.
  for (const row of document.querySelectorAll('.tabs')) {
    const pills = [...row.querySelectorAll('.tab, .tab-edit, .tab-add, .filter-box')]
    const heights = pills
      .map((el) => Math.round(el.getBoundingClientRect().height))
      .filter((h) => h > 0)
    if (Math.max(...heights) - Math.min(...heights) > 0)
      found.push(`.tabs: pills of different heights (${[...new Set(heights)].join(', ')} px)`)
    // on a phone they keep to one line, which scrolls sideways
    if (
      window.innerWidth <= 640 &&
      new Set(pills.map((el) => Math.round(el.getBoundingClientRect().top))).size > 1
    )
      found.push('.tabs: pills wrap onto more than one line')
    // and every two neighbours on a line are as far apart as the lines are;
    // the filter is pushed to the line's end, so it is left out
    const boxes = pills
      .filter((el) => !el.classList.contains('filter-box'))
      .map((el) => el.getBoundingClientRect())
    const gaps = new Set()
    for (let i = 1; i < boxes.length; i++) {
      const [a, b] = [boxes[i - 1], boxes[i]]
      gaps.add(Math.round(b.top === a.top ? b.left - a.right : b.top - a.bottom))
    }
    if (gaps.size > 1) found.push(`.tabs: uneven space between pills (${[...gaps].join(', ')} px)`)
  }
  return found.slice(0, 5)
}
