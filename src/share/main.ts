import { createApp } from 'vue'
import { i18n } from '@/i18n'
import '@/styles/iosevka.css'
import '@/styles/tokens.css'
import './share.css'
import SharePage from './SharePage.vue'

// The public page a client opens from a share link (share.html). An entry of
// its own: no sign-in, no sync, no local database, only one call to the server.
if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
  document.documentElement.dataset.theme = 'dark'
}
document.documentElement.lang = i18n.global.locale.value
createApp(SharePage).use(i18n).mount('#app')
