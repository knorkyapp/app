<script setup lang="ts">
import { onBeforeUnmount, useId } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Plus } from '@lucide/vue'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { useNotesPage } from '@/composables/useNotesPage'
import { useNotesStore } from '@/stores/notes'
import { useUiStore } from '@/stores/ui'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import BaseButton from '@/components/ui/BaseButton.vue'
import NoteGrid from '@/components/notes/NoteGrid.vue'
import NewNoteModal from '@/components/notes/NewNoteModal.vue'

// Notes: the cards of the workspace the sidebar has selected, with a search
// and a filter by client or project. "New note" (and the command of the same
// name, which goes here first) opens the dialog; a made note opens at once.
const { t } = useI18n()
const router = useRouter()
const ui = useUiStore()
const notes = useNotesStore()
const page = useNotesPage()
// the new-note dialog chooses among them as the new-task one does
const clients = useClientsStore()
const projects = useProjectsStore()
const workspaces = useWorkspacesStore()
const hintId = useId()
useBreadcrumbs(() => [{ label: t('notes.title') }])

function onCreated(id: string) {
  ui.closeNewNote()
  void router.push(`/notes/${id}`)
}
// leaving the page with the dialog open must not open it again on return
onBeforeUnmount(() => ui.closeNewNote())
</script>

<template>
  <section class="page stack notes-page">
    <header class="head">
      <h1>{{ $t('notes.title') }}</h1>
      <BaseButton variant="primary" data-test="notes-new" @click="ui.openNewNote()">
        <Plus :size="14" aria-hidden="true" />
        {{ $t('notes.new') }}
      </BaseButton>
    </header>

    <div class="tools">
      <label class="field grow">
        <span class="sr-only">{{ $t('notes.search') }}</span>
        <input
          v-model="page.query.value"
          type="search"
          name="notes-search"
          autocomplete="off"
          :placeholder="$t('notes.searchPlaceholder')"
          :aria-describedby="page.hasEncrypted.value ? hintId : undefined"
          data-test="notes-search"
        />
      </label>
      <label class="field">
        <span class="sr-only">{{ $t('notes.filterClient') }}</span>
        <select
          v-model="page.clientId.value"
          name="notes-filter-client"
          autocomplete="off"
          data-test="notes-filter-client"
        >
          <option value="">{{ $t('notes.allClients') }}</option>
          <option v-for="c in page.clientOptions.value" :key="c.id" :value="c.id">
            {{ c.name }}
          </option>
        </select>
      </label>
      <label class="field">
        <span class="sr-only">{{ $t('notes.filterProject') }}</span>
        <select
          v-model="page.projectId.value"
          name="notes-filter-project"
          autocomplete="off"
          data-test="notes-filter-project"
        >
          <option value="">{{ $t('notes.allProjects') }}</option>
          <option v-for="p in page.projectOptions.value" :key="p.id" :value="p.id">
            {{ p.name }}
          </option>
        </select>
      </label>
    </div>
    <p v-if="page.hasEncrypted.value" :id="hintId" class="hint" data-test="notes-search-hint">
      {{ $t('notes.searchHint') }}
    </p>

    <p v-if="notes.failed" class="status" role="alert" data-test="notes-failed">
      {{ $t('notes.loadFailed') }}
      <BaseButton size="sm" @click="notes.load()">{{ $t('notes.retry') }}</BaseButton>
    </p>
    <NoteGrid
      v-if="page.visible.value.length"
      :notes="page.visible.value"
      :context-of="page.contextOf"
    />
    <p
      v-else-if="notes.loaded && page.scoped.value.length"
      class="status"
      data-test="notes-no-matches"
    >
      {{ $t('notes.noMatches') }}
    </p>
    <div v-else-if="notes.loaded && !notes.failed" class="status" data-test="notes-empty">
      <p>{{ $t('notes.empty') }}</p>
      <BaseButton variant="primary" data-test="notes-empty-new" @click="ui.openNewNote()">
        {{ $t('notes.new') }}
      </BaseButton>
    </div>

    <NewNoteModal
      v-if="ui.newNoteOpen"
      :clients="clients.items"
      :projects="projects.items"
      :workspaces="workspaces.items"
      :preset-workspace-id="page.defaultWorkspaceId.value || undefined"
      :preset-client-id="page.clientId.value || undefined"
      :preset-project-id="page.projectId.value || undefined"
      @created="onCreated"
      @close="ui.closeNewNote()"
    />
  </section>
</template>

<style scoped>
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.head h1 {
  margin: 0;
}
.tools {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.field {
  display: flex;
  min-width: 0;
}
.grow {
  flex: 1 1 200px;
}
.field input,
.field select {
  width: 100%;
}
.hint {
  margin: 0;
  font-size: 0.8rem;
  color: var(--text-muted);
}
.status {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  margin: 0;
  color: var(--text-muted);
}
.status p {
  margin: 0;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
}
</style>
