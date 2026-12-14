import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { saveBinaryFile } from './saveBinaryFile'

const saveDialogMock = vi.fn()
const writeFileMock = vi.fn()
vi.mock('@tauri-apps/plugin-dialog', () => ({
  save: (...args: unknown[]) => saveDialogMock(...args),
}))
vi.mock('@tauri-apps/plugin-fs', () => ({
  writeFile: (...args: unknown[]) => writeFileMock(...args),
}))

const XLSX = {
  name: 'Excel',
  extension: 'xlsx',
  mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
const bytes = new Uint8Array([80, 75, 3, 4])

// `isTauri()` reads this global, so setting it fakes the desktop shell.
function pretendDesktop(on: boolean): void {
  if (on) (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
  else delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
}

describe('saveBinaryFile', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    URL.createObjectURL = vi.fn(() => 'blob:mock')
    URL.revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    pretendDesktop(false)
  })

  it('writes the bytes through the Tauri dialog, filtered to the kind', async () => {
    pretendDesktop(true)
    saveDialogMock.mockResolvedValue('C:/tmp/sheet.xlsx')
    expect(await saveBinaryFile(bytes, 'sheet.xlsx', XLSX)).toBe(true)
    expect(saveDialogMock).toHaveBeenCalledWith({
      defaultPath: 'sheet.xlsx',
      filters: [{ name: 'Excel', extensions: ['xlsx'] }],
    })
    expect(writeFileMock).toHaveBeenCalledWith('C:/tmp/sheet.xlsx', bytes)
  })

  it('writes nothing when the dialog is cancelled', async () => {
    pretendDesktop(true)
    saveDialogMock.mockResolvedValue(null)
    expect(await saveBinaryFile(bytes, 'sheet.xlsx', XLSX)).toBe(false)
    expect(writeFileMock).not.toHaveBeenCalled()
  })

  it('downloads in the browser and releases the object URL', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    expect(await saveBinaryFile(bytes, 'sheet.xlsx', XLSX)).toBe(true)
    expect(clickSpy).toHaveBeenCalled()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock')
    clickSpy.mockRestore()
  })
})
