import { createApp } from 'vue'
import { i18n } from '@/i18n'
import '@/styles/iosevka.css'
import '@/styles/tokens.css'
import './share.css'
import SharePage from './SharePage.vue'
import GuestPage from './GuestPage.vue'
import { GUEST_TOKEN_PREFIX } from './useGuestPage'

// The public page a client or a guest opens from a share link (share.html).
// An entry of its own: no sign-in, no sync, no local database, only calls to
// the server with the link's token. A project link's token makes it a guest's.
if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
  document.documentElement.dataset.theme = 'dark'
}
document.documentElement.lang = i18n.global.locale.value
const forGuest = window.location.hash.slice(1).startsWith(GUEST_TOKEN_PREFIX)
createApp(forGuest ? GuestPage : SharePage)
  .use(i18n)
  .mount('#app')
