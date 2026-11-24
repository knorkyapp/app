<script setup lang="ts">
import { SwitchRoot, SwitchThumb } from 'reka-ui'

// An on/off setting: a reka switch, big enough to hit with a thumb. Inside
// a <label> (SettingRow), a click on the label's text flips it too. Its
// `data-test`, `aria-label` and the like land on the switch itself.
const on = defineModel<boolean>({ required: true })
defineProps<{ disabled?: boolean; name?: string }>()
</script>

<template>
  <SwitchRoot v-model="on" class="base-switch" :disabled="disabled" :name="name">
    <SwitchThumb class="thumb" />
  </SwitchRoot>
</template>

<style scoped>
/* 44 × 24: the track a thumb can find; the tap area below makes it 44 tall,
   not wider, so nothing reaches past the switch's own box on the side. */
.base-switch {
  position: relative;
  flex: 0 0 auto;
  width: 44px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: color-mix(in srgb, var(--text-muted) 45%, transparent);
  cursor: pointer;
  transition: background 0.15s ease;
}
.base-switch::after {
  content: '';
  position: absolute;
  inset: -10px 0;
}
.base-switch[data-state='checked'] {
  background: var(--primary);
}
.base-switch:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
.base-switch[data-disabled] {
  cursor: not-allowed;
  opacity: 0.5;
}
.thumb {
  display: block;
  width: 20px;
  height: 20px;
  margin-left: 2px;
  border-radius: 50%;
  background: var(--surface);
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.25);
  transition: transform 0.15s ease;
}
.thumb[data-state='checked'] {
  transform: translateX(20px);
}
@media (prefers-reduced-motion: reduce) {
  .base-switch,
  .thumb {
    transition: none;
  }
}
</style>
