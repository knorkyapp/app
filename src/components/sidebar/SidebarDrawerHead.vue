<script setup lang="ts">
import { X } from '@lucide/vue'
import { APP_NAME } from '@/config/app'
import { useUiStore } from '@/stores/ui'

// The top of the sidebar while it is a phone's slide-in panel: the logo's
// place on the left, a close button on the right. The logo is a placeholder
// (the app's initial) until there is a real one.
const ui = useUiStore()
const initial = APP_NAME.charAt(0).toUpperCase()
</script>

<template>
  <div class="drawer-head" data-test="sidebar-drawer-head">
    <span class="logo" data-test="sidebar-logo" :title="APP_NAME" aria-hidden="true">
      {{ initial }}
    </span>
    <button
      type="button"
      class="close"
      data-test="sidebar-close"
      :title="$t('nav.closeMenu')"
      :aria-label="$t('nav.closeMenu')"
      @click="ui.closeDrawer()"
    >
      <X :size="20" />
    </button>
  </div>
</template>

<style scoped>
.drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius);
  background: var(--primary-soft);
  color: var(--primary);
  font-weight: 700;
}
.close {
  width: 34px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.close:hover {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
