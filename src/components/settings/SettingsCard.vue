<script setup lang="ts">
import { computed, type Component } from 'vue'
import { useSettingsSearch } from '@/composables/useSettingsSearch'

// One group of settings, boxed, with an icon and a title. A page of many
// settings in one flat column reads as one long form; the boxes say which
// settings belong together before a word is read.
const props = defineProps<{
  icon: Component
  titleKey: string
  descKey?: string
  /** A SettingEntry id (src/settings/entries.ts): a search hit tints the card. */
  id?: string
}>()

const { results, active } = useSettingsSearch()
const hit = computed(() => !!props.id && active.value && results.value.entries.has(props.id))
</script>

<template>
  <section class="settings-card" :class="{ hit }" :data-setting="id" data-test="settings-card">
    <header class="head">
      <span class="mark"><component :is="icon" :size="16" /></span>
      <div class="titles">
        <h3 class="title">{{ $t(titleKey) }}</h3>
        <p v-if="descKey" class="muted desc">{{ $t(descKey) }}</p>
      </div>
      <span v-if="$slots.action" class="action"><slot name="action" /></span>
    </header>

    <div v-if="$slots.default" class="body stack">
      <slot />
    </div>

    <footer v-if="$slots.footer" class="foot">
      <slot name="footer" />
    </footer>
  </section>
</template>

<style scoped>
.settings-card {
  max-width: 660px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
  overflow: hidden;
}
.head {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
}
.mark {
  flex: none;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-sm);
  background: var(--primary-soft);
  color: var(--primary);
}
.titles {
  flex: 1 1 auto;
  min-width: 0;
}
.title {
  margin: 0;
  font-size: 0.95rem;
  line-height: 32px;
}
.desc {
  margin: 0;
  font-size: 0.82rem;
}
.action {
  flex: none;
  display: flex;
  align-items: center;
  min-height: 32px;
}
/* Indented to the title's column: a SettingRow pads itself by --space-3, so
   its label lands under the title and its control under the header's action. */
.body {
  gap: var(--space-1);
  padding: 0 var(--space-1) var(--space-3) calc(var(--space-4) + 32px);
}
.body :deep(.setting-row) {
  max-width: none;
}
.body:empty {
  display: none;
}
.foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--border);
  background: var(--surface-hover);
}
/* Phone: an action too wide to sit beside the title (a button) moves under it,
   to the right; a toggle still fits beside it. Beside each other, the title
   squeezed to a word per line. The body drops its indent. The width is
   PHONE_MAX_WIDTH (src/composables/useIsPhone.ts). */
@media (max-width: 640px) {
  .head {
    flex-wrap: wrap;
  }
  .titles {
    flex: 1 1 160px;
  }
  .action {
    margin-left: auto;
  }
  .body {
    padding-left: var(--space-1);
  }
}
/* search hit: the same tint SettingRow uses */
.settings-card.hit {
  border-color: color-mix(in srgb, var(--primary) 35%, transparent);
  box-shadow: 0 0 0 3px var(--primary-soft);
}
</style>
