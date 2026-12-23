import { systemClock, uuidGen, type Clock, type IdGen, type Repository } from '../Repository'
import type { SqlContext } from './common'
import type { SqlExecutor } from './executor'
import * as breaks from './breaks'
import * as clients from './clients'
import { dataFingerprint } from './dataFingerprint'
import * as entries from './entries'
import * as invoiceExports from './invoiceExports'
import * as projects from './projects'
import * as savedViews from './savedViews'
import * as search from './search'
import * as tableDump from './tableDump'
import * as tags from './tags'
import * as agentWork from './agentWork'
import * as taskFields from './taskFields'
import * as taskLinks from './taskLinks'
import * as tasks from './tasks'
import * as workingDays from './workingDays'
import * as accountSettings from './accountSettings'
import * as dashboardWidgets from './dashboardWidgets'
import * as notes from './notes'
import * as workspaces from './workspaces'
import { shareReads } from './sharedReads'

/**
 * The Danger-zone resets. They stay with the host, not in SQL here: they drop
 * or empty every table and must coordinate with sync (refused while signed
 * in, sync disconnected first), which only the host can do.
 */
export type Maintenance = Pick<Repository, 'wipeAllData' | 'rebuildDatabase'>

export interface SqlAdapterDeps {
  clock?: Clock
  ids?: IdGen
}

/**
 * The repository over SQL: every read and write the app makes, written once.
 * The desktop runs it on its SQLite file through Rust; tests run it on Node's
 * SQLite. Input is validated with the shared Zod schemas inside each write.
 */
