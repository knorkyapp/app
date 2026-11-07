<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import CopyButton from '@/components/CopyButton.vue'
import type { ShareChoices, ShareLink } from '@/integrations/shareLinks'
import { useSettingsStore } from '@/stores/settings'
import { formatDate } from '@/utils/datetime'
import ShareLinkForm from './ShareLinkForm.vue'

// One of a client's share links: its name, what its page shows, its address,
// and when it was last opened. Editing turns the row into the form; the
// address stays the same, so a link already sent keeps working.
const props = defineProps<{ link: ShareLink; busy: boolean; editing: boolean }>()
const emit = defineEmits<{
  edit: []
  cancel: []
  update: [choices: ShareChoices]
  revoke: []
}>()
const { t } = useI18n()
const settings = useSettingsStore()

const shows = computed(() =>
  props.link.sections
    .map((s) => {
      const name = t(`client.share.sectionShort.${s}`)
      return s === 'month' && props.link.showAmounts
        ? `${name} (${t('client.share.withAmounts')})`
        : name
    })
    .join(' · '),
)

const lastViewed = computed(() =>
  props.link.lastViewedAt
    ? formatDate(props.link.lastViewedAt, settings.dateFormat, settings.locale)
    : null,
)
</script>

<template>
  <li class="link" data-test="share-link">
    <ShareLinkForm
      v-if="editing"
      :initial="link"
      :busy="busy"
      :submit-label="$t('common.save')"
      @save="emit('update', $event)"
      @cancel="emit('cancel')"
    />
    <template v-else>
      <div class="head">
        <strong data-test="share-link-label">{{ link.label }}</strong>
        <span class="muted small" data-test="share-link-shows">{{ shows }}</span>
      </div>
      <div v-if="link.url" class="address">
        <code data-test="share-link-url">{{ link.url }}</code>
        <CopyButton :text="link.url" :label="$t('client.share.copy')" />
        <a :href="link.url" target="_blank" rel="noopener" data-test="share-link-preview">
          {{ $t('client.share.preview') }}
        </a>
      </div>
      <p v-else class="small" data-test="share-link-unreadable">
        {{ $t('client.share.unreadable') }}
      </p>
      <span class="muted small">
        <template v-if="lastViewed">
          {{ $t('client.share.lastViewed', { date: lastViewed }) }}
        </template>
        <template v-else>{{ $t('client.share.neverViewed') }}</template>
      </span>
      <div class="actions">
        <button
          type="button"
          class="secondary"
          :disabled="busy"
          data-test="share-link-edit"
          @click="emit('edit')"
        >
          {{ $t('common.edit') }}
        </button>
        <button
          type="button"
          class="secondary"
          :disabled="busy"
          data-test="share-link-revoke"
          @click="emit('revoke')"
        >
          {{ $t('client.share.revoke') }}
        </button>
      </div>
    </template>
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
}
.link p {
  margin: 0;
}
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
  overflow-wrap: anywhere;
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
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
