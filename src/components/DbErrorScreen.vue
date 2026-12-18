<script setup lang="ts">
import NewerDatabaseActions from '@/components/NewerDatabaseActions.vue'
import type { DbMoveResultView } from '@/composables/useDatabaseStatus'
import type { SchemaAhead } from '@/composables/useNewerDatabase'

// Replaces the shell entirely (never sits beside it): the stand-in database
// the backend mounts on a failed open is never meant to be written to, and an
// app rendered next to this message could still let the user try.
defineProps<{
  message: string
  path: string
  moveResult: DbMoveResultView | null
  /** Set when a newer version wrote the file: then the screen offers ways out. */
  ahead?: SchemaAhead | null
}>()
</script>

<template>
  <div class="db-error" role="alert">
    <h1>{{ $t('dbError.title') }}</h1>
    <p class="db-error__message">{{ message }}</p>
    <NewerDatabaseActions v-if="ahead" :ahead="ahead" />
    <p v-else>{{ $t('dbError.hint') }}</p>
    <p v-if="path" class="db-error__path">
      <span>{{ $t('dbError.path') }}</span>
      <code>{{ path }}</code>
    </p>
    <!-- This screen replaces the shell, so ToastHost never mounts while it is
         showing — the move-result notice has to appear here directly instead,
         or it would never be seen at all. -->
    <p v-if="moveResult" class="db-error__move">
      {{
        $t(moveResult.stuck ? 'settings.dbMoveStuck' : 'settings.dbMoveFailed', {
          path: moveResult.path,
        })
      }}
    </p>
  </div>
</template>

<style scoped>
.db-error {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: var(--space-3);
  height: 100%;
  max-width: 40rem;
  margin: 0 auto;
  padding: var(--space-6);
  text-align: center;
  color: var(--text);
}
.db-error h1 {
  color: var(--danger);
  font-size: 1.2rem;
}
.db-error__message {
  padding: var(--space-3) var(--space-4);
  border: 1px solid color-mix(in srgb, var(--danger) 35%, var(--border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--danger) 7%, transparent);
  font-weight: 600;
}
.db-error__path {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  max-width: 100%;
  color: var(--text-muted);
}
.db-error__path code {
  overflow-wrap: anywhere;
  font-size: 0.85rem;
}
.db-error__move {
  color: var(--text-muted);
  font-size: 0.85rem;
}
</style>
