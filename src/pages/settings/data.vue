<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { isTauri } from '@/storage'
import SettingRow from '@/components/settings/SettingRow.vue'
import { APP_NAME } from '@/config/app'

const desktop = isTauri()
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
    title: `Choose a folder for your ${APP_NAME} data`,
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
      id="data-location"
      label-key="settings.dataLocation"
      desc-key="settings.dataLocationDesc"
      as="div"
    >
      <button v-if="desktop" class="secondary" data-test="change-db" @click="changeDbFolder">
        {{ $t('settings.changeFolder') }}
      </button>
    </SettingRow>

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
