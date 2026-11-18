<script setup lang="ts">
import { computed } from 'vue'
import { Check, Pipette } from '@lucide/vue'
import { TAG_COLOR_PRESETS } from '@/utils/colors'
import BaseButton from '@/components/ui/BaseButton.vue'

// The colours a tag is made in: the preset swatches, the same on the settings
// page and the task side so a tag looks the same wherever it was made, and a
// last swatch that opens the system's own colour picker for any other colour.
const color = defineModel<string>({ required: true })
// prefixes each swatch's data-test, so the two places that use this keep theirs
defineProps<{ testPrefix: string }>()

const isCustom = computed(() => !(TAG_COLOR_PRESETS as readonly string[]).includes(color.value))
</script>

<template>
  <div class="swatches">
    <BaseButton
      v-for="c in TAG_COLOR_PRESETS"
      :key="c"
      variant="plain"
      class="swatch-btn"
      :class="{ sel: color === c }"
      :style="{ background: c }"
      :data-test="`${testPrefix}-${c}`"
      :aria-label="$t('tags.colorLabel', { color: c })"
      :aria-pressed="color === c"
      @click="color = c"
    >
      <Check v-if="color === c" :size="13" :stroke-width="3" class="swatch-check" />
    </BaseButton>
    <!-- The native input sits invisibly over the swatch: a click on it is a
         click on the input, which is what opens the picker everywhere
         (a hidden input's .click() does not on every platform). -->
    <label
      class="swatch-btn custom"
      :class="{ sel: isCustom }"
      :style="isCustom ? { background: color } : undefined"
      :title="$t('tags.customColor')"
    >
      <Check v-if="isCustom" :size="13" :stroke-width="3" class="swatch-check" />
      <Pipette v-else :size="11" :stroke-width="2.5" class="swatch-check" />
      <input
        v-model="color"
        type="color"
        name="tag-color"
        :data-test="`${testPrefix}-custom`"
        :aria-label="$t('tags.customColor')"
      />
    </label>
  </div>
</template>

<style scoped>
.swatches {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.swatch-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
  color: #fff;
  box-shadow: 0 0 0 1px var(--border);
}
.swatch-btn.sel {
  box-shadow:
    0 0 0 2px var(--surface),
    0 0 0 4px var(--text);
}
/* the colour input is invisible over its swatch, so the swatch shows its focus */
.custom:has(input:focus-visible) {
  outline: 2px solid var(--primary);
  outline-offset: 3px;
}
.swatch-check {
  filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.35));
}
/* "any other colour": a colour wheel until one is picked, then that colour */
.custom {
  background: conic-gradient(#d23b3b, #e8a13c, #1f9d57, #0ea5e9, #8b5cf6, #ec4899, #d23b3b);
}
.custom input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  opacity: 0;
  cursor: pointer;
}
</style>
