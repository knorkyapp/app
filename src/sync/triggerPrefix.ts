/**
 * Every CRUD trigger sync installs is named `sync_crud_{table}_{op}`. Its own
 * module, free of the PowerSync SDK, so the storage layer can tell whether
 * sync is on without loading sync.
 */
export const TRIGGER_PREFIX = 'sync_crud_'
