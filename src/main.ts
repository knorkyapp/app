import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createWebHashHistory } from 'vue-router'
import { routes } from 'vue-router/auto-routes'
import { i18n } from './i18n'
import { installPanelGuard } from './router/panelGuard'
import App from './App.vue'
import '@fontsource/iosevka/400.css'
import '@fontsource/iosevka/500.css'
import '@fontsource/iosevka/600.css'
import '@fontsource/iosevka/700.css'
import '@fontsource/fira-code/400.css'
import '@fontsource/fira-code/500.css'
import '@fontsource/fira-code/600.css'
import '@fontsource/fira-code/700.css'
import './styles/tokens.css'

const router = createRouter({
  history: createWebHashHistory(), // hash history: robust under tauri:// and static hosting
  routes,
})
installPanelGuard(router)

createApp(App).use(createPinia()).use(router).use(i18n).mount('#app')
