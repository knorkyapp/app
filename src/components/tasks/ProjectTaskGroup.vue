<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import TaskListCard from './TaskListCard.vue'
import DoneSection from './DoneSection.vue'
import type { TaskGroup } from '@/composables/useTaskGroups'
import { isDefaultProject } from '@/domain/defaultProject'
import BaseButton from '@/components/ui/BaseButton.vue'
import ProjectMenu from './ProjectMenu.vue'
import { Plus } from '@lucide/vue'
import type { Project } from '@/domain/types'

// One project's block on the tasks page: its open tasks under last-worked
// headings, and its done ones folded away below them.
const props = defineProps<{
  group: TaskGroup
  /** the project's name above it, with its menu: always for a real project */
  showHead: boolean
  /** a filter is running: the Done section is hidden, see below */
  filtering: boolean
}>()
const { t } = useI18n()
const headName = computed(() =>
  isDefaultProject(props.group.project) ? t('task.noProject') : props.group.project.name,
)
const emit = defineEmits<{ 'add-task': [projectId: string]; 'edit-project': [project: Project] }>()
</script>

<template>
  <div class="group stack">
    <div v-if="showHead" class="group-head">
      <span class="swatch" :style="{ background: group.project.color }" />
      <h2>{{ headName }}</h2>
      <div class="head-actions">
        <BaseButton
          variant="ghost"
          size="sm"
          icon
          class="head-add"
          :data-test="`group-add-task-${group.project.id}`"
          :title="$t('tasks.newTaskIn', { name: headName })"
          :aria-label="$t('tasks.newTaskIn', { name: headName })"
          @click="emit('add-task', group.project.id)"
        >
          <Plus :size="16" aria-hidden="true" />
        </BaseButton>
        <!-- "No project" is the client's own place, not the user's to edit -->
        <ProjectMenu
          v-if="!isDefaultProject(group.project)"
          :project="group.project"
          @edit="emit('edit-project', $event)"
          @add-task="emit('add-task', $event)"
        />
      </div>
    </div>

    <ul class="cards">
      <!-- one heading is no information: a lone section renders bare -->
      <template v-for="section in group.sections" :key="section.key">
        <li v-if="group.sections.length > 1" class="date-sep" data-test="open-date-sep">
          {{ section.label }}
        </li>
        <TaskListCard
          v-for="row in section.rows"
          :key="row.task.id"
          :task="row.task"
          :color="group.project.color"
          :row="row"
        />
      </template>
      <li v-if="group.rows.length === 0 && group.done.length === 0" class="empty-tasks">
        <span class="muted">{{ $t('tasks.noTasksYet') }}</span>
        <BaseButton
          variant="primary"
          data-test="empty-add-task"
          @click="emit('add-task', group.project.id)"
        >
          {{ $t('task.new') }}
        </BaseButton>
      </li>
    </ul>

    <!-- hidden while filtering: the filter speaks for the open tasks only, and
         a Done list that ignored it would read as a result that matched -->
    <DoneSection v-if="group.done.length > 0 && !filtering" :group="group" />
  </div>
</template>

<style scoped src="./task-list.css"></style>
<style scoped>
.group-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  margin-top: var(--space-2);
}
.group-head h2 {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* the heading's quick actions, at the row's right end like the cards' own */
.head-actions {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  margin-left: auto;
  flex: none;
}
.head-add {
  color: var(--text-muted);
}
.head-add:hover {
  color: var(--text);
}
.empty-tasks {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) 0;
}
</style>
