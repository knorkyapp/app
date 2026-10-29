import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { FONTS_URL } from '@/config/hosted'
import { loadFont, __resetFontLoader } from './fontLoader'

const fsReadFile = vi.fn()
const fsWriteFile = vi.fn()
const fsExists = vi.fn()
const fsMkdir = vi.fn()
const httpFetch = vi.fn()

vi.mock('@tauri-apps/plugin-fs', () => ({
  readFile: (...a: unknown[]) => fsReadFile(...a),
  writeFile: (...a: unknown[]) => fsWriteFile(...a),
  exists: (...a: unknown[]) => fsExists(...a),
  mkdir: (...a: unknown[]) => fsMkdir(...a),
  BaseDirectory: { AppCache: 'AppCache' },
}))
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: (...a: unknown[]) => httpFetch(...a) }))

interface Face {
  family: string
  source: string | ArrayBuffer | Uint8Array
  descriptors: FontFaceDescriptors
}
let added: Face[] = []
// a woff2 file starts with these four bytes
const WOFF2 = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 7])

class FakeFontFace {
  constructor(
    public family: string,
    public source: string | ArrayBuffer | Uint8Array,
    public descriptors: FontFaceDescriptors,
  ) {}
  load() {
    return Promise.resolve(this)
  }
}

function pretendDesktop(on: boolean): void {
  if (on) (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
  else delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
}

async function freshLoader() {
  __resetFontLoader()
  return { loadFont }
}

describe('loadFont', () => {
  beforeEach(() => {
    added = []
    vi.stubGlobal('FontFace', FakeFontFace)
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { add: (f: Face) => added.push(f) },
    })
    for (const m of [fsReadFile, fsWriteFile, fsExists, fsMkdir, httpFetch]) m.mockReset()
  })
  afterEach(() => {
    pretendDesktop(false)
    vi.unstubAllGlobals()
  })

  it('on the web, adds every weight and subset from the app’s own /fonts/', async () => {
    const { loadFont } = await freshLoader()
    await loadFont('fira-code')
    expect(added).toHaveLength(8)
    const regular = added.find(
      (f) => f.descriptors.weight === '400' && String(f.source).includes('-latin-400-'),
    )
    expect(regular?.family).toBe('Fira Code')
    expect(regular?.source).toBe(`url(/fonts/fira-code-latin-400-normal.woff2) format('woff2')`)
    expect(regular?.descriptors.unicodeRange).toMatch(/^U\+0000-00FF/)
    expect(httpFetch).not.toHaveBeenCalled()
  })

  it('on the desktop, uses the saved copy and does not download it again', async () => {
    pretendDesktop(true)
    fsExists.mockResolvedValue(true)
    fsReadFile.mockResolvedValue(new Uint8Array([1, 2, 3]))
    const { loadFont } = await freshLoader()
    await loadFont('fira-code')
    expect(httpFetch).not.toHaveBeenCalled()
    expect(fsReadFile).toHaveBeenCalledWith('fonts/fira-code-latin-400-normal.woff2', {
      baseDir: 'AppCache',
    })
    expect(added).toHaveLength(8)
    expect(added[0].source).toBeInstanceOf(ArrayBuffer)
  })

  it('on the desktop, downloads a missing font once and saves it', async () => {
    pretendDesktop(true)
    fsExists.mockResolvedValue(false)
    httpFetch.mockImplementation(async () => new Response(WOFF2, { status: 200 }))
    const { loadFont } = await freshLoader()
    await loadFont('fira-code')
    await loadFont('fira-code')
    expect(httpFetch).toHaveBeenCalledTimes(8)
    expect(httpFetch).toHaveBeenCalledWith(`${FONTS_URL}/fira-code-latin-400-normal.woff2`)
    expect(fsWriteFile).toHaveBeenCalledWith('fonts/fira-code-latin-400-normal.woff2', WOFF2, {
      baseDir: 'AppCache',
    })
    expect(added).toHaveLength(8)
  })

  it('on the desktop, refuses to save a download that is not a font', async () => {
    pretendDesktop(true)
    fsExists.mockResolvedValue(false)
    httpFetch.mockImplementation(async () => new Response('<!doctype html>', { status: 200 }))
    const { loadFont } = await freshLoader()
    await expect(loadFont('fira-code')).rejects.toThrow()
    expect(fsWriteFile).not.toHaveBeenCalled()
  })

  it('on the desktop, fails without saving when the download fails, and tries again later', async () => {
    pretendDesktop(true)
    fsExists.mockResolvedValue(false)
    httpFetch.mockImplementation(async () => new Response('', { status: 404 }))
    const { loadFont } = await freshLoader()
    await expect(loadFont('fira-code')).rejects.toThrow()
    expect(fsWriteFile).not.toHaveBeenCalled()
    expect(added).toHaveLength(0)

    httpFetch.mockImplementation(async () => new Response(WOFF2, { status: 200 }))
    await loadFont('fira-code')
    expect(added).toHaveLength(8)
  })
})
