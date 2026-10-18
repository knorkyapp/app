<script setup lang="ts">
import { computed } from 'vue'
import { entityGlyph } from '@/utils/glyph'

// A form's live identity card, tinted by the chosen colour. Without an icon
// the avatar shows the same letter the sidebar draws for the name.
const props = defineProps<{
  name: string
  icon?: string
  color: string
  /** "95 EUR / h", or empty when no rate is set. */
  rate?: string
  /** Shown in place of the name while it is empty. */
  placeholder: string
}>()

const glyph = computed(() => entityGlyph(props.name, props.icon) || '·')
</script>

<template>
  <div class="preview" :style="{ '--c': color }">
    <span class="preview-dot" :style="{ background: color }">{{ glyph }}</span>
    <div class="preview-text">
      <span class="preview-name" :class="{ empty: !name }">
        {{ name || placeholder }}
      </span>
      <span v-if="rate" class="preview-sub">{{ rate }}</span>
    </div>
  </div>
</template>

<style scoped>
.preview {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-6);
  border: 1px solid color-mix(in srgb, var(--c) 32%, var(--border));
  border-radius: var(--radius);
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--c) 20%, var(--surface)),
    color-mix(in srgb, var(--c) 7%, var(--surface))
  );
  transition:
    background 0.25s ease,
    border-color 0.25s ease;
}
.preview-dot {
  width: 56px;
  height: 56px;
  flex: 0 0 auto;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 28px;
  line-height: 1;
  color: #fff;
  box-shadow: 0 6px 18px color-mix(in srgb, var(--c) 40%, transparent);
  transition:
    background 0.25s ease,
    box-shadow 0.25s ease;
}
.preview-text {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.preview-name {
  font-size: 1.4rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.preview-name.empty {
  color: var(--text-muted);
  font-weight: 500;
}
.preview-sub {
  font-size: 0.82rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: color-mix(in srgb, var(--c) 65%, var(--text));
}
@media (prefers-reduced-motion: reduce) {
  .preview,
  .preview-dot {
    transition: none;
  }
}
</style>
