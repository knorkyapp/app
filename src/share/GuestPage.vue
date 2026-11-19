<script setup lang="ts">
import { computed, defineAsyncComponent, provide, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { APP_NAME } from '@/config/app'
import ShareBrand from './ShareBrand.vue'
import GuestTodos from './GuestTodos.vue'
import { useGuestPage, type GuestTask } from './useGuestPage'
import { DATE_LOOK } from '@/utils/dueDate'
import BaseButton from '@/components/ui/BaseButton.vue'

// What a guest sees from a project link: the project's to-dos, a field to
// add one, and a checkbox on each; a to-do opens its details, read only. The
// guest's name is set by the link; the page only greets them with it.
// loaded when a to-do is first opened: it brings the Markdown renderer along
const GuestTaskDetails = defineAsyncComponent(() => import('./GuestTaskDetails.vue'))
const { t, locale } = useI18n()
// the cards' due dates: the page's language, no settings store here
provide(DATE_LOOK, {
  get locale() {
    return locale.value
  },
  dateFormat: 'auto',
})
const { state, view, load, details, add, rename, setDone } = useGuestPage()
/** The to-do whose details are open. */
const opened = ref<GuestTask | null>(null)

const title = ref('')
const adding = ref(false)
const busy = ref(new Set<string>())
const problem = ref<string | null>(null)

const open = computed(() => view.value?.tasks.filter((task) => !task.done) ?? [])
const done = computed(() => view.value?.tasks.filter((task) => task.done) ?? [])

watch(view, (v) => {
  document.title = v ? `${v.project} · ${APP_NAME}` : APP_NAME
})

async function submit(): Promise<void> {
  const text = title.value.trim()
  if (!text || adding.value) return
  adding.value = true
  problem.value = null
  try {
    await add(text)
    title.value = ''
  } catch {
    problem.value = t('share.guest.saveFailed')
  } finally {
    adding.value = false
  }
}

/** Runs a change of one to-do, one at a time per to-do; a failure says so. */
async function change(task: GuestTask, work: () => Promise<void>): Promise<void> {
  if (busy.value.has(task.id)) return
  busy.value = new Set([...busy.value, task.id])
  problem.value = null
  try {
    await work()
  } catch {
    problem.value = t('share.guest.saveFailed')
  } finally {
    busy.value = new Set([...busy.value].filter((id) => id !== task.id))
  }
}

const toggle = (task: GuestTask) => change(task, () => setDone(task.id, !task.done))
const retitle = (task: GuestTask, title: string) => change(task, () => rename(task.id, title))
</script>

<template>
  <main class="share-page">
    <ShareBrand />
    <p v-if="state === 'loading'" class="muted">{{ $t('common.loading') }}</p>
    <div v-else-if="state === 'gone'" class="card notice" data-test="share-gone">
      <h1>{{ $t('share.goneTitle') }}</h1>
      <p class="muted">{{ $t('share.goneText') }}</p>
    </div>
    <div v-else-if="state === 'failed'" class="card notice" data-test="share-failed">
      <p>{{ $t('share.failed') }}</p>
      <BaseButton data-test="share-retry" @click="load()">
        {{ $t('share.retry') }}
      </BaseButton>
    </div>

    <template v-else-if="view">
      <h1 class="project" data-test="guest-project">
        <span class="dot" :style="{ background: view.color }" />
        {{ view.project }}
      </h1>
      <p class="muted" data-test="guest-hello">
        {{ $t('share.guest.hello', { name: view.guest }) }}. {{ $t('share.guest.intro') }}
      </p>

      <form class="card add" @submit.prevent="submit">
        <label for="guest-todo">{{ $t('share.guest.newTodo') }}</label>
        <div class="row">
          <input
            id="guest-todo"
            v-model="title"
            name="todo-title"
            autocomplete="off"
            maxlength="500"
            :placeholder="$t('share.guest.newTodoPlaceholder')"
            data-test="guest-new"
          />
          <BaseButton
            variant="primary"
            type="submit"
            class="cta"
            :disabled="!title.trim() || adding"
            data-test="guest-add"
          >
            {{ $t('share.guest.add') }}
          </BaseButton>
        </div>
        <p v-if="problem" class="error" role="alert" data-test="guest-problem">{{ problem }}</p>
      </form>

      <p v-if="!view.tasks.length" class="muted" data-test="guest-none">
        {{ $t('share.guest.none') }}
      </p>
      <GuestTodos
        :title="$t('share.guest.open')"
        :tasks="open"
        :parents="view.tasks"
        :busy="busy"
        test="guest-open"
        tree
        @toggle="toggle"
        @rename="retitle"
        @open="opened = $event"
      />
      <GuestTodos
        :title="$t('share.guest.done')"
        :tasks="done"
        :busy="busy"
        test="guest-done"
        foldable
        @toggle="toggle"
        @rename="retitle"
        @open="opened = $event"
      />

      <p class="muted foot">{{ $t('share.guest.footer', { app: APP_NAME }) }}</p>
      <GuestTaskDetails
        v-if="opened"
        :key="opened.id"
        :task="opened"
        :load="details"
        @close="opened = null"
      />
    </template>
  </main>
</template>

<style scoped>
.share-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  max-width: 760px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
}
h1 {
  margin: 0;
  font-size: 1.4rem;
}
p {
  margin: 0;
}
.project {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  overflow-wrap: anywhere;
}
.dot {
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 50%;
}
.card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.notice {
  align-items: flex-start;
}
.add {
  gap: var(--space-2);
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.row input {
  flex: 1 1 12rem;
  min-width: 0;
}
.error {
  color: var(--danger);
}
.foot {
  font-size: 0.8rem;
  text-align: center;
}
</style>
