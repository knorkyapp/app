<script setup lang="ts">
import { Check } from '@lucide/vue'

// A row of preset colours to pick one from.
const color = defineModel<string>({ required: true })
defineProps<{ presets: readonly string[] }>()
</script>

<template>
  <div class="swatches">
    <button
      v-for="c in presets"
      :key="c"
      type="button"
      class="swatch-btn"
      :class="{ sel: color === c }"
      :style="{ background: c }"
      :data-test="`color-${c}`"
      :aria-label="$t('client.colorSwatch', { color: c })"
      :aria-pressed="color === c"
      @click="color = c"
    >
      <Check v-if="color === c" :size="16" :stroke-width="3" class="swatch-check" />
    </button>
  </div>
</template>

<style scoped>
.swatches {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}
.swatch-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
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
