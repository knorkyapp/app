<script setup lang="ts">
import AppTooltip from '@/components/ui/AppTooltip.vue'
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Search } from '@lucide/vue'
import { useTasksStore } from '@/stores/tasks'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import { useViewStore } from '@/stores/view'
import { useUiStore } from '@/stores/ui'
import IssueBadge from '@/components/IssueBadge.vue'
import AppDialog from '@/components/ui/AppDialog.vue'
import { PICKER_LAYER } from '@/components/ui/layers'
import { matchesTaskQuery } from '@/utils/taskMatch'
import { useFieldTextMatches } from '@/composables/useFieldTextMatches'
import type { TaskLink } from '@/storage/Repository'

const router = useRouter()
const tasks = useTasksStore()
const taskLinks = useTaskLinksStore()
const projects = useProjectsStore()
const clients = useClientsStore()
const view = useViewStore()
const ui = useUiStore()

const query = ref('')
// tasks whose task fields hold the query, as the storage answers
const fieldMatches = useFieldTextMatches(query)
const input = ref<HTMLInputElement | null>(null)

interface Hit {
  id: string
  title: string
  done: boolean
  projectId: string
  projectName: string
  clientId: string | null
  clientName: string
  issue: TaskLink | null
}

const MAX_RESULTS = 12

const results = computed<Hit[]>(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return []
  const hits: Hit[] = []
  for (const t of tasks.lookup.values()) {
    // a task is found by its own title or by the issue it came from — "ENG-214"
    // or "#42" is often the only name one remembers a task by — or by what is
    // written in its task fields, a client's ticket number say
    const found =
      matchesTaskQuery(t.title, taskLinks.linksFor(t.id), q) || fieldMatches.value.has(t.id)
    if (!found) continue
    const issue = taskLinks.linkFor(t.id)
    const p = projects.lookup.get(t.projectId)
    const c = p?.clientId ? clients.lookup.get(p.clientId) : undefined
    hits.push({
      id: t.id,
      title: t.title,
      done: t.done,
      projectId: t.projectId,
      projectName: p?.name ?? '',
      clientId: p?.clientId ?? null,
      clientName: c?.name ?? '',
      issue,
    })
    if (hits.length >= MAX_RESULTS) break
  }
  return hits.sort((a, b) => Number(a.done) - Number(b.done)) // active first
})

function highlight(title: string): { text: string; hit: boolean }[] {
  const q = query.value.trim().toLowerCase()
  if (!q) return [{ text: title, hit: false }]
  const lc = title.toLowerCase()
  const out: { text: string; hit: boolean }[] = []
  let i = 0
  while (i < title.length) {
    const idx = lc.indexOf(q, i)
    if (idx === -1) {
      out.push({ text: title.slice(i), hit: false })
      break
    }
    if (idx > i) out.push({ text: title.slice(i, idx), hit: false })
    out.push({ text: title.slice(idx, idx + q.length), hit: true })
    i = idx + q.length
  }
  return out
}

// side effects only — ui.searchOpen is the single source of truth for whether
// the palette is open; this just does the loading/focus work once it is
async function openPalette() {
  query.value = ''
  await Promise.all([tasks.loadAll(), projects.loadAll(), clients.loadAll(), taskLinks.loadAll()])
  await nextTick()
  input.value?.focus()
}
function close() {
  ui.closeSearch()
}
function go(hit: Hit) {
  // Point the sidebar/breadcrumbs at the task's client+project before leaving,
  // so the "back to the task list" crumb lands on the right view.
  if (hit.clientId) view.selectClient(hit.clientId)
  view.selectProject(hit.projectId)
  router.push(`/task/${hit.id}/edit`)
  close()
}

// the palette opens from the ui store, so the toolbar button and the
// `search.open` command take exactly the same path
watch(
  () => ui.searchOpen,
  (v) => {
    if (v) void openPalette()
  },
)
</script>

<template>
  <div class="search">
    <AppTooltip :label="$t('search.title')">
      <button
        class="icon-btn"
        data-test="open-search"
        :aria-label="$t('search.title')"
        @click="ui.openSearch()"
      >
        <Search :size="18" />
      </button>
    </AppTooltip>

    <AppDialog
      v-if="ui.searchOpen"
      bare
      placement="top"
      :z-index="PICKER_LAYER"
      :hidden-title="$t('search.title')"
      :initial-focus="() => input"
      @close="close"
    >
      <div class="palette card">
        <div class="field">
          <Search :size="18" class="field-icon" />
          <input
            ref="input"
            v-model="query"
            data-test="search-input"
            :placeholder="$t('search.placeholder')"
            @keyup.enter="results[0] && go(results[0])"
          />
        </div>

        <ul v-if="results.length" class="results" data-test="search-results">
          <li v-for="r in results" :key="r.id">
            <button class="result" data-test="search-result" @click="go(r)">
              <span class="r-title" :class="{ done: r.done }"
                ><template v-for="(seg, i) in highlight(r.title)" :key="i"
                  ><mark v-if="seg.hit" class="hl">{{ seg.text }}</mark
                  ><template v-else>{{ seg.text }}</template></template
                ></span
              >
              <span class="r-ctx">
                <!-- static: the row is a <button>, so a nested <a> would be
                     invalid markup and would fight the row's own click -->
                <IssueBadge v-if="r.issue" :link="r.issue" static />
                <span
                  >{{ r.clientName
                  }}<template v-if="r.projectName"> · {{ r.projectName }}</template></span
                >
              </span>
            </button>
          </li>
        </ul>
        <p v-else-if="query.trim()" class="empty" data-test="search-empty">
          {{ $t('search.noResults') }}
        </p>
      </div>
    </AppDialog>
  </div>
</template>

<style scoped>
.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.icon-btn:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.palette {
  width: min(560px, calc(100% - var(--space-8)));
  padding: var(--space-2);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border-bottom: 1px solid var(--border);
}
.field-icon {
  color: var(--text-muted);
  flex: none;
}
.field input {
  flex: 1 1 auto;
  width: 100%;
  border: none;
  background: transparent;
  font-size: 1.05rem;
  padding: var(--space-2) 0;
}
.field input:focus {
  outline: none;
}
.results {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 55vh;
  overflow-y: auto;
}
.result {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.result:hover {
  background: var(--surface-hover);
}
.r-title {
  font-weight: 500;
  color: var(--text);
}
.r-title.done {
  text-decoration: line-through;
  color: var(--text-muted);
}
.hl {
  background: color-mix(in srgb, var(--primary) 30%, transparent);
  color: var(--text);
  border-radius: 3px;
  padding: 0 1px;
  font-weight: 700;
}
.r-ctx {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 0.78rem;
  color: var(--text-muted);
}
.empty {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  color: var(--text-muted);
  font-size: 0.9rem;
}
</style>
