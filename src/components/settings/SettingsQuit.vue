<script setup lang="ts">
import { Power } from '@lucide/vue'
import { quitApp } from '@/utils/quitApp'
import BaseButton from '@/components/ui/BaseButton.vue'

// Desktop only (the settings show it under isTauri): the X of the window may
// only hide the app, so this is the place in the window that ends it.
</script>

<template>
  <div class="quit">
    <BaseButton variant="ghost" class="quit-btn" data-test="settings-quit" @click="quitApp">
      <Power :size="16" />
      {{ $t('cmd.app.quit') }}
    </BaseButton>
  </div>
</template>

<style scoped>
.quit {
  flex: 0 0 auto;
  padding: var(--space-2) var(--space-3);
  border-top: 1px solid var(--border);
}
.quit-btn {
  width: 100%;
  justify-content: flex-start;
}
@media (max-width: 640px) {
  .quit-btn {
    min-height: 44px;
  }
}
</style>
