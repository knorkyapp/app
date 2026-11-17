<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronRight } from '@lucide/vue'
import { isTauri } from '@/storage'
import SettingRow from '@/components/settings/SettingRow.vue'
import { APP_NAME } from '@/config/app'
import { SETTINGS_TREE } from '@/settings/tree'
import BaseButton from '@/components/ui/BaseButton.vue'

const desktop = isTauri()
const { t } = useI18n()
// On the web this section's own setting (where the database lives) does not
// exist: the page lists the sections under it instead of standing empty.
const subsections = (SETTINGS_TREE.find((n) => n.id === 'data')?.children ?? []).filter(
  (n) => desktop || !n.desktopOnly,
)
const dbPath = ref('')
const dbError = ref<string | null>(null)
// `set_db_path` does not move the file in-session; it schedules the move, and
// the page must say so, since nothing visibly changes until the next launch
// (see `commands::set_db_path`'s doc in `src-tauri` for why). Kept as the path
// itself, not a boolean: the page can unmount and remount with the move still
// scheduled, and `pending_db_move` lets it show the same notice again.
const pendingMovePath = ref<string | null>(null)

interface SetDbPathResult {
  path: string
  pendingRestart: boolean
}

async function loadDbPath() {
  if (!desktop) return
  const { invoke } = await import('@tauri-apps/api/core')
  dbPath.value = await invoke<string>('get_db_path')
  pendingMovePath.value = await invoke<string | null>('pending_db_move').catch(() => null)
}

async function changeDbFolder() {
  dbError.value = null
  const { open } = await import('@tauri-apps/plugin-dialog')
  const folder = await open({
    directory: true,
    multiple: false,
    title: t('settings.chooseDbFolder', { app: APP_NAME }),
  })
  if (typeof folder !== 'string') return
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    const result = await invoke<SetDbPathResult>('set_db_path', { folder })
    dbPath.value = result.path
    // Choosing the current folder again clears a previously scheduled move
    // (the backend's `DbPathDecision::Same` does the same on its side). This
    // is the only way to undo one.
    pendingMovePath.value = result.pendingRestart ? result.path : null
  } catch (e) {
    dbError.value = String(e)
  }
}

onMounted(loadDbPath)
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.data') }}</h2>

    <SettingRow
      v-if="desktop"
      id="data-location"
      label-key="settings.dataLocation"
      desc-key="settings.dataLocationDesc"
      as="div"
    >
      <BaseButton v-if="desktop" data-test="change-db" @click="changeDbFolder">
        {{ $t('settings.changeFolder') }}
      </BaseButton>
    </SettingRow>

    <template v-if="!desktop">
      <p class="muted">{{ $t('settings.dataSections') }}</p>
      <ul class="sub-links" data-test="data-subsections">
        <li v-for="n in subsections" :key="n.id">
          <RouterLink :to="n.path">
            {{ $t(n.labelKey) }}
            <ChevronRight :size="16" />
          </RouterLink>
        </li>
      </ul>
    </template>

    <template v-if="desktop">
      <code class="path">{{ dbPath }}</code>
      <p v-if="pendingMovePath" class="pending-restart" data-test="pending-restart">
        {{ $t('settings.dbMovePending', { path: pendingMovePath }) }}
      </p>
      <p v-if="dbError" class="error">{{ dbError }}</p>
    </template>
  </section>
</template>

<style scoped>
.sub-links {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}
.sub-links a {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 44px;
  padding: 0 var(--space-3);
  border-radius: var(--radius-sm);
  color: var(--text);
  text-decoration: none;
}
.sub-links a:hover {
  background: var(--surface-hover);
}
.path {
  display: block;
  padding: var(--space-2) var(--space-3);
  background: var(--surface-hover);
  border-radius: var(--radius-sm);
  font-size: 0.85rem;
  word-break: break-all;
}
.pending-restart {
  color: var(--text-muted);
  font-size: 0.85rem;
}
</style>
