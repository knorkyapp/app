<script setup lang="ts">
import { X } from '@lucide/vue'
import { useUiStore } from '@/stores/ui'
import SidebarBrand from './SidebarBrand.vue'

// The top of the sidebar while it is a phone's slide-in panel: the wordmark on
// the left, a close button on the right.
const ui = useUiStore()
</script>

<template>
  <div class="drawer-head" data-test="sidebar-drawer-head">
    <SidebarBrand />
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
