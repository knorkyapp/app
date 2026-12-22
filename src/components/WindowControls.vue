<script setup lang="ts">
import { computed } from 'vue'
import { Copy, Minus, Square, X } from '@lucide/vue'
import { useWindowControls } from '@/composables/useWindowControls'
import { useWindowMaximized } from '@/composables/useWindowMaximized'
import AppTooltip from '@/components/ui/AppTooltip.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useI18n } from 'vue-i18n'

// The desktop app draws its own title bar (no system frame), so it draws the
// window's minimize, maximize and close buttons too.
const { minimize, toggleMaximize, close } = useWindowControls()
const { t } = useI18n()
const maximized = useWindowMaximized()
const maximizeLabel = computed(() => t(maximized.value ? 'window.restore' : 'window.maximize'))
</script>

<template>
  <div class="wincontrols">
    <AppTooltip :label="$t('window.minimize')">
      <BaseButton
        variant="plain"
        class="winbtn"
        :aria-label="$t('window.minimize')"
        data-test="win-min"
        @click="minimize"
      >
        <Minus :size="16" />
      </BaseButton>
    </AppTooltip>
    <AppTooltip :label="maximizeLabel">
      <BaseButton
        variant="plain"
        class="winbtn"
        :aria-label="maximizeLabel"
        data-test="win-max"
        @click="toggleMaximize"
      >
        <Copy v-if="maximized" :size="14" class="restore" data-test="win-restore-icon" />
        <Square v-else :size="13" />
      </BaseButton>
    </AppTooltip>
    <AppTooltip :label="$t('window.close')">
      <BaseButton
        variant="plain"
        class="winbtn close"
        :aria-label="$t('window.close')"
        data-test="win-close"
        @click="close"
      >
        <X :size="16" />
      </BaseButton>
    </AppTooltip>
  </div>
</template>

<style scoped>
.wincontrols {
  display: flex;
  align-items: stretch;
  height: 100%;
}
.winbtn {
  width: 44px;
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
.winbtn:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.winbtn.close:hover {
  background: #e11826;
  color: #fff;
}
/* two overlapping squares; mirrored, the back one is at the top right, as
   Windows draws it */
.restore {
  transform: scaleX(-1);
}
/* a narrow window (the phone layout): full-size buttons left the logo too
   little room, and the controls on the right slid over it */
@media (max-width: 640px) {
  .winbtn {
    width: 36px;
  }
}
</style>