export function createSqlAdapter(
  db: SqlExecutor,
  maintenance: Maintenance,
  deps: SqlAdapterDeps = {},
): Repository {
  const ctx: SqlContext = {
    db: shareReads(db),
    clock: deps.clock ?? systemClock,
    ids: deps.ids ?? uuidGen,
  }
  return {
    listWorkspaces: () => workspaces.listWorkspaces(ctx),
    listAllWorkspaces: () => workspaces.listAllWorkspaces(ctx),
    createWorkspace: (input) => workspaces.createWorkspace(ctx, input),
    updateWorkspace: (w, baseline) => workspaces.updateWorkspace(ctx, w, baseline),
    archiveWorkspace: (id) => workspaces.archiveWorkspace(ctx, id),
    deleteWorkspace: (id) => workspaces.deleteWorkspace(ctx, id),

    listClients: () => clients.listClients(ctx),
    listAllClients: () => clients.listAllClients(ctx),
    createClient: (input) => clients.createClient(ctx, input),
    updateClient: (c, baseline) => clients.updateClient(ctx, c, baseline),
    archiveClient: (id) => clients.archiveClient(ctx, id),
    deleteClient: (id) => clients.deleteClient(ctx, id),

    listTags: () => tags.listTags(ctx),
    listAllTags: () => tags.listAllTags(ctx),
    createTag: (input) => tags.createTag(ctx, input),
    updateTag: (t, baseline) => tags.updateTag(ctx, t, baseline),
    archiveTag: (id) => tags.archiveTag(ctx, id),
    deleteTag: (id) => tags.deleteTag(ctx, id),

    listAllTaskFields: () => taskFields.listAllTaskFields(ctx),
    createTaskField: (input) => taskFields.createTaskField(ctx, input),
    updateTaskField: (f, baseline) => taskFields.updateTaskField(ctx, f, baseline),
    moveTaskField: (id, direction) => taskFields.moveTaskField(ctx, id, direction),
    deleteTaskField: (id) => taskFields.deleteTaskField(ctx, id),
    listAgentWork: (from, to) => agentWork.listAgentWork(ctx, from, to),
    listAgentWorkForTask: (taskId) => agentWork.listAgentWorkForTask(ctx, taskId),
    listAgentsAtWork: (now) => agentWork.listAgentsAtWork(ctx, now),
    listTaskFieldValues: (taskId) => taskFields.listTaskFieldValues(ctx, taskId),
    setTaskFieldValue: (taskId, fieldId, value) =>
      taskFields.setTaskFieldValue(ctx, taskId, fieldId, value),
    taskIdsWithFieldText: (query) => taskFields.taskIdsWithFieldText(ctx, query),

    listSavedViews: () => savedViews.listSavedViews(ctx),
    createSavedView: (input) => savedViews.createSavedView(ctx, input),
    updateSavedView: (v, baseline) => savedViews.updateSavedView(ctx, v, baseline),
    deleteSavedView: (id) => savedViews.deleteSavedView(ctx, id),

    listInvoiceExports: (clientId) => invoiceExports.listInvoiceExports(ctx, clientId),
    createInvoiceExport: (input) => invoiceExports.createInvoiceExport(ctx, input),

    listProjects: () => projects.listProjects(ctx),
    listAllProjects: () => projects.listAllProjects(ctx),
    createProject: (input) => projects.createProject(ctx, input),
    updateProject: (p, baseline) => projects.updateProject(ctx, p, baseline),
    archiveProject: (id) => projects.archiveProject(ctx, id),

    taskDescription: (id) => tasks.taskDescription(ctx, id),
    listTaskDescriptions: () => tasks.listTaskDescriptions(ctx),
    listTasks: (filter) => tasks.listTasks(ctx, filter),
    createTask: (input) => tasks.createTask(ctx, input),
    updateTask: (t, baseline) => tasks.updateTask(ctx, t, baseline),
    updateTasks: (pairs) => tasks.updateTasks(ctx, pairs),
    setTaskDone: (id, done) => tasks.setTaskDone(ctx, id, done),
    ensureDefaultProject: (input) => projects.ensureDefaultProject(ctx, input),
    deleteTask: (id) => tasks.deleteTask(ctx, id),

    createTaskFromIssue: (input, link) => taskLinks.createTaskFromIssue(ctx, input, link),
    linkTask: (taskId, link) => taskLinks.linkTask(ctx, taskId, link),
    getTaskLink: (taskId) => taskLinks.getTaskLink(ctx, taskId),
    getTaskLinkByExternal: (source, externalId) =>
      taskLinks.getTaskLinkByExternal(ctx, source, externalId),
    listTaskLinks: () => taskLinks.listTaskLinks(ctx),
    setTaskLinkDetails: (source, externalId, details) =>
      taskLinks.setTaskLinkDetails(ctx, source, externalId, details),
    setTaskLinkStatuses: (updates) => taskLinks.setTaskLinkStatuses(ctx, updates),

    createEntry: (input) => entries.createEntry(ctx, input),
    startTimer: (taskId, note, deviceId) => entries.startTimer(ctx, taskId, note, deviceId),
    stopTimer: (id, durationMs, options) => entries.stopTimer(ctx, id, durationMs, options),
    setEntryDuration: (id, durationMs, deviceId) =>
      entries.setEntryDuration(ctx, id, durationMs, deviceId),
    getRunningEntries: () => entries.getRunningEntries(ctx),
    listEntries: (query) => entries.listEntries(ctx, query),
    taskTimeTotals: (today, since) => entries.taskTimeTotals(ctx, today, since),
    listEntriesByTask: (taskId) => entries.listEntriesByTask(ctx, taskId),
    lastTrackedProjectId: () => entries.lastTrackedProjectId(ctx),
    updateEntry: (id, patch, baseline) => entries.updateEntry(ctx, id, patch, baseline),
    deleteEntry: (id) => entries.deleteEntry(ctx, id),
    claimRunningEntry: (id, deviceId) => entries.claimRunningEntry(ctx, id, deviceId),
    startBreak: (deviceId, note) => breaks.startBreak(ctx, deviceId, note),
    addBreak: (deviceId, start, end, note) => breaks.addBreak(ctx, deviceId, start, end, note),
    endBreak: (id, endIso) => breaks.endBreak(ctx, id, endIso),
    updateBreak: (id, patch) => breaks.updateBreak(ctx, id, patch),
    deleteBreak: (id) => breaks.deleteBreak(ctx, id),
    runningBreak: () => breaks.runningBreak(ctx),
    latestFinishedBreak: () => breaks.latestFinishedBreak(ctx),
    listBreaks: (fromIso, toIso) => breaks.listBreaks(ctx, fromIso, toIso),
    listWorkingDays: () => workingDays.listWorkingDays(ctx),
    setWorkingDay: (day, working, minutes) => workingDays.setWorkingDay(ctx, day, working, minutes),
    getAccountSetting: (name) => accountSettings.getAccountSetting(ctx, name),
    setAccountSetting: (name, value) => accountSettings.setAccountSetting(ctx, name, value),
    listDashboardWidgets: () => dashboardWidgets.listDashboardWidgets(ctx),
    createDashboardWidget: (input) => dashboardWidgets.createDashboardWidget(ctx, input),
    updateDashboardWidget: (id, patch) => dashboardWidgets.updateDashboardWidget(ctx, id, patch),
    deleteDashboardWidget: (id) => dashboardWidgets.deleteDashboardWidget(ctx, id),

    listNotes: () => notes.listNotes(ctx),
    createNote: (input) => notes.createNote(ctx, input),
    updateNote: (id, patch) => notes.updateNote(ctx, id, patch),
    saveNoteBody: (id, body, baseRev) => notes.saveNoteBody(ctx, id, body, baseRev),
    deleteNote: (id) => notes.deleteNote(ctx, id),

    search: (query) => search.search(ctx, query),

    wipeAllData: () => maintenance.wipeAllData(),
    rebuildDatabase: (force) => maintenance.rebuildDatabase(force),

    dumpTables: () => tableDump.dumpTables(ctx),
    restoreTables: (dump) => tableDump.restoreTables(ctx, dump),

    dataFingerprint: () => dataFingerprint(ctx),
  }
}
