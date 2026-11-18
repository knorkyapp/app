<script setup lang="ts">
import { Check } from '@lucide/vue'
import { COLOR_PRESETS } from '@/config/colors'
import BaseButton from '@/components/ui/BaseButton.vue'

// The row of preset colours the forms pick from.
const color = defineModel<string>({ required: true })
</script>

<template>
  <div class="swatches">
    <BaseButton
      v-for="c in COLOR_PRESETS"
      :key="c"
      variant="plain"
      class="swatch-btn"
      :class="{ sel: color === c }"
      :style="{ background: c }"
      :data-test="`color-${c}`"
      :aria-label="$t('client.colorSwatch', { color: c })"
      :aria-pressed="color === c"
      @click="color = c"
    >
      <Check v-if="color === c" :size="16" :stroke-width="3" class="swatch-check" />
    </BaseButton>
  </div>
</template>

<style scoped>
/* One row, always: on a narrow phone the gaps and then the swatches shrink,
   instead of the eighth one wrapping onto a line of its own. */
.swatches {
  display: flex;
  gap: clamp(4px, 2.5vw, var(--space-3));
}
.swatch-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 1 34px;
  min-width: 0;
  aspect-ratio: 1;
  padding: 0;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
  color: #fff;
  box-shadow: 0 0 0 1px var(--border);
  transition:
    transform 0.14s cubic-bezier(0.34, 1.56, 0.64, 1),
    box-shadow 0.14s ease;
}
.swatch-btn:hover {
  transform: scale(1.14);
}
.swatch-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--text) 55%, transparent);
}
.swatch-btn.sel {
  transform: scale(1.14);
  box-shadow:
    0 0 0 2px var(--surface),
    0 0 0 4px var(--text);
}
.swatch-check {
  filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.35));
}
@media (prefers-reduced-motion: reduce) {
  .swatch-btn {
    transition: none;
  }
  .swatch-btn:hover {
    transform: none;
  }
}
</style>
