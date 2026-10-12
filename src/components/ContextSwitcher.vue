<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { Check, ChevronDown, Plus } from '@lucide/vue'
import { useContextSwitcher } from '@/composables/useContextSwitcher'
import { useDataLoading } from '@/composables/useDataLoading'
import { useNewLooseProject } from '@/composables/useNewLooseProject'
import LoadingHint from '@/components/LoadingHint.vue'
import ProjectModal from '@/components/ProjectModal.vue'
import type { Project } from '@/domain/types'

// The phone title bar, next to the menu button: the client and project being
// worked on, written `owner / name` like a repository on GitHub's phone site,
// and a list to switch to another client or project of the workspace, or to
// add one. A project needs no client: either is enough to track time.
const switcher = useContextSwitcher()
const open = ref(false)
const loading = useDataLoading()
const { t } = useI18n()
const router = useRouter()
const newLoose = useNewLooseProject()
const creatingProject = ref(false)

function close() {
  open.value = false
}
function pickClient(id: string) {
  close()
  switcher.pickClient(id)
}
function pickProject(project: Project) {
  close()
  switcher.pickProject(project)
}
function newProject() {
  close()
  creatingProject.value = true
}
async function onNewProject(payload: { name: string; color: string }) {
  creatingProject.value = false
  await newLoose.create(payload)
}
function newClient() {
  close()
  void router.push('/clients/new')
}
function onLabel() {
  if (!switcher.currentTarget.value) {
    open.value = !open.value
    return
  }
  close()
  switcher.openCurrent()
}
// The restore (useScopeRestore) always picks one, so nothing is picked only
// while the lists load, or when there is nothing to pick: the list then only
// offers to create one.
const placeholder = computed(() => {
  if (loading.clients.value) return t('common.loading')
  const empty = switcher.clients.value.length === 0 && switcher.looseProjects.value.length === 0
  return empty ? t('common.create') : t('nav.pickContext')
})
const labelTitle = computed(() => {
  const target = switcher.currentTarget.value
  if (target === 'client') return t('nav.openClient')
  if (target === 'project') return t('nav.openProjectTasks')
  return t('nav.switchContext')
})
</script>

<template>
  <div class="context" @keydown.escape="close">
    <!-- two buttons, like GitHub: the name opens what is picked, the arrow the
         list; with nothing picked the name has nowhere to go, so it opens the list -->
    <div class="current">
      <button
        type="button"
        class="label"
        data-test="context-label"
        :title="labelTitle"
        @click="onLabel"
      >
        <template v-if="switcher.label.value">
          <span v-if="switcher.label.value.owner" class="owner">{{
            switcher.label.value.owner
          }}</span>
          <span v-if="switcher.label.value.owner" class="slash" aria-hidden="true">/</span>
          <span class="name">{{ switcher.label.value.name }}</span>
        </template>
        <span v-else class="placeholder">{{ placeholder }}</span>
      </button>
      <button
        type="button"
        class="toggle"
        data-test="context-toggle"
        aria-haspopup="menu"
        :aria-expanded="open"
        :aria-label="$t('nav.switchContext')"
        :title="$t('nav.switchContext')"
        @click="open = !open"
      >
        <ChevronDown :size="16" aria-hidden="true" />
      </button>
    </div>

    <div v-if="open" class="backdrop" @click="close" />
    <ul v-if="open" class="list" role="menu" data-test="context-list">
      <!-- what the sidebar lists: clients, then the projects without one -->
      <li v-if="switcher.clients.value.length > 0" class="heading">{{ $t('nav.clients') }}</li>
      <li v-for="client in switcher.clients.value" :key="client.id">
        <button
          type="button"
          class="row"
          role="menuitem"
          data-test="context-client"
          :aria-current="switcher.isCurrentClient(client.id)"
          @click="pickClient(client.id)"
        >
          <span class="dot" :style="{ background: client.color }" />
          <span class="text">{{ client.name }}</span>
          <Check v-if="switcher.isCurrentClient(client.id)" :size="16" class="check" />
        </button>
      </li>
      <li v-if="switcher.looseProjects.value.length > 0">
        <p class="heading">{{ $t('nav.noClient') }}</p>
        <button
          v-for="project in switcher.looseProjects.value"
          :key="project.id"
          type="button"
          class="row"
          role="menuitem"
          data-test="context-project"
          :aria-current="switcher.isCurrentProject(project)"
          @click="pickProject(project)"
        >
          <span class="dot" :style="{ background: project.color }" />
          <span class="text">{{ project.name }}</span>
          <Check v-if="switcher.isCurrentProject(project)" :size="16" class="check" />
        </button>
      </li>
      <li
        v-if="
          switcher.clients.value.length === 0 &&
          switcher.looseProjects.value.length === 0 &&
          (loading.workspaces.value || loading.clients.value)
        "
        class="loading-row"
      >
        <LoadingHint />
      </li>
      <li class="adds">
        <button
          type="button"
          class="row add"
          role="menuitem"
          data-test="context-new-project"
          @click="newProject"
        >
          <Plus :size="16" aria-hidden="true" />
          <span class="text">{{ $t('nav.newProject') }}</span>
        </button>
        <button
          type="button"
          class="row add"
          role="menuitem"
          data-test="context-new-client"
          @click="newClient"
        >
          <Plus :size="16" aria-hidden="true" />
          <span class="text">{{ $t('nav.newClient') }}</span>
        </button>
      </li>
    </ul>
    <ProjectModal
      v-if="creatingProject"
      :title="$t('nav.newProject')"
      :submit-label="$t('common.create')"
      @submit="onNewProject"
      @close="creatingProject = false"
    />
  </div>
