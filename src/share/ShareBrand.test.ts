import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { APP_NAME, buildEnvName } from '@/config/app'
import ShareBrand from './ShareBrand.vue'

describe('ShareBrand', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('links the wordmark to the website, in a new tab', () => {
    const wrapper = mount(ShareBrand)
    const home = wrapper.get('[data-test="share-home"]')
    expect(home.attributes('href')).toBe('https://knorky.com/')
    expect(home.attributes('target')).toBe('_blank')
    expect(home.attributes('rel')).toBe('noopener')
    expect(home.attributes('aria-label')).toBe(`${APP_NAME} website`)
    expect(home.find('.wordmark svg').exists()).toBe(true)
  })

  it('shows the wordmark without a link in a build for another server', () => {
    vi.stubEnv(buildEnvName('LOGIN_URL'), 'https://auth.example.com/oidc')
    vi.stubEnv(buildEnvName('CLIENT_ID'), 'abc')
    vi.stubEnv(buildEnvName('API_URL'), 'https://api.example.com')
    const wrapper = mount(ShareBrand)
    expect(wrapper.find('a').exists()).toBe(false)
    expect(wrapper.find('[data-test="share-wordmark"]').exists()).toBe(true)
  })
})
