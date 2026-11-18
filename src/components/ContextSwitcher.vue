<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import { Check, ChevronDown, Plus } from '@lucide/vue'
import { useContextSwitcher } from '@/composables/useContextSwitcher'
import { useDataLoading } from '@/composables/useDataLoading'
import { useNewLooseProject } from '@/composables/useNewLooseProject'
import LoadingHint from '@/components/LoadingHint.vue'
import ProjectModal from '@/components/ProjectModal.vue'
import AppDropdownContent from '@/components/ui/AppDropdownContent.vue'
import type { Project } from '@/domain/types'
import BaseButton from '@/components/ui/BaseButton.vue'

// The phone title bar, next to the menu button: the client being worked on (or
// the project, when it has no client), and a list to switch to another client
// or project of the workspace, or to add one. A project needs no client: either
// is enough to track time.
const switcher = useContextSwitcher()
const open = ref(false)
/** The list hangs from the whole name-and-arrow, not from the arrow alone. */
const anchor = ref<HTMLElement | null>(null)
const loading = useDataLoading()
const { t } = useI18n()
const router = useRouter()
const newLoose = useNewLooseProject()
const creatingProject = ref(false)

function close() {
  open.value = false
}
function pickClient(id: string) {
  switcher.pickClient(id)
}
function pickProject(project: Project) {
  switcher.pickProject(project)
}
function newProject() {
  creatingProject.value = true
}
async function onNewProject(payload: { name: string; color: string }) {
  creatingProject.value = false
  await newLoose.create(payload)
}
function newClient() {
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
  if (target === 'project') return t('nav.openProject')
  return t('nav.switchContext')
})
</script>

<template>
  <div class="context">
    <DropdownMenuRoot v-model:open="open">
      <!-- two buttons, like GitHub: the name opens what is picked, the arrow the
           list; with nothing picked the name has nowhere to go, so it opens the list -->
      <div ref="anchor" class="current">
        <BaseButton
          variant="plain"
          class="label"
          data-test="context-label"
          :title="labelTitle"
          @click="onLabel"
        >
          <span v-if="switcher.label.value" class="name">{{ switcher.label.value }}</span>
          <span v-else class="placeholder">{{ placeholder }}</span>
        </BaseButton>
        <DropdownMenuTrigger
          class="toggle"
          data-test="context-toggle"
          :aria-label="$t('nav.switchContext')"
          :title="$t('nav.switchContext')"
        >
          <ChevronDown :size="16" aria-hidden="true" />
        </DropdownMenuTrigger>
      </div>

      <AppDropdownContent
        :reference="anchor"
        :side-offset="10"
        class="context-list"
        data-test="context-list"
      >
        <!-- what the sidebar lists: clients, then the projects without one -->
        <template v-if="switcher.clients.value.length > 0">
          <DropdownMenuLabel class="heading">{{ $t('nav.clients') }}</DropdownMenuLabel>
          <DropdownMenuItem
            v-for="client in switcher.clients.value"
            :key="client.id"
            class="row"
            data-test="context-client"
            :aria-current="switcher.isCurrentClient(client.id)"
            @select="pickClient(client.id)"
          >
            <span class="dot" :style="{ background: client.color }" />
            <span class="text">{{ client.name }}</span>
            <Check v-if="switcher.isCurrentClient(client.id)" :size="16" class="check" />
          </DropdownMenuItem>
        </template>
        <template v-if="switcher.looseProjects.value.length > 0">
          <DropdownMenuLabel class="heading">{{ $t('nav.projects') }}</DropdownMenuLabel>
          <DropdownMenuItem
            v-for="project in switcher.looseProjects.value"
            :key="project.id"
            class="row"
            data-test="context-project"
            :aria-current="switcher.isCurrentProject(project)"
            @select="pickProject(project)"
          >
            <span class="dot" :style="{ background: project.color }" />
            <span class="text">{{ project.name }}</span>
            <Check v-if="switcher.isCurrentProject(project)" :size="16" class="check" />
          </DropdownMenuItem>
        </template>
        <div
          v-if="
            switcher.clients.value.length === 0 &&
            switcher.looseProjects.value.length === 0 &&
            (loading.workspaces.value || loading.clients.value)
          "
          class="loading-row"
        >
          <LoadingHint />
        </div>
        <div class="adds">
          <DropdownMenuItem class="row add" data-test="context-new-project" @select="newProject">
            <Plus :size="16" aria-hidden="true" />
            <span class="text">{{ $t('nav.newProject') }}</span>
          </DropdownMenuItem>
          <DropdownMenuItem class="row add" data-test="context-new-client" @select="newClient">
            <Plus :size="16" aria-hidden="true" />
            <span class="text">{{ $t('nav.newClient') }}</span>
          </DropdownMenuItem>
        </div>
      </AppDropdownContent>
    </DropdownMenuRoot>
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
/* never narrower than the arrow: squeezed below it in a narrow window, the
   arrow slid under the controls beside it */
.context {
  min-width: 34px;
}
.current {
  display: flex;
  align-items: center;
  gap: 2px;
  max-width: 100%;
  min-width: 0;
}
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
.row {
  display: flex;
  outline: none;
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
.row[data-highlighted] {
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
/* the two adds side by side, sharing the row */
.adds {
  display: flex;
  gap: var(--space-1);
  margin-top: var(--space-1);
  padding-top: var(--space-1);
  border-top: 1px solid var(--border);
}
.adds .row {
  flex: 1 1 0;
  width: auto;
  min-width: 0;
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

<style>
/* phone-wide less a margin under the title bar, and scrolls when long */
.app-menu.context-list {
  width: calc(100vw - 2 * var(--space-2));
  max-height: min(70vh, var(--reka-dropdown-menu-content-available-height));
  border-radius: var(--radius);
}
</style>
