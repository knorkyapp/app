<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { ChevronLeft } from '@lucide/vue'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import SettingsSearch from '@/components/settings/SettingsSearch.vue'
import SettingsTree from '@/components/settings/SettingsTree.vue'
import { trailForPath } from '@/settings/tree'
import { resetSettingsSearch, useSettingsSearch } from '@/composables/useSettingsSearch'
import { useIsPhone } from '@/composables/useIsPhone'

const route = useRoute()
const { t } = useI18n()
const { results } = useSettingsSearch()

const crumbs = computed(() => [
  { label: t('settings.title'), to: '/settings' },
  // each section a link to itself, so the "…" of a collapsed trail leads somewhere
  ...trailForPath(route.path).map((node) => ({ label: t(node.labelKey), to: node.path })),
])

useBreadcrumbs(crumbs)

// A phone has room for one pane: /settings is the list of sections (the
// search and the tree), a section's address is that section alone, with a way
// back to the list. Side by side, or the tree stacked on top, the setting began
// below the fold.
const isPhone = useIsPhone()
const atList = computed(() => route.path.replace(/\/$/, '') === '/settings')
const showNav = computed(() => !isPhone.value || atList.value)
const showDetail = computed(() => !isPhone.value || !atList.value)

const detail = ref<HTMLElement | null>(null)

// bring the first matching row into view when the query or the section changes;
// done here rather than in SettingRow so only the first hit wins
watch(
  [() => route.path, results],
  async () => {
    await nextTick()
    detail.value?.querySelector<HTMLElement>('.setting-row.hit')?.scrollIntoView({
      block: 'nearest',
    })
  },
  { flush: 'post' },
)

// the query is module-scoped, so it would survive leaving the page
onUnmounted(resetSettingsSearch)
</script>

<template>
  <section class="settings-page stack">
    <RouterLink v-if="!showNav" to="/settings" class="back" data-test="settings-back">
      <ChevronLeft :size="18" />
      {{ $t('settings.allSettings') }}
    </RouterLink>
    <h1 v-else>{{ $t('settings.title') }}</h1>

    <div class="panes">
      <aside v-if="showNav" class="nav-pane card stack">
        <SettingsSearch />
        <SettingsTree />
      </aside>
      <div v-show="showDetail" ref="detail" class="detail-pane card" data-test="settings-detail">
        <RouterView />
      </div>
    </div>
  </section>
</template>

<style scoped>
.settings-page {
  max-width: 1040px;
  margin: 0 auto;
}
.panes {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: var(--space-6);
  /* stretch, so a one-row section still reads as a panel beside the tall tree */
  align-items: stretch;
}
.nav-pane {
  gap: var(--space-3);
  align-self: start; /* content height, not row height — sticky needs the slack */
  position: sticky;
  top: var(--space-2);
}
.detail-pane {
  min-width: 0;
}
.back {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: var(--space-1);
  min-height: 44px;
  padding-right: var(--space-2);
  color: var(--text-muted);
  font-weight: 600;
  text-decoration: none;
}
.back:hover {
  color: var(--text);
}
@media (max-width: 720px) {
  .panes {
    grid-template-columns: minmax(0, 1fr);
  }
  .nav-pane {
    position: static;
  }
}
</style>
