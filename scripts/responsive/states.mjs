// The states the page audit cannot reach by opening a route: dialogs, and the
// app with a problem to show. Each one sets state directly (inPage.mjs
// setState), on the demo data, and `reset` undoes it.
//
// To add one: the component or store that holds the state, the key, and a
// value that opens it. Find them in the template's `v-if`.
// A `{ wait: ms }` among the settings pauses, for a component whose own
// loading would otherwise overwrite what was set.
// `{ click: selector }`, `{ fill: selector, value }` and `{ waitFor: selector }` drive the
// page like a person, for a state only the app's own flow reaches.

const minutesAgo = (m) => new Date(Date.now() - m * 60_000).toISOString()

/** Faked sign-in: the audit blocks every request off this computer first. */
const SIGNED_IN = {
  target: 'store:account',
  key: 'account',
  value: {
    endpoint: 'https://auth.example.com',
    subject: 'audit',
    email: 'someone.with-a-long-address@example.com',
    name: null,
  },
}
/** The API keys block with a list, for the account page's key states. */
const API_KEYS = 'AccountApiKeys.vue'
const apiKey = (over) => ({
  id: 'k1',
  name: 'Nightly export to the accounting spreadsheet',
  prefix: 'AbCdEfGh',
  createdAt: minutesAgo(60 * 24 * 30),
  expiresAt: minutesAgo(-60 * 24 * 60),
  lastUsedAt: minutesAgo(5),
  expired: false,
  ...over,
})
/** The block's own load (blocked offline here) ends before its state is set. */
const API_KEYS_LOADED = { wait: 800 }
const API_KEYS_READY = [
  { target: API_KEYS, key: 'state', value: 'ready' },
  {
    target: API_KEYS,
    key: 'list',
    value: [
      apiKey(),
      apiKey({ id: 'k2', name: 'Zapier', lastUsedAt: null, expiresAt: null, readOnly: true }),
      apiKey({ id: 'k3', name: 'Old', expired: true, expiresAt: minutesAgo(60) }),
    ],
  },
  { target: API_KEYS, key: 'apiUrl', value: 'https://api.example.com/api/v1' },
]
const API_KEYS_RESET = [
  { target: API_KEYS, key: 'list', value: [] },
  { ...SIGNED_IN, value: null },
]

/** The notes a note's own page is shown with: n1 normal, n2 encrypted, n3 a copy of n1, n4 unknown. */
const noteRow = (over) => ({
  workspaceId: '$workspace',
  clientId: null,
  projectId: null,
  bodyRev: 'r1',
  noteDate: '$today',
  conflictOf: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
})
const NOTE_PAGE_ITEMS = [
  noteRow({
    id: 'n1',
    type: 'normal',
    title: 'Kickoff call with the whole team about the new website and its launch plan',
    projectId: '$project',
    body: '# Agenda\n\nWe agreed on the budget and on a very long line that does not fit on a phone: https://example.com/a/very/long/address/that/goes/on/and/on\n\n- one\n- two',
  }),
  noteRow({
    id: 'n2',
    type: 'encrypted',
    title: 'Passwords for the hosting account of the agency',
    body: '{}',
  }),
  noteRow({
    id: 'n3',
    type: 'normal',
    title: 'Kickoff call',
    body: 'My version',
    conflictOf: 'n1',
  }),
  noteRow({ id: 'n4', type: 'drawing', title: 'A note from a newer app', body: '' }),
]

/** Makes an encrypted note in the new-note dialog; its page opens with the note unlocked. */
const MAKE_ENCRYPTED_NOTE = [
  { wait: 800 },
  { click: '[data-test="notes-new"]' },
  { waitFor: '[data-test="new-note-modal"]' },
  { click: 'input[value="encrypted"]' },
  { fill: '[data-test="note-title"]', value: 'Passwords for the hosting account of the agency' },
  { fill: '[data-test="note-password"]', value: 'correct horse' },
  { fill: '[data-test="note-password-repeat"]', value: 'correct horse' },
  { click: '[data-test="note-create"]' },
  { waitFor: '[data-test="note-lock"]' },
]

const SHARE = 'ClientShareCard.vue'
const SHARE_ROUTE = '/client/$client/edit'
const shareLink = (over) => ({
  id: 's1',
  clientId: 'c1',
  label: 'Monatsbericht für die Buchhaltung der Muster GmbH & Co. KG',
  url: 'https://app.example.com/share#kns_' + 'Ab3dEf6hIj9lMn2pQr5tUv8xYz1bCd4fGh7jKl0n',
  sections: ['working', 'month', 'goals'],
  showAmounts: true,
  startMonth: '2026-01',
  timezone: 'Europe/Berlin',
  createdAt: minutesAgo(60 * 24 * 30),
  lastViewedAt: minutesAgo(60),
  ...over,
})
/** The card's own load (blocked offline here) ends before its state is set. */
const SHARE_READY = [
  { wait: 800 },
  { target: SHARE, key: 'state', value: 'ready' },
  {
    target: SHARE,
    key: 'links',
    value: [
      shareLink(),
      shareLink({ id: 's2', label: 'Team', sections: ['working'], lastViewedAt: null }),
      shareLink({ id: 's3', label: 'Alt', url: null }),
    ],
  },
]
const SHARE_RESET = [
  { target: SHARE, key: 'links', value: [] },
  { ...SIGNED_IN, value: null },
]

