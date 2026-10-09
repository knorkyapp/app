import { beforeEach } from 'vitest'
import { config } from '@vue/test-utils'
import { i18n } from './src/i18n'
import { __setSyncBackend } from './src/platform'
import { signedOutBackend } from './src/platform/testing/signedOutBackend'

// make i18n available to every mounted component in tests
config.global.plugins = [...(config.global.plugins ?? []), i18n]

// Signed out, sync off — unless a test installs another backend.
beforeEach(() => __setSyncBackend(signedOutBackend()))

// jsdom has no pointer capture, which VueUse's swipe asks for on every press.
// (Node-environment tests have no Element at all.)
if (typeof Element !== 'undefined') Element.prototype.setPointerCapture ??= () => {}
