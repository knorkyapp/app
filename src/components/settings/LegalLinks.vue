<script setup lang="ts">
import { computed } from 'vue'
import { legalPages } from '@/config/hosted'
import { useSettingsStore } from '@/stores/settings'
import { isMiddleClick, openExternalFromEvent } from '@/utils/openExternal'

// The hosted service's legal pages, for the account they apply to. On the
// desktop a link has to be handed to the system browser, or nothing happens.
const settings = useSettingsStore()

const links = computed(() => {
  const pages = legalPages(settings.locale)
  if (!pages) return []
  return [
    { id: 'privacy', labelKey: 'privacy.policy', url: pages.privacy },
    { id: 'terms', labelKey: 'privacy.terms', url: pages.terms },
    { id: 'imprint', labelKey: 'privacy.imprint', url: pages.imprint },
  ]
})

function onAuxClick(event: MouseEvent, url: string) {
  if (isMiddleClick(event)) openExternalFromEvent(event, url)
}
</script>

<template>
  <nav v-if="links.length" class="legal" :aria-label="$t('privacy.legal')" data-test="legal-links">
    <a
      v-for="link in links"
      :key="link.id"
      :href="link.url"
      target="_blank"
      rel="noopener noreferrer"
      :data-test="`legal-${link.id}`"
      @click="openExternalFromEvent($event, link.url)"
      @auxclick="onAuxClick($event, link.url)"
      >{{ $t(link.labelKey) }}</a
    >
  </nav>
</template>

<style scoped>
.legal {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  margin-top: var(--space-2);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
  font-size: 0.85rem;
}
.legal a {
  color: var(--text-muted);
}
.legal a:hover {
  color: var(--text);
}
</style>
