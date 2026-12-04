import { APP_SLUG } from '@/config/app'

export const DATABASE_FILE = `${APP_SLUG}.db`

/**
 * The name OPFSCoopSyncVFS (the browser database's file access, in
 * wa-sqlite) gives both the Web Lock over the file and the BroadcastChannel
 * that asks its holder to let go. A tab keeps the file after its last query,
 * until a message on this channel. A tab the phone has stopped cannot answer
 * that, and every other tab then waits for the file without end.
 * `tabHandover.test.ts` fails if a new version of the library renames it.
 * Never give PowerSync a `storageBucket`: the VFS then puts the bucket's name
 * in front of this one.
 */
export const DATABASE_FILE_LOCK = `ahp:/${DATABASE_FILE}`
