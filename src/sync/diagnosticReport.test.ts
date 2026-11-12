// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { diagnosticReport } from './diagnosticReport'
import type { SyncDiagnostics } from './diagnostics'
import { offView } from './status'

const details: SyncDiagnostics = {
  platform: 'web',
  transition: false,
  connected: true,
  subject: 'logto-sub-123',
  paused: false,
  pausedForProtocol: null,
  protocol: 4,
  needsResync: false,
  enabledFor: 'logto-sub-123',
  deviceId: 'device-1',
  apiUrl: 'https://api.example',
  credentials: { endpoint: 'https://ps.example', fetchedAt: '2026-10-21T10:00:00.000Z' },
  firstSyncPending: false,
  stream: null,
  queue: {
    total: 1,
    entries: [
      { id: 1, txId: 1, op: 'PUT', table: 'tasks', rowId: 't1', data: { title: 'Secret plan' } },
    ],
  },
  logDir: null,
}

describe('diagnosticReport', () => {
  it('keeps the status, the details and the log, without contents or account id', () => {
    const report = diagnosticReport(offView(), details, [], '2026-10-21T10:00:00.000Z')
    const parsed = JSON.parse(report)
    expect(parsed.generatedAt).toBe('2026-10-21T10:00:00.000Z')
    expect(parsed.status.state).toBe('off')
    expect(parsed.details.queue.entries).toEqual([
      { id: 1, txId: 1, op: 'PUT', table: 'tasks', rowId: 't1' },
    ])
    expect(parsed.details.subject).toBe('set')
    expect(parsed.details.enabledFor).toBe('set')
    expect(parsed.details.deviceId).toBe('device-1')
    expect(report).not.toContain('Secret plan')
    expect(report).not.toContain('logto-sub-123')
  })

  it('says null for what is not there', () => {
    const parsed = JSON.parse(diagnosticReport(null, null, [], 't'))
    expect(parsed).toEqual({ generatedAt: 't', status: null, details: null, events: [] })
  })
})
