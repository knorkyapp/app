<script setup lang="ts">
import AppTooltip from '@/components/ui/AppTooltip.vue'
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  DropdownMenuItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from 'reka-ui'
import { Menu as MenuIcon } from '@lucide/vue'
import { isTauri } from '@/storage'
import { saveNotesBeforeQuit } from '@/notes/quitSave'
import AppDropdownContent from '@/components/ui/AppDropdownContent.vue'

const router = useRouter()
const desktop = isTauri()

// The tooltip around the button places a popup of its own, and the button
// registers with the nearest one: the tooltip's. The list is placed against
// the button by name, so it hangs from it rather than the window's corner.
const trigger = ref<{ $el?: HTMLElement } | null>(null)
const triggerEl = computed(() => trigger.value?.$el ?? null)

function goSettings() {
  void router.push('/settings')
}
async function quit() {
  if (!desktop) return
  await saveNotesBeforeQuit()
  const { invoke } = await import('@tauri-apps/api/core')
  invoke('quit_app').catch(() => {})
}
</script>

<template>
  <div class="menu">
    <DropdownMenuRoot>
      <AppTooltip :label="$t('nav.menu')">
        <DropdownMenuTrigger
          ref="trigger"
          class="burger"
          data-test="app-menu"
          :aria-label="$t('nav.menu')"
        >
          <MenuIcon :size="18" />
        </DropdownMenuTrigger>
      </AppTooltip>
      <AppDropdownContent :reference="triggerEl" data-test="app-menu-list">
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
