<script setup lang="ts">
import { computed } from 'vue'
import { Lock, Trash2 } from '@lucide/vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// What an open note offers besides its text: whether it is saved, and for an
// encrypted note locking it and changing its password. Every note can be
// deleted.
const props = defineProps<{
  encrypted: boolean
  saving: boolean
  unsaved: boolean
  saveFailed: boolean
}>()
const emit = defineEmits<{ lock: []; changePassword: []; remove: [] }>()

const status = computed(() => {
  if (props.saveFailed || props.unsaved) return 'notes.notSaved'
  return props.saving ? 'notes.saving' : 'common.saved'
})
</script>

<template>
  <div class="bar">
    <span class="state" data-test="note-state">{{ $t(status) }}</span>
    <div class="actions">
      <BaseButton v-if="encrypted" size="sm" data-test="note-lock" @click="emit('lock')">
        <Lock :size="14" aria-hidden="true" />
        {{ $t('notes.lockNow') }}
      </BaseButton>
      <BaseButton
        v-if="encrypted"
        size="sm"
        data-test="note-change-password"
        @click="emit('changePassword')"
      >
        {{ $t('notes.changePassword') }}
      </BaseButton>
      <BaseButton variant="danger" size="sm" data-test="note-delete" @click="emit('remove')">
        <Trash2 :size="14" aria-hidden="true" />
        {{ $t('notes.deleteNote') }}
      </BaseButton>
    </div>
  </div>
  <!-- always there, so a screen reader hears it appear -->
  <p class="hint" role="status" data-test="note-save-hint">
    <template v-if="saveFailed">{{ $t('notes.retryHint') }}</template>
  </p>
</template>

<style scoped>
.bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.state {
  font-size: 0.85rem;
  color: var(--text-muted);
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.hint {
  margin: 0;
  font-size: 0.8rem;
  color: var(--text-muted);
}
.hint:empty {
  display: none;
}
</style>
