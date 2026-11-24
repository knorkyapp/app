<script setup lang="ts">
import { computed, onErrorCaptured, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { JSONUIProvider, Renderer } from '@json-render/vue'
import { Pin, PinOff, X } from '@lucide/vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { CATALOG_VERSION } from './catalog'
import { validateSpec } from './catalog/validateSpec'
import { scopeToClient } from './catalog/scopeToClient'
import { registry } from './registry'
import type { Widget } from './widget'
import { createLogger } from '@/utils/log'

const log = createLogger('dashboard')
// `removable`: the dashboard page lets the user remove a widget by hand.
// `pinnable`: a pin button puts it at the top of client pages (`pinned`) or
// takes it off. `clientId`: shown on that client's page, with its numbers.
const props = defineProps<{
  widget: Widget
  removable?: boolean
  pinnable?: boolean
  pinned?: boolean
  clientId?: string
}>()
const emit = defineEmits<{ remove: [id: string]; pin: [id: string, on: boolean] }>()
const { t } = useI18n()

// A stored widget may come from a newer app, an agent's mistake or an old
// backup. Each one is checked here, and one that fails shows why instead of
// taking the dashboard down with it.
const checked = computed(() => validateSpec(props.widget.spec))
const check = computed(() =>
  checked.value.ok && props.clientId
    ? { ok: true as const, spec: scopeToClient(checked.value.spec, props.clientId) }
    : checked.value,
)
const pinLabel = computed(() =>
  t(props.pinned ? 'widget.unpinFromClients' : 'widget.pinToClients', {
    title: props.widget.title,
  }),
)
const newer = computed(() => props.widget.catalogVersion > CATALOG_VERSION)
const crashed = ref(false)
watch(
  () => props.widget.spec,
  () => (crashed.value = false),
)
onErrorCaptured((err) => {
  log.warn('a widget failed to render', props.widget.id, err)
  crashed.value = true
  return false
})

const problem = computed(() => {
  if (newer.value) return t('widget.needsUpdate')
  if (!check.value.ok) return t('widget.invalid')
  if (crashed.value) return t('widget.crashed')
  return null
})
const issues = computed(() => (check.value.ok ? [] : check.value.issues))
</script>

<template>
  <section class="card widget" :aria-label="widget.title" data-test="widget">
    <div class="widget-head">
      <h2 class="widget-title">{{ widget.title }}</h2>
      <BaseButton
        v-if="pinnable"
        variant="ghost"
        size="sm"
        icon
        data-test="widget-pin"
        :aria-pressed="pinned ? 'true' : 'false'"
        :title="pinLabel"
        :aria-label="pinLabel"
        @click="emit('pin', widget.id, !pinned)"
      >
        <PinOff v-if="pinned" :size="14" />
        <Pin v-else :size="14" />
      </BaseButton>
      <BaseButton
        v-if="removable"
        variant="ghost"
        size="sm"
        icon
        data-test="widget-remove"
        :title="$t('aiChat.dashboard.remove', { title: widget.title })"
        :aria-label="$t('aiChat.dashboard.remove', { title: widget.title })"
        @click="emit('remove', widget.id)"
      >
        <X :size="14" />
      </BaseButton>
    </div>
    <div class="widget-body">
      <div v-if="problem" class="widget-problem" data-test="widget-problem">
        <p>{{ problem }}</p>
        <ul v-if="issues.length && !newer" class="widget-issues">
          <li v-for="issue in issues.slice(0, 3)" :key="issue.path">
            <code>{{ issue.path || '/' }}</code> {{ issue.message }}
          </li>
        </ul>
      </div>
      <JSONUIProvider v-else-if="check.ok" :registry="registry">
        <Renderer :spec="check.spec" :registry="registry" />
      </JSONUIProvider>
    </div>
  </section>
</template>

<style scoped>
.widget {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  height: 100%;
  min-width: 0;
  overflow: hidden;
}
.widget-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-width: 0;
}
.widget-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin: 0;
  font-size: 0.95rem;
  font-weight: 600;
}
.widget-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
.widget-problem {
  color: var(--text-muted);
}
.widget-problem p {
  margin: 0 0 var(--space-2);
}
.widget-issues {
  margin: 0;
  padding-left: var(--space-4);
  font-size: 0.8rem;
}
</style>
