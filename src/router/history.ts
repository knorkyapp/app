import { createWebHashHistory, createWebHistory, type RouterHistory } from 'vue-router'
import { isTauri } from '@/storage'

/**
 * How addresses look. The desktop keeps the `#` (`…/#/settings`): its pages
 * load from `tauri://`, which serves files, not routes, so a reload of a real
 * path would find nothing. The web app uses real paths (`/settings`): its
 * servers answer every path with the app (`deploy/railway/web/Caddyfile`, and
 * Vite in development).
 */
export function appHistory(): RouterHistory {
  return isTauri() ? createWebHashHistory() : createWebHistory()
}
