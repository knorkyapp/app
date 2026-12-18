<script setup lang="ts">
import { ref } from 'vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useNewerDatabase, type SchemaAhead } from '@/composables/useNewerDatabase'

// The ways out when a newer version wrote the database, under the message on
// `DbErrorScreen`: update, look at the file, or start empty beside it.
defineProps<{ ahead: SchemaAhead }>()

const {
  update,
  version,
  setAsidePath,
  failed,
  checkForUpdate,
  installUpdate,
  revealFile,
  setAside,
  restart,
  openReleases,
} = useNewerDatabase()
const confirming = ref(false)

async function confirmSetAside(): Promise<void> {
  confirming.value = false
  await setAside()
}
</script>

<template>
  <div class="newer-db" data-test="newer-db">
    <p>{{ $t('dbError.newer.explain', { file: ahead.fileVersion, build: ahead.buildVersion }) }}</p>

    <template v-if="!setAsidePath">
      <div class="newer-db__actions">
        <BaseButton
          v-if="update === 'ready' || update === 'installing'"
          variant="primary"
          :disabled="update === 'installing'"
          data-test="newer-db-install"
          @click="installUpdate"
        >
          {{ $t('dbError.newer.install', { version }) }}
        </BaseButton>
        <BaseButton
          v-else
          variant="primary"
          :disabled="update === 'checking' || update === 'downloading'"
          data-test="newer-db-update"
          @click="checkForUpdate"
        >
          {{
            update === 'checking'
              ? $t('dbError.newer.checking')
              : update === 'downloading'
                ? $t('dbError.newer.downloading', { version })
                : $t('dbError.newer.update')
          }}
        </BaseButton>
        <BaseButton data-test="newer-db-reveal" @click="revealFile">
          {{ $t('dbError.newer.reveal') }}
        </BaseButton>
        <BaseButton variant="outline" data-test="newer-db-set-aside" @click="confirming = true">
          {{ $t('dbError.newer.setAside') }}
        </BaseButton>
      </div>
      <p
        v-if="update === 'none' || update === 'off' || update === 'failed'"
        class="newer-db__note"
        role="status"
      >
        {{ $t(`dbError.newer.${update}`) }}
        <BaseButton variant="ghost" size="sm" data-test="newer-db-releases" @click="openReleases">
          {{ $t('dbError.newer.releases') }}
        </BaseButton>
      </p>
      <p v-if="failed" class="newer-db__note" role="alert">
        {{ $t('dbError.newer.setAsideFailed') }}
      </p>
    </template>

    <template v-else>
      <p role="status">{{ $t('dbError.newer.setAsideDone') }}</p>
      <code class="newer-db__path">{{ setAsidePath }}</code>
      <BaseButton variant="primary" data-test="newer-db-restart" @click="restart">
        {{ $t('dbError.newer.restart') }}
      </BaseButton>
    </template>

    <ConfirmDialog
      v-if="confirming"
      :title="$t('dbError.newer.setAsideTitle')"
      :message="$t('dbError.newer.setAsideConfirm')"
      :confirm-label="$t('dbError.newer.setAside')"
      @confirm="confirmSetAside"
      @cancel="confirming = false"
    />
  </div>
</template>

<style scoped>
.newer-db {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
  max-width: 100%;
}
.newer-db__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-2);
}
.newer-db__note {
  color: var(--text-muted);
  font-size: 0.9rem;
}
.newer-db__path {
  overflow-wrap: anywhere;
  font-size: 0.85rem;
}
</style>
