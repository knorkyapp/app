// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createTestSqlRepository } from '@/storage/sql/testing/testRepository'
import { decodeCompleteBackup } from '@/backup/completeBackup'
import { isOwnBackupFile } from './backupFile'
import {
  BACKUP_STRATEGIES,
  DEFAULT_BACKUP_STRATEGY_ID,
  resolveBackupStrategy,
} from './backupStrategies'
import { APP_SLUG } from '@/config/app'

const NOW = new Date(2026, 5, 18, 11, 45, 46)

describe('backup strategies', () => {
  it('registers unique, non-empty ids', () => {
    const ids = BACKUP_STRATEGIES.map((s) => s.id)
    expect(ids.length).toBeGreaterThan(0)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toBeTruthy()
  })

  it('has a default that is actually registered', () => {
    expect(BACKUP_STRATEGIES.map((s) => s.id)).toContain(DEFAULT_BACKUP_STRATEGY_ID)
  })

  it('resolves a known id', () => {
    for (const s of BACKUP_STRATEGIES) expect(resolveBackupStrategy(s.id)).toBe(s)
  })

  it('falls back to the default for an unknown or missing id', () => {
    // a strategy dropped in a later release must not break the user's backups
    expect(resolveBackupStrategy('retired-format').id).toBe(DEFAULT_BACKUP_STRATEGY_ID)
    expect(resolveBackupStrategy(null).id).toBe(DEFAULT_BACKUP_STRATEGY_ID)
    expect(resolveBackupStrategy(undefined).id).toBe(DEFAULT_BACKUP_STRATEGY_ID)
  })

  it('names files so rotation recognises them as ours', () => {
    for (const s of BACKUP_STRATEGIES) expect(isOwnBackupFile(s.fileName(NOW))).toBe(true)
    expect(resolveBackupStrategy('complete-v1').fileName(NOW)).toBe(
      `${APP_SLUG}-backup_2026-06-18_114546.json.gz`,
    )
    expect(resolveBackupStrategy('json-v1').fileName(NOW)).toBe(
      `${APP_SLUG}-backup_2026-06-18_114546.json`,
    )
  })

  it('defaults to the complete backup', () => {
    expect(DEFAULT_BACKUP_STRATEGY_ID).toBe('complete-v1')
  })

  it('builds each format from a repository', async () => {
    const repo = createTestSqlRepository()
    const ws = await repo.createWorkspace({ name: 'W', color: '#112233' })
    await repo.createClient({ workspaceId: ws.id, name: 'C', color: '#112233' })

    const complete = await resolveBackupStrategy('complete-v1').build(repo, NOW, 'en')
    expect(complete).toBeInstanceOf(Uint8Array)
    const decoded = await decodeCompleteBackup(complete as Uint8Array)
    expect(decoded.tables.clients.rows).toHaveLength(1)

    const sp = await resolveBackupStrategy('json-v1').build(repo, NOW, 'en')
    expect(JSON.parse(sp as string).crossModelVersion).toBeDefined()
  })
})
