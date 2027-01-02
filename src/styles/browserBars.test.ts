import { afterEach, describe, expect, it } from 'vitest'
import { colorBrowserBars } from './browserBars'
import bootTheme from './boot-theme.js?raw'

const HEAD = `
  <link rel="manifest" href="/manifest.json">
  <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#1e2228" media="(prefers-color-scheme: dark)">`

const manifest = () => document.querySelector('link[rel="manifest"]')?.getAttribute('href')
const colors = () =>
  [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.getAttribute('content'))

afterEach(() => {
  document.head.innerHTML = ''
  document.documentElement.removeAttribute('style')
  delete document.documentElement.dataset.theme
  localStorage.clear()
})

describe('the phone bars around the app', () => {
  it('take the colour of the theme, whatever the phone itself is set to', () => {
    document.head.innerHTML = HEAD
    document.documentElement.style.setProperty('--surface', ' #343746')
    colorBrowserBars('dracula')
    expect(colors()).toEqual(['#343746', '#343746'])
    expect(manifest()).toBe('/manifest-dracula.json')
  })

  it('keep their colour while the styles are not there', () => {
    document.head.innerHTML = HEAD
    colorBrowserBars('dracula')
    expect(colors()).toEqual(['#ffffff', '#1e2228'])
  })

  it('get no manifest where the page has none, as on the desktop', () => {
    colorBrowserBars('dracula')
    expect(manifest()).toBeUndefined()
  })

  it('have the manifest of the saved theme before the page is drawn', () => {
    document.head.innerHTML = HEAD
    localStorage.setItem('boot-theme', JSON.stringify({ theme: 'nord' }))
    new Function(bootTheme)()
    expect(manifest()).toBe('/manifest-nord.json')
  })
})
