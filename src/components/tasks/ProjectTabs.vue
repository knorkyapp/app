<script setup lang="ts">
import { Pencil, Plus, StickyNote } from '@lucide/vue'
import TaskFilterBox from './TaskFilterBox.vue'
import TaskSortMenu from './TaskSortMenu.vue'
import { useViewStore } from '@/stores/view'
import { computed, nextTick, ref, watch } from 'vue'
import type { Project } from '@/domain/types'
import { isDefaultProject } from '@/domain/defaultProject'
import BaseButton from '@/components/ui/BaseButton.vue'

// The tasks page's project pills: "All" and one per project of the scope,
// "Notes" (the scope's notes in place of its tasks), a button to add a project,
// and the in-page filter at the end of the row. A project without a client is
// one project: it has only "Tasks" and "Notes".
// The client's tasks without a project get a pill only beside real projects:
// alone, "All" already is them. They have no name of their own to edit.
const props = defineProps<{ projects: Project[] }>()
const pills = computed(() =>
  props.projects.length === 1 && isDefaultProject(props.projects[0]) ? [] : props.projects,
)
const emit = defineEmits<{ 'edit-project': [project: Project]; 'add-project': [] }>()
/** What the filter field holds. */
const query = defineModel<string>('query', { required: true })
const view = useViewStore()
/** A client's page or a client-less project's: only they have notes of their own here. */
const hasScope = computed(
  () => view.selectedClientId !== null || view.selectedLooseProjectId !== null,
)
const onNotes = computed(() => view.pageTab === 'notes' && hasScope.value)
const loose = computed(() => view.selectedLooseProjectId !== null)
const tasksActive = (id: 'all' | string) => !onNotes.value && view.selectedProjectId === id

// On a phone the row scrolls sideways (see the style): a project selected
// near its edge brings itself, and the pencil it now shows, into view.
const row = ref<HTMLElement>()
// "Notes", at the end of the row, does the same.
watch(
  () => [view.selectedProjectId, onNotes.value],
  async () => {
    await nextTick()
    const active = row.value?.querySelector('.tab.active')
    const target = active?.closest('.tab-group') ?? active
    target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  },
)
</script>

<template>
  <div ref="row" class="tabs">
    <BaseButton
      variant="plain"
      class="tab"
      :class="{ active: tasksActive('all') }"
      :aria-pressed="tasksActive('all')"
      data-test="tab-tasks"
      @click="view.selectProject('all')"
    >
      {{ loose ? $t('notes.tabTasks') : $t('common.all') }}
    </BaseButton>
    <!-- The pencil is the pill's sibling, not its child: a button inside a
         button cannot be reached by keyboard or read by a screen reader. -->
    <span v-for="p in loose ? [] : pills" :key="p.id" class="tab-group">
      <BaseButton
        variant="plain"
        class="tab"
        :class="{ active: tasksActive(p.id) }"
        :aria-pressed="tasksActive(p.id)"
        @click="view.selectProject(p.id)"
      >
        <span class="dot" :style="{ background: p.color }" />
        <span class="tab-name">{{ isDefaultProject(p) ? $t('task.noProject') : p.name }}</span>
      </BaseButton>
      <BaseButton
        v-if="tasksActive(p.id) && !isDefaultProject(p)"
        variant="plain"
        class="tab-edit"
        :data-test="`edit-project-${p.id}`"
        :title="$t('tasks.editProject')"
        :aria-label="$t('tasks.editProjectNamed', { name: p.name })"
        @click="emit('edit-project', p)"
      >
        <Pencil :size="13" />
      </BaseButton>
    </span>

    <!-- the scope's notes in place of its tasks: on a client's page all of
         them, its projects' too -->
    <BaseButton
      v-if="hasScope"
      variant="plain"
      class="tab"
      :class="{ active: onNotes }"
      :aria-pressed="onNotes"
      data-test="tab-notes"
      @click="view.showTab('notes')"
    >
      <StickyNote :size="13" aria-hidden="true" />
      {{ $t('notes.tabNotes') }}
    </BaseButton>
    <!-- Adding a project extends this very list, so it sits at its end and
         wraps along with it. Dashed, not solid: the pills beside it are
         filters you select, this one is an action. -->
    <BaseButton
      v-if="view.selectedClientId"
      variant="plain"
      class="tab-add"
      data-test="add-project"
      :title="$t('tasks.newProject')"
      :aria-label="$t('tasks.newProject')"
      @click="emit('add-project')"
    >
      <Plus :size="14" />
      {{ $t('tasks.addProject') }}
    </BaseButton>

    <!-- At the end of the project pills: the filter narrows what those pills
         scope, so it belongs on their row. -->
    <TaskFilterBox v-if="projects.length > 0 && !onNotes" v-model="query" />
    <TaskSortMenu v-if="projects.length > 0 && !onNotes" />
  </div>
</template>

<style scoped>
.tabs {
  /* One height for everything in the row: the pills, the pencil, "add" and
     the filter (it reads this too). A thumb's size on a touch screen. */
  --pill-h: 30px;
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
  margin: var(--space-2) 0;
}
.tab {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  height: var(--pill-h);
  padding: 0 var(--space-4);
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-muted);
  font: inherit;
  font-size: 0.82rem;
  font-weight: 500;
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease,
    border-color 0.12s ease;
}
.tab:hover {
  background: var(--surface-hover);
  color: var(--text);
  border-color: color-mix(in srgb, var(--primary) 35%, var(--border));
}
.tab.active {
  background: var(--primary-soft);
  color: var(--primary);
  border-color: var(--primary);
  font-weight: 600;
}
.tab .dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.tab-name {
  white-space: nowrap;
}
/* a pill and its pencil wrap together, as far apart as any two pills */
.tab-group {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}
/* the pencil: a circle as tall as the pill beside it, in the pills' frame */
.tab-edit {
  display: inline-flex;
  flex: none;
  width: var(--pill-h);
  height: var(--pill-h);
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
  filter: none;
  transition:
    background 0.12s ease,
    color 0.12s ease,
    border-color 0.12s ease;
}
.tab-edit:hover {
  background: var(--surface-hover);
  color: var(--text);
  border-color: color-mix(in srgb, var(--primary) 35%, var(--border));
  filter: none;
}
@media (pointer: coarse) {
  .tabs {
    --pill-h: 40px;
  }
}
/* On a phone the pills stay on one line and scroll sideways, so the tasks
   start right under them however many projects there are. The padding keeps
   a focus ring from being cut off by the scrolling box. */
@media (max-width: 640px) {
  .tabs {
    flex-wrap: nowrap;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
    margin-inline: -3px;
    padding: 3px;
  }
  .tabs::-webkit-scrollbar {
    display: none;
  }
  .tabs > * {
    flex: none;
  }
}
/* An action wearing the row's geometry. The dashed outline is what keeps it
   from reading as one more project to select, and it firms up on hover. */
.tab-add {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  height: var(--pill-h);
  padding: 0 var(--space-4);
  border: 1px dashed var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.82rem;
  font-weight: 500;
  cursor: pointer;
  transition:
    border-color 0.12s ease,
    color 0.12s ease,
    background 0.12s ease;
}
.tab-add:hover {
  border-style: solid;
  border-color: var(--text-muted);
  background: var(--surface);
  color: var(--text);
  filter: none;
}
</style>
