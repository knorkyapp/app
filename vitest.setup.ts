import { config } from '@vue/test-utils'
import { i18n } from './src/i18n'

// make i18n available to every mounted component in tests
config.global.plugins = [...(config.global.plugins ?? []), i18n]
