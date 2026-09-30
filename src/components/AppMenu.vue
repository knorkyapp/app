<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { Menu as MenuIcon } from '@lucide/vue'
import { isTauri } from '@/storage'

const router = useRouter()
const desktop = isTauri()
const open = ref(false)

function toggle() {
  open.value = !open.value
}
function close() {
  open.value = false
}
function goSettings() {
  router.push('/settings')
  close()
}
async function quit() {
  close()
  if (!desktop) return
  const { invoke } = await import('@tauri-apps/api/core')
  invoke('quit_app').catch(() => {})
}
</script>

<template>
  <div class="menu">
    <button class="burger" data-test="app-menu" :title="$t('nav.menu')" @click="toggle">
      <MenuIcon :size="18" />
    </button>

    <div v-if="open" class="backdrop" @click="close" />
    <ul v-if="open" class="dropdown" data-test="app-menu-list">
      <li>
        <button class="item" data-test="menu-settings" @click="goSettings">
          {{ $t('nav.settings') }}
        </button>
      </li>
      <template v-if="desktop">
        <li class="sep" role="separator" />
        <li>
          <button class="item danger" data-test="menu-quit" @click="quit">
            {{ $t('menu.quit') }}
          </button>
        </li>
      </template>
    </ul>
  </div>
</template>

<style scoped>
.menu {
  position: relative;
  height: 100%;
}
.burger {
  width: 46px;
  height: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.burger:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
}
.dropdown {
  position: absolute;
  top: 100%;
  left: 0;
  z-index: 91;
  min-width: 180px;
  margin: 0;
  padding: var(--space-1);
  list-style: none;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  box-shadow: 0 8px 24px rgba(20, 30, 50, 0.18);
}
.item {
  display: block;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.item:hover {
  background: var(--surface-hover);
}
.item.danger {
  color: var(--danger);
}
.item.danger:hover {
  background: color-mix(in srgb, var(--danger) 14%, transparent);
}
.sep {
  height: 1px;
  margin: var(--space-1) 0;
  background: var(--border);
}
</style>