const GUEST_SHARE = 'ProjectShareCard.vue'
const GUEST_SHARE_ROUTE = '/project/$project/edit'
const guestLink = (over) => ({
  id: 'g1',
  projectId: 'p1',
  guestName: 'Maximiliane Musterfrau-Schneidereit',
  url: 'https://app.example.com/share#knp_' + 'Ab3dEf6hIj9lMn2pQr5tUv8xYz1bCd4fGh7jKl0n',
  createdAt: minutesAgo(60 * 24 * 3),
  lastViewedAt: minutesAgo(60),
  ...over,
})
const GUEST_SHARE_READY = [
  { wait: 800 },
  { target: GUEST_SHARE, key: 'state', value: 'ready' },
  {
    target: GUEST_SHARE,
    key: 'links',
    value: [
      guestLink(),
      guestLink({ id: 'g2', guestName: 'Ben', lastViewedAt: null }),
      guestLink({ id: 'g3', guestName: 'Alt', url: null }),
    ],
  },
]
const GUEST_SHARE_RESET = [
  { target: GUEST_SHARE, key: 'links', value: [] },
  { target: GUEST_SHARE, key: 'problem', value: null },
  { ...SIGNED_IN, value: null },
]

const SYNC_STUCK = {
  target: 'store:sync',
  key: 'status',
  value: {
    state: 'stuck',
    uploading: false,
    downloading: false,
    lastSyncedAt: null,
    pending: 4,
    rejections: 3,
    message: 'upload refused',
  },
}
const SYNC_PAUSED = {
  target: 'store:sync',
  key: 'status',
  value: { ...SYNC_STUCK.value, state: 'paused', pending: 319, message: 'update the app' },
}
/** The web app's launch held while its changes go up before a rebuild. */
const UPGRADE_HOLD = { target: 'store:schemaUpgrade', key: 'hold' }

/** The sync details open on a stuck sync with refused changes and a busy log. */
const SYNC_PANEL = [
  {
    target: 'store:sync',
    key: 'status',
    value: { ...SYNC_STUCK.value, rejections: 12, pending: 1234 },
  },
  {
    target: 'store:sync',
    key: 'events',
    value: [
      { id: 1, at: minutesAgo(9), kind: 'state', state: 'connecting' },
      { id: 2, at: minutesAgo(8), kind: 'state', from: 'connecting', state: 'online' },
      { id: 3, at: minutesAgo(7), kind: 'queued', count: 1234 },
      {
        id: 4,
        at: minutesAgo(3),
        kind: 'error',
        message:
          'upload refused: the server answered 400 because a very long column name was not expected here',
      },
      { id: 5, at: minutesAgo(1), kind: 'state', from: 'online', state: 'stuck' },
      { id: 6, at: minutesAgo(0), kind: 'resyncFailed', message: 'the data server did not answer' },
    ],
  },
  { target: 'store:ui', key: 'syncPanelOpen', value: true },
]
const SYNC_PANEL_RESET = [
  { target: 'store:ui', key: 'syncPanelOpen', value: false },
  { target: 'store:sync', key: 'events', value: [] },
  { ...SYNC_STUCK, value: null },
]

// The first sound row on the page is "task added".
const OWN_SOUNDS = { target: 'SoundSettingRow.vue', key: 'files' }

// A Free plan for the signed-in audit account, with both links: the app's
// plan states (src/stores/plan.ts) read it.
const planWith = (limits) => ({
  target: 'store:plan',
  key: 'cached',
  value: {
    subject: 'audit',
    answer: {
      capabilities: { version: 1, label: 'Free', limits, features: [] },
      upgradeUrl: 'https://example.com/upgrade',
      manageUrl: 'https://example.com/manage',
    },
  },
})
const PLAN_FREE = planWith({ workspaces: 1, clients: 1, projects: 1, tasks: null })
// nothing editable: whatever the demo data selects is read-only
const PLAN_NONE = planWith({ workspaces: 0, clients: 0, projects: 0, tasks: null })