</template>

<style scoped>
.context {
  min-width: 0;
}
.current {
  display: flex;
  align-items: center;
  gap: 2px;
  max-width: 100%;
  min-width: 0;
}
/* owner / name: the owner muted, the name bold — the one that can shrink is
   the owner, so the name stays readable */
.label,
.toggle {
  display: flex;
  align-items: center;
  height: 34px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 0.875rem;
  cursor: pointer;
}
.label {
  gap: 4px;
  min-width: 0;
  padding: 0 var(--space-2);
}
/* a whole thumb wide, so the arrow is easy to hit beside the name */
.toggle {
  flex: none;
  justify-content: center;
  width: 34px;
  color: var(--text-muted);
}
.label:hover,
.toggle:hover,
.toggle[aria-expanded='true'] {
  background: var(--surface-hover);
}
.owner {
  flex: 0 4 auto; /* gives way first: the name is what tells rows apart */
  min-width: 2ch;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.slash {
  flex: none;
  color: var(--text-muted);
}
.name,
.placeholder {
  flex: 0 1 auto;
  min-width: 0;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.placeholder {
  color: var(--text-muted);
  font-weight: 500;
}
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
}
/* hangs under the title bar, phone-wide less a margin, and scrolls when long */
.list {
  position: fixed;
  top: calc(50px + var(--space-1));
  left: var(--space-2);
  right: var(--space-2);
  z-index: 91;
  max-height: 70vh;
  overflow-y: auto;
  margin: 0;
  padding: var(--space-1);
  list-style: none;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: 0 8px 24px rgba(20, 30, 50, 0.18);
}
.row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: 40px;
  padding: 0 var(--space-3);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.row:hover {
  background: var(--surface-hover);
}
.row[aria-current='true'] {
  color: var(--primary);
}
.text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dot {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}
.check {
  flex: none;
}
.heading {
  margin: var(--space-2) var(--space-3) var(--space-1);
  font-size: 0.75rem;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.add {
  color: var(--text-muted);
}
.adds {
  margin-top: var(--space-1);
  padding-top: var(--space-1);
  border-top: 1px solid var(--border);
}
/* nothing listed above: no line to set the adds apart from */
.adds:first-child {
  margin-top: 0;
  padding-top: 0;
  border-top: none;
}
.loading-row {
  padding: var(--space-2) var(--space-3);
}
</style>
