// Measures how long a timer change on one app takes to show in the other.
//
// Both apps are driven through their own Pinia stores — the same calls the
// play and stop buttons make — and watched through the same store state the
// screen renders from. That keeps the measurement independent of layout.

/** Runs `fn(stores, arg)` inside the app, with its Pinia stores at hand. */
function inApp(page, fn, arg) {
  return page.evaluate(
    async ({ source, arg }) => {
      const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia
      const stores = new Proxy({}, { get: (_, name) => pinia._s.get(name) })
      // eslint-disable-next-line no-new-func
      return new Function('stores', 'arg', `return (${source})(stores, arg)`)(stores, arg)
    },
    { source: fn.toString(), arg },
  )
}

const runningTaskIds = (page) => inApp(page, (s) => s.timer.runningEntries.map((e) => e.taskId))

/** Time from `act` finishing locally until `seen` holds on the other app. */
async function timeUntil(watcher, seen, act, timeoutMs) {
  await act()
  const start = Date.now()
  const until = start + timeoutMs
  while (Date.now() < until) {
    if (seen(await runningTaskIds(watcher))) return Date.now() - start
    await new Promise((r) => setTimeout(r, 50))
  }
  return null
}

async function createTasks(page, stamp) {
  return inApp(
    page,
    async (s, stamp) => {
      const ws = await s.workspaces.ensureDefault()
      const project = await s.projects.create({
        workspaceId: ws.id,
        name: `Sync pair ${stamp}`,
        color: '#3257e8',
      })
      const titles = [`A ${stamp}`, `B ${stamp}`]
      for (const title of titles) await s.tasks.create({ projectId: project.id, title })
      await s.tasks.loadAll()
      return titles.map((title) => [...s.tasks.lookup.values()].find((t) => t.title === title).id)
    },
    stamp,
  )
}

const start = (page, taskId) => () =>
  inApp(
    page,
    (s, id) =>
      s.timer.runningEntries.length ? s.timer.startAlongside(id, '') : s.timer.start(id, ''),
    taskId,
  )

const stop = (page, taskId) => () =>
  inApp(
    page,
    (s, id) => {
      const entry = s.timer.runningEntries.find((e) => e.taskId === id)
      return entry ? s.timer.stop(entry.id) : null
    },
    taskId,
  )

export async function measureTimerSync(env, web, desktop) {
  const timeoutMs = 60_000
  // Nothing running anywhere, so every round starts from the same state.
  await inApp(web, (s) => s.timer.stopAll())
  await inApp(desktop, (s) => s.timer.stopAll())

  const [a, b] = await createTasks(web, new Date().toISOString().slice(11, 19))
  const knows = (page, id) =>
    inApp(page, (s, id) => s.tasks.loadAll().then(() => s.tasks.lookup.has(id)), id)
  const t0 = Date.now()
  while (!(await knows(desktop, b))) {
    if (Date.now() - t0 > timeoutMs) throw new Error('the desktop never received the test tasks')
    await new Promise((r) => setTimeout(r, 200))
  }
  console.log(`Test tasks reached the desktop in ${Date.now() - t0} ms\n`)

  const has = (id) => (ids) => ids.includes(id)
  const lacks = (id) => (ids) => !ids.includes(id)
  const cases = [
    ['web starts a timer, desktop idle', desktop, has(a), start(web, a)],
    ['web stops it', desktop, lacks(a), stop(web, a)],
    ['desktop starts a timer, web idle', web, has(a), start(desktop, a)],
    ['desktop stops it', web, lacks(a), stop(desktop, a)],
    [
      'web starts a 2nd timer while desktop runs one',
      desktop,
      has(b),
      async () => {
        await start(desktop, a)()
        await new Promise((r) => setTimeout(r, 3000)) // let the first one settle on both sides
        await start(web, b)()
      },
    ],
    ['web stops it while desktop runs one', desktop, lacks(b), stop(web, b)],
    [
      'desktop starts a 2nd timer while web runs one',
      web,
      has(b),
      async () => {
        await stop(desktop, a)()
        await start(web, a)()
        await new Promise((r) => setTimeout(r, 3000))
        await start(desktop, b)()
      },
    ],
    ['desktop stops it while web runs one', web, lacks(b), stop(desktop, b)],
  ]

  const results = cases.map(([name]) => ({ name, ms: [] }))
  for (let round = 1; round <= env.rounds; round++) {
    console.log(`Round ${round} of ${env.rounds}`)
    for (const [i, [name, watcher, seen, act]] of cases.entries()) {
      const ms = await timeUntil(watcher, seen, act, timeoutMs)
      results[i].ms.push(ms)
      console.log(
        `  ${name}: ${ms === null ? `not seen within ${timeoutMs / 1000} s` : `${ms} ms`}`,
      )
    }
    await inApp(web, (s) => s.timer.stopAll())
    await inApp(desktop, (s) => s.timer.stopAll())
    await new Promise((r) => setTimeout(r, 3000))
  }

  console.log('\nSummary (median of the rounds)')
  for (const { name, ms } of results) {
    const seen = ms.filter((v) => v !== null).sort((x, y) => x - y)
    const median = seen.length ? seen[Math.floor(seen.length / 2)] : null
    const missed = ms.length - seen.length
    console.log(
      `  ${name.padEnd(48)} ${median === null ? 'never' : `${median} ms`}${missed ? `  (${missed} missed)` : ''}`,
    )
  }
  return results
}
