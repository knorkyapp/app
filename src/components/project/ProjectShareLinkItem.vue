<script setup lang="ts">
import { computed } from 'vue'
import CopyButton from '@/components/CopyButton.vue'
import type { ProjectShareLink } from '@/integrations/projectShareLinks'
import { useSettingsStore } from '@/stores/settings'
import { formatDate } from '@/utils/datetime'

// One guest link of a project: who it is for, its address, and when the
// guest last opened it.
const props = defineProps<{ link: ProjectShareLink; busy: boolean }>()
const emit = defineEmits<{ revoke: [] }>()
const settings = useSettingsStore()

const lastViewed = computed(() =>
  props.link.lastViewedAt
    ? formatDate(props.link.lastViewedAt, settings.dateFormat, settings.locale)
    : null,
)
</script>

<template>
  <li class="link" data-test="guest-link">
    <strong data-test="guest-link-name">{{ link.guestName }}</strong>
    <div v-if="link.url" class="address">
      <code data-test="guest-link-url">{{ link.url }}</code>
      <CopyButton :text="link.url" :label="$t('project.share.copy', { name: link.guestName })" />
      <a :href="link.url" target="_blank" rel="noopener" data-test="guest-link-preview">
        {{ $t('project.share.preview') }}
      </a>
    </div>
    <p v-else class="small" data-test="guest-link-unreadable">
      {{ $t('client.share.unreadable') }}
    </p>
    <span class="muted small">
      <template v-if="lastViewed">
        {{ $t('client.share.lastViewed', { date: lastViewed }) }}
      </template>
      <template v-else>{{ $t('client.share.neverViewed') }}</template>
    </span>
    <button
      type="button"
      class="secondary"
      :disabled="busy"
      data-test="guest-link-revoke"
      @click="emit('revoke')"
    >
      {{ $t('project.share.revokeFor', { name: link.guestName }) }}
    </button>
  </li>
</template>

<style scoped>
.link {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-3) 0;
  border-bottom: 1px solid var(--border);
  overflow-wrap: anywhere;
}
.link p {
  margin: 0;
}
.small {
  font-size: 0.8rem;
}
.address {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  max-width: 100%;
}
code {
  min-width: 0;
  overflow-wrap: anywhere;
  padding: 0 var(--space-1);
  border-radius: var(--radius-sm);
  background: var(--surface-hover);
}
</style>
