<script setup lang="ts">
import { useRouter } from 'vue-router'
import {
  DropdownMenuItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from 'reka-ui'
import { Menu as MenuIcon } from '@lucide/vue'
import { isTauri } from '@/storage'
import AppDropdownContent from '@/components/ui/AppDropdownContent.vue'

const router = useRouter()
const desktop = isTauri()

function goSettings() {
  void router.push('/settings')
}
async function quit() {
  if (!desktop) return
  const { invoke } = await import('@tauri-apps/api/core')
  invoke('quit_app').catch(() => {})
}
</script>

<template>
  <div class="menu">
    <DropdownMenuRoot>
      <DropdownMenuTrigger
        class="burger"
        data-test="app-menu"
        :title="$t('nav.menu')"
        :aria-label="$t('nav.menu')"
      >
        <MenuIcon :size="18" />
      </DropdownMenuTrigger>
      <AppDropdownContent data-test="app-menu-list">
        <DropdownMenuItem class="app-menu-item" data-test="menu-settings" @select="goSettings">
          {{ $t('nav.settings') }}
        </DropdownMenuItem>
        <template v-if="desktop">
          <DropdownMenuSeparator class="app-menu-sep" />
          <DropdownMenuItem class="app-menu-item danger" data-test="menu-quit" @select="quit">
            {{ $t('menu.quit') }}
          </DropdownMenuItem>
        </template>
      </AppDropdownContent>
    </DropdownMenuRoot>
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
.burger:hover,
.burger[aria-expanded='true'] {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
