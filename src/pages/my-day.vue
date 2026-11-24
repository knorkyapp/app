<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { useTasksStore } from '@/stores/tasks'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { useMyDayPage } from '@/composables/useMyDayPage'
import MyDayTaskRow from '@/components/myday/MyDayTaskRow.vue'
import TaskDrawer from '@/components/TaskDrawer.vue'

// My Day: the tasks picked for today with suggestions to add, the starred
// tasks, and the dated ones, for the workspace the sidebar has selected.
const { t } = useI18n()
const tasks = useTasksStore()
const page = useMyDayPage()
useBreadcrumbs(() => [{ label: t('myDay.title') }])

const tab = ref<'myDay' | 'important' | 'due'>('myDay')
const openId = ref<string | null>(null)
const openTask = computed(() => (openId.value ? (tasks.lookup.get(openId.value) ?? null) : null))
</script>

<template>
  <section class="page stack my-day">
    <header class="head">
      <h1>{{ $t('myDay.title') }}</h1>
      <p v-if="page.workspace.value" class="scope">
        {{ $t('myDay.scope', { workspace: page.workspace.value.name }) }}
      </p>
    </header>

    <TabsRoot v-model="tab" class="stack">
      <TabsList class="tabs" :aria-label="$t('myDay.tabs.label')">
        <TabsTrigger value="myDay" class="tab" data-test="my-day-tab-day">
          {{ $t('myDay.tabs.myDay') }}
        </TabsTrigger>
        <TabsTrigger value="important" class="tab" data-test="my-day-tab-important">
          {{ $t('myDay.tabs.important') }}
        </TabsTrigger>
        <TabsTrigger value="due" class="tab" data-test="my-day-tab-due">
          {{ $t('myDay.tabs.due') }}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="myDay" class="stack">
        <ul v-if="page.picks.value.length" class="card list" data-test="my-day-picks">
          <MyDayTaskRow
            v-for="task in page.picks.value"
            :key="task.id"
            :task="task"
            :today="page.today.value"
            :project="page.projectName(task)"
            @open="openId = $event.id"
            @done="page.setDone"
          />
        </ul>
        <p v-else class="empty" data-test="my-day-empty">{{ $t('myDay.empty') }}</p>

        <h2 class="section">{{ $t('myDay.suggestions') }}</h2>
        <ul v-if="page.offered.value.length" class="card list" data-test="my-day-suggestions">
          <MyDayTaskRow
            v-for="s in page.offered.value"
            :key="s.task.id"
            :task="s.task"
            :today="page.today.value"
            :project="page.projectName(s.task)"
            :reason="s.reason"
            :reason-day="page.dayText(s.task.myDay)"
            @open="openId = $event.id"
            @done="page.setDone"
          />
        </ul>
        <p v-else class="empty">{{ $t('myDay.noSuggestions') }}</p>
      </TabsContent>

      <TabsContent value="important">
        <ul v-if="page.important.value.length" class="card list" data-test="my-day-important">
          <MyDayTaskRow
            v-for="task in page.important.value"
            :key="task.id"
            :task="task"
            :today="page.today.value"
            :project="page.projectName(task)"
            @open="openId = $event.id"
            @done="page.setDone"
          />
        </ul>
        <p v-else class="empty">{{ $t('myDay.importantEmpty') }}</p>
      </TabsContent>

      <TabsContent value="due" class="stack">
        <template v-if="page.due.value.length">
          <section v-for="g in page.due.value" :key="g.state" class="stack" data-test="my-day-due">
            <h2 class="section">{{ $t(`tasks.dueGroup.${g.state}`) }}</h2>
            <ul class="card list">
              <MyDayTaskRow
                v-for="task in g.tasks"
                :key="task.id"
                :task="task"
                :today="page.today.value"
                :project="page.projectName(task)"
                @open="openId = $event.id"
                @done="page.setDone"
              />
            </ul>
          </section>
        </template>
        <p v-else class="empty">{{ $t('myDay.dueEmpty') }}</p>
      </TabsContent>
    </TabsRoot>

    <TaskDrawer v-if="openTask" :task="openTask" @close="openId = null" />
  </section>
</template>

<style scoped>
.head h1 {
  margin: 0;
}
.scope {
  margin: var(--space-1) 0 0;
  color: var(--text-muted);
}
.tabs {
  display: flex;
  gap: var(--space-1);
  border-bottom: 1px solid var(--border);
}
.tab {
  padding: var(--space-2) var(--space-3);
  border: none;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--text-muted);
  font: inherit;
  cursor: pointer;
}
.tab[data-state='active'] {
  color: var(--text);
  border-bottom-color: var(--primary);
}
.tab:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: -2px;
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.section {
  margin: var(--space-2) 0 0;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--text-muted);
}
.empty {
  margin: 0;
  color: var(--text-muted);
}
</style>
