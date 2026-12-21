<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { useAddressValue } from '@/composables/useAddressValue'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { useMyDayPage } from '@/composables/useMyDayPage'
import { useTaskListKeys } from '@/composables/useTaskListKeys'
import { refreshAfterTimeEdit } from '@/composables/refreshAfterTimeEdit'
import TaskListCard from '@/components/tasks/TaskListCard.vue'
import MyDaySunButton from '@/components/myday/MyDaySunButton.vue'
import TaskDrawer from '@/components/TaskDrawer.vue'
import EditTimeModal from '@/components/EditTimeModal.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'

// My Day: the tasks picked for today with suggestions to add, the starred
// tasks, and the dated ones, for the workspace the sidebar has selected. Each
// task is the tasks page's card, with a sun to put it on today or take it off.
const { t } = useI18n()
const page = useMyDayPage()
useBreadcrumbs(() => [{ label: t('myDay.title') }])

// the open tab is in the address (?tab=), so Back returns to the one before
const tab = useAddressValue('tab', { fallback: 'myDay', allowed: ['myDay', 'important', 'due'] })
// the arrow keys move between the cards, as on the tasks page
const pageEl = ref<HTMLElement | null>(null)
useTaskListKeys(pageEl)
</script>

<template>
  <section ref="pageEl" class="page stack my-day">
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
        <ul v-if="page.picks.value.length" class="cards" data-test="my-day-picks">
          <TaskListCard
            v-for="task in page.picks.value"
            :key="task.id"
            my-day-button
            :task="task"
            :color="page.color(task)"
            :context="page.projectName(task)"
          >
            <template #actions><MyDaySunButton :task="task" :today="page.today.value" /></template>
          </TaskListCard>
        </ul>
        <p v-else class="empty" data-test="my-day-empty">{{ $t('myDay.empty') }}</p>

        <h2 class="section">{{ $t('myDay.suggestions') }}</h2>
        <ul v-if="page.offered.value.length" class="cards" data-test="my-day-suggestions">
          <TaskListCard
            v-for="s in page.offered.value"
            :key="s.task.id"
            my-day-button
            :task="s.task"
            :color="page.color(s.task)"
            :context="page.suggestionContext(s)"
          >
            <template #actions>
              <MyDaySunButton :task="s.task" :today="page.today.value" />
            </template>
          </TaskListCard>
        </ul>
        <p v-else class="empty">{{ $t('myDay.noSuggestions') }}</p>
      </TabsContent>

      <TabsContent value="important">
        <ul v-if="page.important.value.length" class="cards" data-test="my-day-important">
          <TaskListCard
            v-for="task in page.important.value"
            :key="task.id"
            my-day-button
            :task="task"
            :color="page.color(task)"
            :context="page.projectName(task)"
          >
            <template #actions><MyDaySunButton :task="task" :today="page.today.value" /></template>
          </TaskListCard>
        </ul>
        <p v-else class="empty">{{ $t('myDay.importantEmpty') }}</p>
      </TabsContent>

      <TabsContent value="due" class="stack">
        <template v-if="page.due.value.length">
          <section v-for="g in page.due.value" :key="g.state" class="stack" data-test="my-day-due">
            <h2 class="section">{{ $t(`tasks.dueGroup.${g.state}`) }}</h2>
            <ul class="cards">
              <TaskListCard
                v-for="task in g.tasks"
                :key="task.id"
                my-day-button
                :task="task"
                :color="page.color(task)"
                :context="page.projectName(task)"
              >
                <template #actions>
                  <MyDaySunButton :task="task" :today="page.today.value" />
                </template>
              </TaskListCard>
            </ul>
          </section>
        </template>
        <p v-else class="empty">{{ $t('myDay.dueEmpty') }}</p>
      </TabsContent>
    </TabsRoot>

    <TaskDrawer
      v-if="page.openTask.value"
      :task="page.openTask.value"
      @close="page.openId.value = null"
    />
    <EditTimeModal
      v-if="page.editTimeTask.value"
      :task="page.editTimeTask.value"
      @saved="refreshAfterTimeEdit"
      @close="page.editTimeId.value = null"
    />
    <ConfirmDialog
      v-if="page.actions.pendingStartId.value"
      :title="$t('task.reopenTitle')"
      :message="$t('task.reopenBody')"
      :confirm-label="$t('task.reopenConfirm')"
      @confirm="page.actions.confirmStart"
      @cancel="page.actions.cancelStart"
    />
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
/* the tasks page's list: the gap is what a card folds into when ticked off */
.cards {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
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
