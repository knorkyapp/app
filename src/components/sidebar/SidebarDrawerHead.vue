<script setup lang="ts">
import AppTooltip from '@/components/ui/AppTooltip.vue'
import { X } from '@lucide/vue'
import { useUiStore } from '@/stores/ui'
import AppBrand from '@/components/AppBrand.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The top of the sidebar while it is a phone's slide-in panel: the wordmark on
// the left, a close button on the right.
const ui = useUiStore()
</script>

<template>
  <div class="drawer-head" data-test="sidebar-drawer-head">
    <AppBrand class="brand" />
    <AppTooltip :label="$t('nav.closeMenu')">
      <BaseButton
        variant="plain"
        class="close"
        data-test="sidebar-close"
        :aria-label="$t('nav.closeMenu')"
        @click="ui.closeDrawer()"
      >
        <X :size="20" />
      </BaseButton>
    </AppTooltip>
  </div>
</template>

<style scoped>
.drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.brand {
  height: 30px;
  /* on the rows' edge (--row-inset, AppSidebar) */
  margin-left: var(--row-inset);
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