export const STATES = [
  {
    // a selected project shows its pencil beside the pill: the row of pills
    // must stay even with it (inPage.mjs, overlaps)
    name: 'tasks: a project selected',
    route: '/',
    set: [{ target: 'store:view', key: 'selectedProjectId', value: '$project' }],
    reset: [{ target: 'store:view', key: 'selectedProjectId', value: 'all' }],
  },
  {
    // sorted by anything but the own order: the hint with its button above
    // the list, under due-date headings
    name: 'tasks: sorted and grouped by due date',
    route: '/',
    set: [
      { target: 'store:settings', key: 'taskSort', value: 'title' },
      { target: 'store:settings', key: 'taskGrouping', value: 'due' },
    ],
    reset: [
      { target: 'store:settings', key: 'taskSort', value: 'own' },
      { target: 'store:settings', key: 'taskGrouping', value: 'lastWorked' },
    ],
  },
  {
    name: 'plan: upgrade window',
    route: '/settings/account',
    signsIn: true,
    set: [SIGNED_IN, PLAN_FREE, { target: 'store:plan', key: 'upgradeFor', value: 'client' }],
    reset: [
      { target: 'store:plan', key: 'upgradeFor', value: null },
      { ...PLAN_FREE, value: null },
      { ...SIGNED_IN, value: null },
    ],
  },
  {
    name: 'plan: data over the limit at sign-in',
    route: '/settings/account',
    signsIn: true,
    set: [
      SIGNED_IN,
      PLAN_FREE,
      {
        target: 'store:plan',
        key: 'blockedUpload',
        value: { kinds: ['workspace', 'client', 'project'], subject: 'audit' },
      },
    ],
    reset: [
      { target: 'store:plan', key: 'blockedUpload', value: null },
      { ...PLAN_FREE, value: null },
      { ...SIGNED_IN, value: null },
    ],
  },
  {
    name: 'plan: plan could not be read at sign-in',
    route: '/settings/account',
    signsIn: true,
    set: [
      SIGNED_IN,
      { target: 'store:plan', key: 'blockedUpload', value: { kinds: [], subject: 'audit' } },
    ],
    reset: [
      { target: 'store:plan', key: 'blockedUpload', value: null },
      { ...SIGNED_IN, value: null },
    ],
  },
  {
    name: 'plan: read-only notice',
    route: '/',
    signsIn: true,
    set: [SIGNED_IN, PLAN_NONE],
    reset: [
      { ...PLAN_NONE, value: null },
      { ...SIGNED_IN, value: null },
    ],
  },
  {
    name: 'idle prompt',
    route: '/',
    set: [
      {
        target: 'App.vue',
        key: 'prompt',
        value: {
          awaySeconds: 47 * 60,
          idleStartIso: minutesAgo(47),
          returnedIso: minutesAgo(0),
          reason: 'idle',
          entryIds: [],
          taskTitles: ['A task with a fairly long title, to see it shorten', 'Another task'],
        },
      },
    ],
    reset: [{ target: 'App.vue', key: 'prompt', value: null }],
  },
  {
    // the third answer, "Took a break", is there only with breaks switched on
    name: 'idle prompt, breaks on',
    route: '/',
    set: [
      { target: 'store:settings', key: 'breaksEnabled', value: true },
      {
        target: 'App.vue',
        key: 'prompt',
        value: {
          awaySeconds: 47 * 60,
          idleStartIso: minutesAgo(47),
          returnedIso: minutesAgo(0),
          reason: 'idle',
          entryIds: [],
          taskTitles: ['A task'],
        },
      },
    ],
    reset: [
      { target: 'App.vue', key: 'prompt', value: null },
      { target: 'store:settings', key: 'breaksEnabled', value: false },
    ],
  },
  {
    name: 'break button',
    route: '/',
    set: [{ target: 'store:settings', key: 'breaksEnabled', value: true }],
    reset: [{ target: 'store:settings', key: 'breaksEnabled', value: false }],
  },
  {
    name: 'break running',
    route: '/',
    set: [
      { target: 'store:settings', key: 'breaksEnabled', value: true },
      {
        target: 'store:breaks',
        key: 'running',
        value: { id: 'audit-break', deviceId: 'audit', startTime: minutesAgo(83), endTime: null },
      },
    ],
    reset: [
      { target: 'store:breaks', key: 'running', value: null },
      { target: 'store:settings', key: 'breaksEnabled', value: false },
    ],
  },
  {
    name: 'app-closed prompt',
    route: '/',
    set: [
      {
        target: 'App.vue',
        key: 'prompt',
        value: {
          awaySeconds: 5 * 3600,
          idleStartIso: minutesAgo(300),
          returnedIso: minutesAgo(0),
          reason: 'closed',
          entryIds: [],
          taskTitles: ['A task'],
        },
      },
    ],
    reset: [{ target: 'App.vue', key: 'prompt', value: null }],
  },
  {
    name: 'edit time',
    route: '/',
    set: [{ target: 'index.vue', key: 'editTimeTaskId', value: '$task' }],
    reset: [{ target: 'index.vue', key: 'editTimeTaskId', value: null }],
  },
  {
    name: 'task info',
    route: '/',
    set: [{ target: 'index.vue', key: 'infoTaskId', value: '$task' }],
    reset: [{ target: 'index.vue', key: 'infoTaskId', value: null }],
  },
  {
    name: 'task info fields',
    route: '/',
    set: [
      { target: 'index.vue', key: 'infoTaskId', value: '$task' },
      { wait: 300 },
      { target: 'TaskFieldsSection.vue', key: 'open', value: true },
    ],
    reset: [{ target: 'index.vue', key: 'infoTaskId', value: null }],
  },
  // popups (Reka Popover): each must stay on the screen, 8px from its edges
  {
    name: 'task tags popup',
    route: '/',
    set: [
      { target: 'index.vue', key: 'infoTaskId', value: '$task' },
      { wait: 300 },
      { target: 'TagPicker.vue', key: 'picking', value: true },
    ],
    reset: [
      { target: 'TagPicker.vue', key: 'picking', value: false },
      { target: 'index.vue', key: 'infoTaskId', value: null },
    ],
  },
  {
    name: 'new task: pill list',
    route: '/',
    set: [
      { target: 'index.vue', key: 'showTaskModal', value: true },
      { wait: 300 },
      { target: 'SelectPill.vue', key: 'open', value: true },
    ],
    reset: [
      { target: 'SelectPill.vue', key: 'open', value: false },
      { target: 'index.vue', key: 'showTaskModal', value: false },
    ],
  },
  {
    name: 'today total popup',
    route: '/',
    set: [{ target: 'TodayTotal.vue', key: 'open', value: true }],
    reset: [{ target: 'TodayTotal.vue', key: 'open', value: false }],
  },
  {
    // the phone's floating player: its sheet of running (or paused) timers
    name: 'running timers sheet',
    route: '/',
    set: [{ target: 'FloatingPlayer.vue', key: 'sheetOpen', value: true }],
    reset: [{ target: 'FloatingPlayer.vue', key: 'sheetOpen', value: false }],
  },
  {
    name: 'new project',
    route: '/',
    set: [{ target: 'index.vue', key: 'showProjectModal', value: true }],
    reset: [{ target: 'index.vue', key: 'showProjectModal', value: false }],
  },
  {
    name: 'new task',
    route: '/',
    set: [{ target: 'index.vue', key: 'showTaskModal', value: true }],
    reset: [{ target: 'index.vue', key: 'showTaskModal', value: false }],
  },
  {
    // a client's page on its "Notes" pill: every note of the client, a normal
    // card with a long title and line, an encrypted one
    name: 'tasks: with notes',
    route: '/',
    set: [
      { wait: 800 },
      { target: 'store:view', key: 'pageTab', value: 'notes' },
      {
        target: 'store:notes',
        key: 'items',
        value: [
          noteRow({
            id: 'n1',
            type: 'normal',
            clientId: '$client',
            title: 'Kickoff call with the whole team about the new website and its launch plan',
            body: '# Agenda\n\nWe agreed on the budget and on a very long line that does not fit on a phone.\n\n- one\n- two',
          }),
          noteRow({
            id: 'n2',
            type: 'encrypted',
            clientId: '$client',
            title: 'Passwords for the hosting account of the agency',
            body: '{}',
          }),
          ...['n3', 'n4', 'n5', 'n6', 'n7'].map((id) =>
            noteRow({ id, type: 'normal', clientId: '$client', title: `Note ${id}`, body: 'Text' }),
          ),
        ],
      },
    ],
    reset: [
      { target: 'store:notes', key: 'items', value: [] },
      { target: 'store:view', key: 'pageTab', value: 'tasks' },
    ],
  },
  {
    // the new-note dialog as the new-task one: pills, title, text, and the
    // type beside Create at the bottom
    name: 'notes: new note',
    route: '/notes',
    set: [
      { wait: 800 },
      { target: 'store:ui', key: 'newNoteOpen', value: true },
      { waitFor: '[data-test="new-note-modal"]' },
      {
        fill: '[data-test="note-title"]',
        value: 'Kickoff call with the whole team about the launch',
      },
      {
        fill: '[data-test="note-text"]',
        value: 'Agenda\n- budget\n- a very long line that does not fit on a phone at all',
      },
    ],
    reset: [{ target: 'store:ui', key: 'newNoteOpen', value: false }],
  },
  {
    // the same, encrypted: the password twice above the footer, not matching yet
    name: 'notes: new encrypted note',
    route: '/notes',
    set: [
      { wait: 800 },
      { target: 'store:ui', key: 'newNoteOpen', value: true },
      { waitFor: '[data-test="new-note-modal"]' },
      { click: 'input[value="encrypted"]' },
      { fill: '[data-test="note-password"]', value: 'correct horse' },
      { fill: '[data-test="note-password-repeat"]', value: 'correct horsX' },
    ],
    reset: [{ target: 'store:ui', key: 'newNoteOpen', value: false }],
  },
  {
    // the notes page with a card of each look: normal, encrypted, a second version
    name: 'notes: cards',
    route: '/notes',
    set: [
      { wait: 800 },
      {
        target: 'store:notes',
        key: 'items',
        value: [
          {
            id: 'n1',
            workspaceId: '$workspace',
            clientId: null,
            projectId: null,
            type: 'normal',
            title: 'Kickoff call with the whole team about the new website and its launch plan',
            body: '# Agenda\n\nWe agreed on the budget and on a very long line that does not fit on a phone.\n\n- one\n- two',
            bodyRev: 'r1',
            noteDate: '$today',
            conflictOf: null,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'n2',
            workspaceId: '$workspace',
            clientId: null,
            projectId: '$project',
            type: 'encrypted',
            title: 'Passwords for the hosting account',
            body: '{}',
            bodyRev: 'r1',
            noteDate: '$today',
            conflictOf: 'n1',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'n3',
            workspaceId: '$workspace',
            clientId: null,
            projectId: null,
            type: 'drawing',
            title: 'A note from a newer app',
            body: '',
            bodyRev: 'r1',
            noteDate: '$today',
            conflictOf: null,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
    ],
    reset: [{ target: 'store:notes', key: 'items', value: [] }],
  },
  {
    // a note's own page: a normal note, open, with a long title and a long line
    name: 'note: open',
    route: '/notes/n1',
    set: [{ wait: 800 }, { target: 'store:notes', key: 'items', value: NOTE_PAGE_ITEMS }],
    reset: [{ target: 'store:notes', key: 'items', value: [] }],
  },
  {
    // the same with the source and its toolbar showing
    name: 'note: open, editing',
    route: '/notes/n1',
    set: [
      { wait: 800 },
      { target: 'store:notes', key: 'items', value: NOTE_PAGE_ITEMS },
      { wait: 300 },
      { target: 'MarkdownEditor.vue', key: 'editing', value: true },
    ],
    reset: [{ target: 'store:notes', key: 'items', value: [] }],
  },
  {
    // editing a normal note the way a person starts: a click on its text puts
    // the caret in a line, so "To-do from this line" is enabled in the toolbar
    // (run with --locale de-DE for "To-do aus dieser Zeile")
    name: 'note: open, editing a line',
    route: '/notes/n1',
    set: [
      { wait: 800 },
      { target: 'store:notes', key: 'items', value: NOTE_PAGE_ITEMS },
      { wait: 300 },
      { click: '[data-test="md-view"] h1' },
      { waitFor: '[data-test="md-tool-todo"]:not([disabled])' },
    ],
    reset: [{ target: 'store:notes', key: 'items', value: [] }],
  },
  {
    // an encrypted note, locked: title, day, place and the password form
    name: 'note: locked',
    route: '/notes/n2',
    set: [{ wait: 800 }, { target: 'store:notes', key: 'items', value: NOTE_PAGE_ITEMS }],
    reset: [{ target: 'store:notes', key: 'items', value: [] }],
  },
  {
    // the message after a failed attempt (the wrong-password message has the same box)
    name: 'note: locked, problem',
    route: '/notes/n2',
    set: [
      { wait: 800 },
      { target: 'store:notes', key: 'items', value: NOTE_PAGE_ITEMS },
      { wait: 300 },
      { target: 'NoteUnlockForm.vue', key: 'failed', value: true },
    ],
    reset: [{ target: 'store:notes', key: 'items', value: [] }],
  },
  {
    // a second version of note n1, and a note of a type this app does not know
    name: 'note: second version',
    route: '/notes/n3',
    set: [{ wait: 800 }, { target: 'store:notes', key: 'items', value: NOTE_PAGE_ITEMS }],
    reset: [{ target: 'store:notes', key: 'items', value: [] }],
  },
  {
    name: 'note: unknown type',
    route: '/notes/n4',
    set: [{ wait: 800 }, { target: 'store:notes', key: 'items', value: NOTE_PAGE_ITEMS }],
    reset: [{ target: 'store:notes', key: 'items', value: [] }],
  },
  {
    name: 'note: not found',
    route: '/notes/nothing-here',
    set: [{ wait: 800 }],
    reset: [],
  },
  {
    // typed text on n1, then another device's text arrives: the "changed
    // elsewhere" message. The 2 s save would reload the demo store, so the
    // screenshot has to come before it.
    name: 'note: changed elsewhere',
    route: '/notes/n1',
    set: [
      { wait: 800 },
      { target: 'store:notes', key: 'items', value: NOTE_PAGE_ITEMS },
      { wait: 300 },
      { target: 'MarkdownEditor.vue', key: 'value', value: 'My version, typed on this phone' },
      {
        target: 'store:notes',
        key: 'items',
        value: [
          { ...NOTE_PAGE_ITEMS[0], body: 'Their version', bodyRev: 'r2' },
          ...NOTE_PAGE_ITEMS.slice(1),
        ],
      },
    ],
    reset: [{ target: 'store:notes', key: 'items', value: [] }],
  },
  {
    // An open encrypted note is reached the way a person does: the new-note
    // dialog makes it with a password and hands its key to the page.
    name: 'note: open, encrypted',
    route: '/notes',
    set: [...MAKE_ENCRYPTED_NOTE, { waitFor: '[data-test="note-lock"]' }],
    reset: [],
  },
  {
    name: 'note: change password',
    route: '/notes',
    set: [
      ...MAKE_ENCRYPTED_NOTE,
      // "Change password" is in the note's "…" menu; a click while the page
      // still moves in (a view transition) lands on nothing
      { wait: 800 },
      { click: '[data-test="note-more"]' },
      { click: '[data-test="note-change-password"]' },
      { waitFor: '[data-test="change-password-modal"]' },
      { fill: '[data-test="note-password"]', value: 'another password' },
      { fill: '[data-test="note-password-repeat"]', value: 'another passwor' },
    ],
    reset: [],
  },
  {
    name: 'new note',
    route: '/notes',
    set: [{ target: 'store:ui', key: 'newNoteOpen', value: true }],
    reset: [{ target: 'store:ui', key: 'newNoteOpen', value: false }],
  },
  {
    // the encrypted choice: two password fields, the mismatch and the warning
    name: 'new note, encrypted',
    route: '/notes',
    set: [
      { target: 'store:ui', key: 'newNoteOpen', value: true },
      { wait: 300 },
      { target: 'NewNoteModal.vue', key: 'type', value: 'encrypted' },
      { target: 'NewNoteModal.vue', key: 'password', value: 'correct horse' },
      { target: 'NewNoteModal.vue', key: 'repeat', value: 'correct hors' },
    ],
    reset: [{ target: 'store:ui', key: 'newNoteOpen', value: false }],
  },
  {
    name: 'day tasks',
    route: '/reports',
    set: [
      {
        target: 'ReportsOverview.vue',
        key: 'openDay',
        value: { key: '$today', date: '$today', ms: 3 * 3600_000 },
      },
    ],
    reset: [{ target: 'ReportsOverview.vue', key: 'openDay', value: null }],
  },
  {
    name: 'add time',
    route: '/reports',
    set: [
      {
        target: 'ReportsOverview.vue',
        key: 'adding',
        value: { dayKey: '$today', startMinutes: 9 * 60, durationMs: 3600_000 },
      },
    ],
    reset: [{ target: 'ReportsOverview.vue', key: 'adding', value: null }],
  },
  {
    name: 'add time: task picker',
    route: '/reports',
    set: [
      {
        target: 'ReportsOverview.vue',
        key: 'adding',
        value: { dayKey: '$today', startMinutes: 9 * 60, durationMs: 3600_000 },
      },
      { wait: 300 },
      { target: 'AddDayTimeModal.vue', key: 'picking', value: true },
    ],
    reset: [
      { target: 'AddDayTimeModal.vue', key: 'picking', value: false },
      { target: 'ReportsOverview.vue', key: 'adding', value: null },
    ],
  },
  {
    name: 'report task picker',
    route: '/reports/detailed',
    set: [{ target: 'ReportFilterBar.vue', key: 'pickingTask', value: true }],
    reset: [{ target: 'ReportFilterBar.vue', key: 'pickingTask', value: false }],
  },
  {
    name: 'search',
    route: '/',
    set: [{ target: 'store:ui', key: 'searchOpen', value: true }],
    reset: [{ target: 'store:ui', key: 'searchOpen', value: false }],
  },
  {
    name: 'shortcuts',
    route: '/',
    set: [{ target: 'store:ui', key: 'shortcutsOpen', value: true }],
    reset: [{ target: 'store:ui', key: 'shortcutsOpen', value: false }],
  },
  {
    name: 'feedback',
    route: '/',
    set: [{ target: 'SidebarFeedback.vue', key: 'open', value: true }],
    reset: [{ target: 'SidebarFeedback.vue', key: 'open', value: false }],
  },
  {
    name: 'feedback: signed in',
    route: '/',
    signsIn: true,
    set: [SIGNED_IN, { target: 'SidebarFeedback.vue', key: 'open', value: true }],
    reset: [
      { target: 'SidebarFeedback.vue', key: 'open', value: false },
      { ...SIGNED_IN, value: null },
    ],
  },
  // the dropdown menus of the phone's title and status bars: each must stay on
  // the screen, its last item included
  {
    name: 'context switcher',
    route: '/',
    set: [{ target: 'ContextSwitcher.vue', key: 'open', value: true }],
    reset: [{ target: 'ContextSwitcher.vue', key: 'open', value: false }],
  },
  {
    name: 'status bar more menu',
    route: '/',
    set: [{ target: 'StatusBarMore.vue', key: 'open', value: true }],
    reset: [{ target: 'StatusBarMore.vue', key: 'open', value: false }],
  },
  {
    name: 'user menu',
    route: '/',
    signsIn: true,
    // the menu is in the title bar only once signed in
    set: [SIGNED_IN, { wait: 300 }, { target: 'UserMenu.vue', key: 'open', value: true }],
    reset: [
      { target: 'UserMenu.vue', key: 'open', value: false },
      { ...SIGNED_IN, value: null },
    ],
  },
  {
    name: 'sync stuck: status bar',
    route: '/',
    signsIn: true,
    set: [SIGNED_IN, SYNC_STUCK],
    reset: [
      { ...SYNC_STUCK, value: null },
      { ...SIGNED_IN, value: null },
    ],
  },
  {
    name: 'sync paused: banner',
    route: '/',
    signsIn: true,
    set: [SIGNED_IN, SYNC_PAUSED],
    reset: [
      { ...SYNC_PAUSED, value: null },
      { ...SIGNED_IN, value: null },
    ],
  },
  {
    name: 'schema upgrade: uploading',
    route: '/',
    set: [
      {
        ...UPGRADE_HOLD,
        value: { pending: 319, remaining: 120, uploading: true, error: null },
      },
    ],
    reset: [{ ...UPGRADE_HOLD, value: null }],
  },
  {
    name: 'schema upgrade: upload failed',
    route: '/',
    set: [
      {
        ...UPGRADE_HOLD,
        value: {
          pending: 319,
          remaining: 200,
          uploading: false,
          error: 'the sync server needs a newer version of the app (426)',
        },
      },
    ],
    reset: [{ ...UPGRADE_HOLD, value: null }],
  },
  {
    name: 'schema upgrade: needs a connection',
    route: '/',
    set: [{ target: 'store:schemaUpgrade', key: 'needsConnection', value: true }],
    reset: [{ target: 'store:schemaUpgrade', key: 'needsConnection', value: false }],
  },
  {
    name: 'sync stuck: sync page',
    route: '/settings/sync',
    signsIn: true,
    set: [SIGNED_IN, SYNC_STUCK],
    reset: [
      { ...SYNC_STUCK, value: null },
      { ...SIGNED_IN, value: null },
    ],
  },
  {
    // Signed in: the address and client IDs, or, on a server without MCP,
    // the line that says so.
    name: 'ai assistants: signed in',
    route: '/settings/mcp',
    signsIn: true,
    set: [SIGNED_IN],
    reset: [{ ...SIGNED_IN, value: null }],
  },
  {
    name: 'api keys: list',
    route: '/settings/api',
    signsIn: true,
    set: [
      SIGNED_IN,
      API_KEYS_LOADED,
      ...API_KEYS_READY,
      {
        target: API_KEYS,
        key: 'createError',
        value: 'Du hast schon 25 API-Schlüssel. Widerrufe zuerst einen.',
      },
    ],
    reset: [{ target: API_KEYS, key: 'createError', value: null }, ...API_KEYS_RESET],
  },
  {
    name: 'api keys: new key shown once',
    route: '/settings/api',
    signsIn: true,
    set: [
      SIGNED_IN,
      API_KEYS_LOADED,
      ...API_KEYS_READY,
      {
        target: API_KEYS,
        key: 'created',
        value: 'kny_' + 'Ab3dEf6hIj9lMn2pQr5tUv8xYz1bCd4fGh7jKl0n',
      },
    ],
    reset: [{ target: API_KEYS, key: 'created', value: null }, ...API_KEYS_RESET],
  },
  {
    name: 'api keys: revoke',
    route: '/settings/api',
    signsIn: true,
    set: [
      SIGNED_IN,
      API_KEYS_LOADED,
      ...API_KEYS_READY,
      { target: API_KEYS, key: 'revoking', value: apiKey() },
    ],
    reset: [{ target: API_KEYS, key: 'revoking', value: null }, ...API_KEYS_RESET],
  },
  {
    name: 'api keys: paid plan',
    route: '/settings/api',
    signsIn: true,
    set: [SIGNED_IN, API_KEYS_LOADED, { target: API_KEYS, key: 'state', value: 'paid-plan' }],
    reset: [{ ...SIGNED_IN, value: null }],
  },
  {
    name: 'sync stuck: changes waiting',
    route: '/',
    signsIn: true,
    set: [SIGNED_IN, SYNC_STUCK, { target: 'store:sync', key: 'resyncPending', value: 4 }],
    reset: [
      { target: 'store:sync', key: 'resyncPending', value: null },
      { ...SYNC_STUCK, value: null },
      { ...SIGNED_IN, value: null },
    ],
  },
  {
    name: 'first sync: keep which data',
    route: '/settings/account',
    signsIn: true,
    set: [SIGNED_IN, { target: 'store:account', key: 'firstRun', value: { switchedFrom: null } }],
    reset: [
      { target: 'store:account', key: 'firstRun', value: null },
      { ...SIGNED_IN, value: null },
    ],
  },
  {
    name: 'own sounds, one refused',
    route: '/settings/sounds',
    set: [
      { target: 'store:settings', key: 'addSound', value: 'custom' },
      {
        ...OWN_SOUNDS,
        value: [
          { id: 'a', name: 'a-rather-long-file-name-for-a-short-sound-recorded-at-home.mp3' },
          { id: 'b', name: 'ding.wav' },
        ],
      },
      {
        target: 'SoundSettingRow.vue',
        key: 'issues',
        value: [{ name: 'another-long-file-name-that-was-too-big.flac', issue: 'tooBig' }],
      },
    ],
    reset: [
      { target: 'SoundSettingRow.vue', key: 'issues', value: [] },
      { ...OWN_SOUNDS, value: [] },
      { target: 'store:settings', key: 'addSound', value: 'off' },
    ],
  },
  {
    name: 'sync details: overview',
    route: '/',
    signsIn: true,
    set: [
      SIGNED_IN,
      ...SYNC_PANEL,
      { target: 'store:settings', key: 'syncExpertMode', value: false },
    ],
    reset: [...SYNC_PANEL_RESET, { ...SIGNED_IN, value: null }],
  },
  {
    name: 'sync details: expert mode',
    route: '/',
    signsIn: true,
    set: [
      SIGNED_IN,
      ...SYNC_PANEL,
      { target: 'store:settings', key: 'syncExpertMode', value: true },
    ],
    reset: [
      ...SYNC_PANEL_RESET,
      { target: 'store:settings', key: 'syncExpertMode', value: false },
      { ...SIGNED_IN, value: null },
    ],
  },
  {
    name: 'update available',
    route: '/',
    set: [
      { target: 'store:update', key: 'view', value: { state: 'available', version: '0.12.10' } },
    ],
    reset: [{ target: 'store:update', key: 'view', value: { state: 'idle' } }],
  },
  {
    name: 'update ready',
    route: '/',
    set: [{ target: 'store:update', key: 'view', value: { state: 'ready', version: '0.2.0' } }],
    reset: [{ target: 'store:update', key: 'view', value: { state: 'idle' } }],
  },
  {
    // the month plan's own time of a day, with time already tracked on it
    name: 'goal: own time of a day',
    route: '/',
    set: [
      { target: 'index.vue', key: 'goalExpanded', value: true },
      { wait: 400 },
      {
        target: 'MonthGoalGrid.vue',
        key: 'editing',
        value: {
          dateKey: new Date().toISOString().slice(0, 10),
          isWorking: true,
          ownMs: 240 * 60_000,
          shareMs: 240 * 60_000,
          trackedMs: 95 * 60_000,
        },
      },
    ],
    reset: [
      { target: 'MonthGoalGrid.vue', key: 'editing', value: null },
      { target: 'index.vue', key: 'goalExpanded', value: false },
    ],
  },
  {
    name: 'share links: list',
    route: SHARE_ROUTE,
    signsIn: true,
    set: [SIGNED_IN, ...SHARE_READY],
    reset: SHARE_RESET,
  },
  {
    name: 'share links: new link',
    route: SHARE_ROUTE,
    signsIn: true,
    set: [
      SIGNED_IN,
      ...SHARE_READY,
      { target: SHARE, key: 'adding', value: true },
      { target: SHARE, key: 'problem', value: 'Das konnte nicht gespeichert werden.' },
    ],
    reset: [
      { target: SHARE, key: 'adding', value: false },
      { target: SHARE, key: 'problem', value: null },
      ...SHARE_RESET,
    ],
  },
  {
    name: 'share links: editing',
    route: SHARE_ROUTE,
    signsIn: true,
    set: [SIGNED_IN, ...SHARE_READY, { target: SHARE, key: 'editing', value: 's1' }],
    reset: [{ target: SHARE, key: 'editing', value: null }, ...SHARE_RESET],
  },
  {
    name: 'share links: turn off',
    route: SHARE_ROUTE,
    signsIn: true,
    set: [SIGNED_IN, ...SHARE_READY, { target: SHARE, key: 'revoking', value: shareLink() }],
    reset: [{ target: SHARE, key: 'revoking', value: null }, ...SHARE_RESET],
  },
  {
    name: 'guest links: list',
    route: GUEST_SHARE_ROUTE,
    signsIn: true,
    set: [
      SIGNED_IN,
      ...GUEST_SHARE_READY,
      { target: GUEST_SHARE, key: 'problem', value: 'Das konnte nicht gespeichert werden.' },
    ],
    reset: GUEST_SHARE_RESET,
  },
  {
    name: 'guest links: turn off',
    route: GUEST_SHARE_ROUTE,
    signsIn: true,
    set: [
      SIGNED_IN,
      ...GUEST_SHARE_READY,
      { target: GUEST_SHARE, key: 'revoking', value: guestLink() },
    ],
    reset: [{ target: GUEST_SHARE, key: 'revoking', value: null }, ...GUEST_SHARE_RESET],
  },
]
