import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import MarkdownView from './MarkdownView.vue'

// The decision of *whether* to step in front of the anchor belongs to
// openExternalFromEvent and is tested there; here we only care that every link
// this component draws is wired to it.
const opened = vi.fn()
vi.mock('@/utils/openExternal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/openExternal')>()
  return { ...actual, openExternalFromEvent: (_e: MouseEvent, url: string) => opened(url) }
})

function render(source: string) {
  return mount(MarkdownView, { props: { source } })
}

describe('MarkdownView', () => {
  beforeEach(() => {
    opened.mockReset()
  })

  it('renders markdown as elements, not as its source text', () => {
    const wrapper = render('# Title\n\nSome **bold** text.')
    expect(wrapper.find('h1').text()).toBe('Title')
    expect(wrapper.find('strong').text()).toBe('bold')
    expect(wrapper.text()).not.toContain('**')
  })

  it('renders lists, quotes and code blocks', () => {
    const wrapper = render('- one\n- two\n\n> note\n\n```\nx = 1\n```')
    expect(wrapper.findAll('li')).toHaveLength(2)
    expect(wrapper.find('blockquote').text()).toBe('note')
    expect(wrapper.find('pre code').text()).toBe('x = 1')
  })

  it('shows nothing at all for an empty description', () => {
    expect(render('   ').text()).toBe('')
  })

  describe('safety', () => {
    // The webview has no CSP and reaches the database through Tauri, so script
    // from an issue description must never become script in the window.
    it('does not turn injected HTML into elements', () => {
      const source = '<script>alert(1)</script><img src=x onerror=alert(1)>'
      const wrapper = render(source)

      // the only element the injection produced is the paragraph holding it
      const tags = [...wrapper.element.querySelectorAll('*')].map((el) => el.tagName)
      expect(tags).toEqual(['P'])
      // and it survives on screen as exactly the text the author typed
      expect(wrapper.text()).toBe(source)
    })

    it('renders a rejected link as text, with nothing to click', () => {
      const wrapper = render('[click me](javascript:alert(1))')
      expect(wrapper.find('a').exists()).toBe(false)
      expect(wrapper.text()).toContain('click me')
    })
  })

  describe('links', () => {
    it('opens a link in the system browser rather than navigating the app', async () => {
      const wrapper = render('see [the docs](https://example.com/x)')
      const link = wrapper.find('a')
      expect(link.attributes('href')).toBe('https://example.com/x')
      expect(link.attributes('rel')).toBe('noreferrer')

      await link.trigger('click')
      expect(opened).toHaveBeenCalledWith('https://example.com/x')
    })

    it('opens a link on middle-click too', async () => {
      const wrapper = render('[docs](https://example.com/x)')

      await wrapper.find('a').trigger('auxclick', { button: 1 })
      expect(opened).toHaveBeenCalledWith('https://example.com/x')

      opened.mockReset()
      await wrapper.find('a').trigger('auxclick', { button: 2 })
      expect(opened).not.toHaveBeenCalled()
    })

    it('links a bare URL, the way both providers do', () => {
      const wrapper = render('reported at https://example.com/bug')
      expect(wrapper.find('a').attributes('href')).toBe('https://example.com/bug')
    })
  })

  describe('images', () => {
    // Linear's attachments sit behind an authenticated host, so an <img> would
    // render a broken frame; the link is the honest thing to show.
    it('offers an image as a link out instead of fetching it', async () => {
      const wrapper = render('![a screenshot](https://uploads.linear.app/x.png)')
      expect(wrapper.find('img').exists()).toBe(false)

      const chip = wrapper.find('a.md-image')
      expect(chip.text()).toContain('a screenshot')
      await chip.trigger('click')
      expect(opened).toHaveBeenCalledWith('https://uploads.linear.app/x.png')
    })

    it('falls back to a generic label when there is no alt text', () => {
      expect(render('![](https://uploads.linear.app/x.png)').find('a.md-image').text()).toBe(
        'Image',
      )
    })
  })

  describe('task lists', () => {
    it('draws a box per item and drops the brackets from the text', () => {
      const wrapper = render('- [ ] open one\n- [x] done one')
      const items = wrapper.findAll('li.md-task')
      expect(items).toHaveLength(2)
      expect(items[0].text()).toBe('open one')
      expect(items[0].classes()).not.toContain('checked')
      expect(items[1].text()).toBe('done one')
      expect(items[1].classes()).toContain('checked')
    })

    it('leaves a plain list item as a plain list item', () => {
      expect(render('- plain').find('li.md-task').exists()).toBe(false)
    })
  })
})
