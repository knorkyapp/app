<script setup lang="ts">
import { computed, onErrorCaptured, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { JSONUIProvider, Renderer } from '@json-render/vue'
import { X } from '@lucide/vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { CATALOG_VERSION } from './catalog'
import { validateSpec } from './catalog/validateSpec'
import { registry } from './registry'
import type { Widget } from './widget'
import { createLogger } from '@/utils/log'

const log = createLogger('dashboard')
// `removable`: the dashboard page lets the user remove a widget by hand
const props = defineProps<{ widget: Widget; removable?: boolean }>()
const emit = defineEmits<{ remove: [id: string] }>()
const { t } = useI18n()

// A stored widget may come from a newer app, an agent's mistake or an old
// backup. Each one is checked here, and one that fails shows why instead of
// taking the dashboard down with it.
const check = computed(() => validateSpec(props.widget.spec))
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
