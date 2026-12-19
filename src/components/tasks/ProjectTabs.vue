<script setup lang="ts">
import { Plus } from '@lucide/vue'
import TaskFilterBox from './TaskFilterBox.vue'
import TaskSortMenu from './TaskSortMenu.vue'
import PageTabSwitch from './PageTabSwitch.vue'
import { useViewStore } from '@/stores/view'
import { useTasksStore } from '@/stores/tasks'
import { computed, nextTick, ref, watch } from 'vue'
import type { Project } from '@/domain/types'
import { isDefaultProject } from '@/domain/defaultProject'
import BaseButton from '@/components/ui/BaseButton.vue'

// The tasks page's row: the switch between tasks and notes, then one pill per
// project of the client as a filter on either side, a button to add a project,
// and the in-page filter at the end. A pill picked again lets go: no pill
// picked is every project. The pencil for the picked project is in the
// header (TasksScopeBar).
// The pills show only when there is something to choose between: two real
// projects, or one beside tasks without a project.
const props = defineProps<{ projects: Project[] }>()
const emit = defineEmits<{ 'add-project': [] }>()
/** What the filter field holds. */
const query = defineModel<string>('query', { required: true })
const view = useViewStore()
const tasks = useTasksStore()

/** A client's page or a client-less project's: only they have notes of their own here. */
const hasScope = computed(
  () => view.selectedClientId !== null || view.selectedLooseProjectId !== null,
)
const onNotes = computed(() => view.pageTab === 'notes' && hasScope.value)
const loose = computed(() => view.selectedLooseProjectId !== null)

/** The projects that hold a task, done ones too (`lookup` has every task). */
const withTasks = computed(() => new Set([...tasks.lookup.values()].map((t) => t.projectId)))
/** The client's tasks without a project count as a choice only while there are some. */
function inUse(p: Project): boolean {
  return !isDefaultProject(p) || withTasks.value.has(p.id)
}
const pills = computed(() => {
  if (loose.value) return []
  const choices = props.projects.filter(inUse)
  return choices.length >= 2 ? choices : []
})
const picked = (id: string) => view.selectedProjectId === id

// a filter with no pill left to show it would hide things with nothing on
// screen to say so: the view goes back to every project
watch(
  () => [pills.value, tasks.allLoaded] as const,
  ([shown, loaded]) => {
    const id = view.selectedProjectId
    if (id === 'all' || props.projects.length === 0 || !loaded) return
    if (!shown.some((p) => p.id === id)) view.selectedProjectId = 'all'
  },
)

// On a phone the row scrolls sideways (see the style): a project selected
// near its edge brings itself into view.
const row = ref<HTMLElement>()
watch(
  () => view.selectedProjectId,
  async () => {
    await nextTick()
    row.value
      ?.querySelector('.tab.active')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  },
)
</script>

<template>
  <div ref="row" class="tabs">
    <PageTabSwitch v-if="hasScope" />
    <BaseButton
      v-for="p in pills"
      :key="p.id"
      variant="plain"
      class="tab"
      :class="{ active: picked(p.id) }"
      :aria-pressed="picked(p.id)"
      :data-test="`project-pill-${p.id}`"
      @click="view.toggleProject(p.id)"
    >
      <span class="dot" :style="{ background: p.color }" />
      <span class="tab-name">{{ isDefaultProject(p) ? $t('task.noProject') : p.name }}</span>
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
  /* the text in the text colour: the accent itself on its own soft tint
     falls under 4.5:1 in the dark themes. Border and tint mark the pick. */
  color: var(--text);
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
