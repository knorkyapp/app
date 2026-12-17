import { beforeEach, vi } from 'vitest'
import { config } from '@vue/test-utils'
import { i18n } from './src/i18n'
import { __setSyncBackend } from './src/platform'
import { signedOutBackend } from './src/platform/testing/signedOutBackend'

// make i18n available to every mounted component in tests
config.global.plugins = [...(config.global.plugins ?? []), i18n]

// Features behind a switch are on in tests; a test of the switch turns it off.
beforeEach(() => vi.stubEnv('VITE_FEATURES', 'invoiceTools'))

// Signed out, sync off — unless a test installs another backend.
beforeEach(() => __setSyncBackend(signedOutBackend()))

// VueUse's swipe and the resize handles capture the pointer on every press.
// jsdom's own version throws for a pointer that is not really down, which a
// test's made-up press never is. (Node-environment tests have no Element at all.)
if (typeof Element !== 'undefined') Element.prototype.setPointerCapture = () => {}

// jsdom does no layout, so it has no scrollIntoView either; Reka's listboxes
// scroll the highlighted option into view on every arrow key.
if (typeof Element !== 'undefined') Element.prototype.scrollIntoView ??= () => {}
