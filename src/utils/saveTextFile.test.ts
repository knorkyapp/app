import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { saveTextFile } from './saveTextFile'

const saveDialogMock = vi.fn()
const writeTextFileMock = vi.fn()
vi.mock('@tauri-apps/plugin-dialog', () => ({
  save: (...args: unknown[]) => saveDialogMock(...args),
}))
vi.mock('@tauri-apps/plugin-fs', () => ({
  writeTextFile: (...args: unknown[]) => writeTextFileMock(...args),
}))

// Same trick used by settings/backup.test.ts: `isTauri()` reads this global
// directly, so toggling it fakes the desktop shell without mocking `@/storage`.
function pretendDesktop(on: boolean): void {
  if (on) (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
  else delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
}

describe('saveTextFile', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // jsdom does not implement the Blob object-URL APIs the browser fallback
    // uses; stub them so that branch is exercised without a real browser.
    URL.createObjectURL = vi.fn(() => 'blob:mock')
    URL.revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    pretendDesktop(false)
  })

  it('writes through the Tauri dialog on the desktop', async () => {
    pretendDesktop(true)
    saveDialogMock.mockResolvedValue('C:/tmp/report.csv')
    expect(await saveTextFile('a,b', 'report.csv')).toBe(true)
    expect(writeTextFileMock).toHaveBeenCalledWith('C:/tmp/report.csv', 'a,b')
  })

  it('reports cancellation without writing anything', async () => {
    pretendDesktop(true)
    saveDialogMock.mockResolvedValue(null)
    expect(await saveTextFile('a,b', 'report.csv')).toBe(false)
    expect(writeTextFileMock).not.toHaveBeenCalled()
  })

  it('falls back to a browser download when not on the desktop', async () => {
    pretendDesktop(false)
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    expect(await saveTextFile('a,b', 'report.csv')).toBe(true)
    expect(clickSpy).toHaveBeenCalled()
    clickSpy.mockRestore()
  })

  it('revokes the object URL even when the click throws', async () => {
    pretendDesktop(false)
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
      throw new Error('boom')
    })
    await expect(saveTextFile('a,b', 'report.csv')).rejects.toThrow('boom')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock')
    clickSpy.mockRestore()
  })
})
