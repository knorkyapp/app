<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { Search } from '@lucide/vue'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'

/**
 * Pick one task by search, instead of a `<select>` of every task in the
 * database. Modelled on the global search palette (TaskSearch.vue) and
 * deliberately not a reuse of it: that one navigates to whatever you choose,
 * this one hands the id back to its caller.
 *
 * Not a dropdown: option width follows the longest task title, so one long
 * name would stretch the whole filter bar, and the report also renders in a
 * 380px side panel. A fixed-position modal is immune to how narrow its host is.
 */
const props = defineProps<{
  /** already-filtered tasks, hidden from the results so you cannot pick twice */
  selectedIds: string[]
}>()
const emit = defineEmits<{ select: [string]; close: [] }>()

const tasks = useTasksStore()
const projects = useProjectsStore()
const clients = useClientsStore()

const query = ref('')
const input = ref<HTMLInputElement | null>(null)
const activeIndex = ref(0)

// Enough to fill the list without rendering thousands of rows; the search box
// is how you reach anything past it.
const MAX_RESULTS = 25

interface Hit {
  id: string
  title: string
  done: boolean
  context: string
}

const results = computed<Hit[]>(() => {
  const q = query.value.trim().toLowerCase()
  const taken = new Set(props.selectedIds)
  const hits: Hit[] = []
  for (const task of tasks.lookup.values()) {
    if (taken.has(task.id)) continue
    // an empty query lists what is there rather than an empty box: this is a
    // picker you browse, not a palette you summon with something in mind
    if (q && !task.title.toLowerCase().includes(q)) continue
    const project = projects.lookup.get(task.projectId)
    const client = project?.clientId ? clients.lookup.get(project.clientId) : undefined
    hits.push({
      id: task.id,
      title: task.title,
      done: task.done,
      context: [client?.name, project?.name].filter(Boolean).join(' · '),
    })
    if (hits.length >= MAX_RESULTS) break
  }
  return hits.sort((a, b) => Number(a.done) - Number(b.done)) // active first
})

// Split a title around the query so the matched run can be marked. Same
// approach as the search palette, so the two read alike.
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

onMounted(async () => {
  // Deliberately does NOT load the stores: this only ever renders inside
  // ReportView, which has already awaited them, and calling loadAll() here
  // would re-fetch on every open just to arrive at the same lookup.
  await nextTick()
  input.value?.focus()
})

function onQueryInput(): void {
  activeIndex.value = 0 // a new result set makes the old highlight meaningless
}

function move(delta: number): void {
  if (results.value.length === 0) return
  const next = activeIndex.value + delta
  // clamp rather than wrap: wrapping from the top to the bottom of a long list
  // loses your place more often than it helps
  activeIndex.value = Math.min(results.value.length - 1, Math.max(0, next))
}

function choose(index: number): void {
  const hit = results.value[index]
  if (!hit) return
  emit('select', hit.id)
  emit('close')
}
</script>

<template>
  <div class="scrim" data-test="task-picker" @click.self="emit('close')">
    <div
      class="palette card"
      role="dialog"
      aria-modal="true"
      :aria-label="$t('report.taskPicker.title')"
    >
      <div class="field">
        <Search :size="18" class="field-icon" />
        <input
          ref="input"
          v-model="query"
          data-test="task-picker-input"
          :placeholder="$t('report.taskPicker.placeholder')"
          @input="onQueryInput"
          @keydown.down.prevent="move(1)"
          @keydown.up.prevent="move(-1)"
          @keydown.enter.prevent="choose(activeIndex)"
          @keyup.escape="emit('close')"
        />
      </div>

      <ul v-if="results.length" class="results" data-test="task-picker-results">
        <li v-for="(r, i) in results" :key="r.id">
          <button
            class="result"
            :class="{ active: i === activeIndex }"
            data-test="task-picker-result"
            @click="choose(i)"
            @mouseenter="activeIndex = i"
          >
            <span class="r-title" :class="{ done: r.done }"
              ><template v-for="(seg, s) in highlight(r.title)" :key="s"
                ><mark v-if="seg.hit" class="hl">{{ seg.text }}</mark
                ><template v-else>{{ seg.text }}</template></template
              ></span
            >
            <span v-if="r.context" class="r-ctx">{{ r.context }}</span>
          </button>
        </li>
      </ul>
      <p v-else class="empty" data-test="task-picker-empty">
        {{
          query.trim()
            ? $t('report.taskPicker.noResults')
            : selectedIds.length
              ? $t('report.taskPicker.allPicked')
              : $t('report.taskPicker.noTasks')
        }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.scrim {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.4);
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding-top: 12vh;
  z-index: 80;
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
.result:hover,
.result.active {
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
