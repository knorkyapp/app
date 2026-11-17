<script setup lang="ts">
import { Minus, Square, X } from '@lucide/vue'
import { useWindowControls } from '@/composables/useWindowControls'
import AppTooltip from '@/components/ui/AppTooltip.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The desktop app draws its own title bar (no system frame), so it draws the
// window's minimize, maximize and close buttons too.
const { minimize, toggleMaximize, close } = useWindowControls()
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
    <AppTooltip :label="$t('window.maximize')">
      <BaseButton
        variant="plain"
        class="winbtn"
        :aria-label="$t('window.maximize')"
        data-test="win-max"
        @click="toggleMaximize"
      >
        <Square :size="13" />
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
/* a narrow window (the phone layout): full-size buttons left the logo too
   little room, and the controls on the right slid over it */
@media (max-width: 640px) {
  .winbtn {
    width: 36px;
  }
}
</style>
