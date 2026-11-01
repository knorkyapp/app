<script setup lang="ts">
import type { ApiKey } from '@/integrations/apiKeys'
import { useSettingsStore } from '@/stores/settings'
import { formatDate } from '@/utils/datetime'

// One API key's dates: made, last used, expires. The words may wrap on a
// narrow screen; a date never breaks in the middle.
defineProps<{ apiKey: ApiKey }>()

const settings = useSettingsStore()
const day = (at: string) => formatDate(at, settings.dateFormat, settings.locale)
</script>

<template>
  <span class="muted meta">
    <i18n-t keypath="settings.apiKeys.created" tag="span">
      <template #date>
        <span class="date">{{ day(apiKey.createdAt) }}</span>
      </template>
    </i18n-t>
    ·
    <i18n-t v-if="apiKey.lastUsedAt" keypath="settings.apiKeys.lastUsed" tag="span">
      <template #date>
        <span class="date">{{ day(apiKey.lastUsedAt) }}</span>
      </template>
    </i18n-t>
    <span v-else>{{ $t('settings.apiKeys.neverUsed') }}</span>
    ·
    <span v-if="apiKey.expired" class="expired">{{ $t('settings.apiKeys.expired') }}</span>
    <span v-else-if="apiKey.expiresAt === null">{{ $t('settings.apiKeys.neverExpires') }}</span>
    <i18n-t v-else keypath="settings.apiKeys.expires" tag="span">
      <template #date>
        <span class="date">{{ day(apiKey.expiresAt) }}</span>
      </template>
    </i18n-t>
  </span>
</template>

<style scoped>
.meta {
  flex-basis: 100%;
  font-size: 0.8rem;
}
.date {
  white-space: nowrap;
}
.expired {
  color: var(--danger);
}
</style>
