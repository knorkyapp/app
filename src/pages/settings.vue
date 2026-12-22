<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { DialogTitle } from 'reka-ui'
import { ChevronLeft, X } from '@lucide/vue'
import AppDialog from '@/components/ui/AppDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import SettingsQuit from '@/components/settings/SettingsQuit.vue'
import SettingsSearch from '@/components/settings/SettingsSearch.vue'
import SettingsTree from '@/components/settings/SettingsTree.vue'
import { resetSettingsSearch, useSettingsSearch } from '@/composables/useSettingsSearch'
import { useIsPhone } from '@/composables/useIsPhone'
import { closeSettings } from '@/router/settingsModal'
import { isTauri } from '@/storage'

// The settings are a modal over the page the user came from (App.vue keeps
// that page behind it). Each section keeps its own address, /settings/<id>.
const route = useRoute()
const router = useRouter()
const { results, query } = useSettingsSearch()
const desktop = isTauri()

// A phone has room for one pane: /settings is the list of sections (the
// search and the tree), a section's address is that section alone, with a way
// back to the list.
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

// a new section starts at its top, not where the last one was scrolled to
watch(
  () => route.path,
  () => detail.value?.scrollTo?.({ top: 0 }),
)

const close = () => void closeSettings(router)

// Escape clears a search first, and closes the settings only once there is none.
function onEscapeKey(event: KeyboardEvent) {
  if (!query.value) return
  event.preventDefault()
  query.value = ''
}

// the query is module-scoped, so it would survive closing the modal
onUnmounted(resetSettingsSearch)
</script>

<template>
  <AppDialog
    bare
    own-address
    overlay-test="settings-overlay"
    @close="close"
    @escape-key-down="onEscapeKey"
  >
    <div class="settings-modal" data-test="settings-modal">
      <header class="head">
        <RouterLink v-if="!showNav" to="/settings" class="back" data-test="settings-back">
          <ChevronLeft :size="18" />
          {{ $t('settings.allSettings') }}
        </RouterLink>
        <DialogTitle v-else as="h1" class="title">{{ $t('settings.title') }}</DialogTitle>
        <BaseButton
          variant="ghost"
          icon
          class="close"
          data-test="settings-close"
          :aria-label="$t('settings.close')"
          @click="close"
        >
          <X :size="18" />
        </BaseButton>
      </header>

      <div class="panes" :class="{ single: isPhone }">
        <aside v-if="showNav" class="nav-pane">
          <div class="nav-scroll stack">
            <SettingsSearch />
            <SettingsTree />
          </div>
          <SettingsQuit v-if="desktop" />
        </aside>
        <div v-show="showDetail" ref="detail" class="detail-pane" data-test="settings-detail">
          <RouterView />
        </div>
      </div>
    </div>
  </AppDialog>
</template>

<style scoped>
.settings-modal {
  display: flex;
  flex-direction: column;
  width: min(1000px, calc(100vw - var(--space-8)));
  height: min(760px, calc(100vh - var(--space-8)));
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: 0 18px 48px rgba(20, 30, 50, 0.25);
  overflow: hidden;
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border);
}
.title {
  margin: 0;
  font-size: 1.1rem;
}
.close {
  margin-left: auto;
}
.panes {
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
}
.nav-pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-right: 1px solid var(--border);
  background: var(--bg);
}
/* the sections scroll; Quit under them always shows */
.nav-scroll {
  flex: 1 1 auto;
  min-height: 0;
  gap: var(--space-3);
  padding: var(--space-4) var(--space-3);
  overflow-y: auto;
}
.detail-pane {
  min-width: 0;
  padding: var(--space-4) var(--space-6);
  overflow-y: auto;
}
.back {
  display: inline-flex;
  align-items: center;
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
/* a narrow window: the tree goes on top of a slimmer layout */
@media (max-width: 720px) {
  .panes {
    grid-template-columns: 200px minmax(0, 1fr);
  }
  .detail-pane {
    padding: var(--space-4);
  }
}
/* Phone (PHONE_MAX_WIDTH): the whole screen, one pane at a time. */
@media (max-width: 640px) {
  .settings-modal {
    width: 100vw;
    height: 100dvh;
    border: none;
    border-radius: 0;
  }
  .panes,
  .panes.single {
    grid-template-columns: minmax(0, 1fr);
  }
  .nav-pane {
    border-right: none;
  }
}
</style>
