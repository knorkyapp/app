<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, Plus, X } from '@lucide/vue'
import { parseRepos } from '@/integrations/issues/githubRepos'
import type { GithubRepoSummary } from '@/integrations/issues/githubProvider'

// Purely the picker: what is selected and how it is stored belong to the parent,
// which owns both the fetch and the write. This decides what the search shows.
const props = defineProps<{
  repos: GithubRepoSummary[]
  selected: string[]
  loading: boolean
  /** already translated by the parent, which knows the provider's name */
  errorMessage: string | null
  /** why the last hand-typed repository was refused, if it was */
  addError: string | null
  /** a hand-typed repository is being checked against the token */
  checking: boolean
}>()

const emit = defineEmits<{
  toggle: [fullName: string]
  /** hand-typed, so the parent checks the token can see it before storing it */
  add: [fullName: string]
  retry: []
  close: []
}>()

const term = ref('')

const vFocus = { mounted: (el: HTMLInputElement) => el.focus() }

/**
 * Ranked, not merely filtered: with a few hundred repositories, "web" should put
 * `acme/web` above `acme/webhooks-legacy`, and the owner prefix should not have
 * to be typed. Everything happens on the list already in hand — the search never
 * goes back to GitHub, so it stays instant while typing.
 *
 * Exact beats prefix beats substring; -1 is "no match". The exact tier is what
 * makes "web" find `acme/web` first — `acme/webhooks-legacy` starts with it too,
 * so a prefix test alone would leave the answer to whichever GitHub sent first.
 * Array.sort is stable, so equal ranks keep GitHub's own order, which is most
 * recently updated first.
 */
function rank(fullName: string, needle: string): number {
  const name = fullName.toLowerCase()
  const withoutOwner = name.slice(name.indexOf('/') + 1)
  if (name === needle || withoutOwner === needle) return 0
  if (name.startsWith(needle) || withoutOwner.startsWith(needle)) return 1
  if (name.includes(needle)) return 2
  return -1
}

const visible = computed(() => {
  const needle = term.value.trim().toLowerCase()
  if (!needle) return props.repos
  return props.repos
    .map((repo) => ({ repo, rank: rank(repo.fullName, needle) }))
    .filter((hit) => hit.rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .map((hit) => hit.repo)
})

// The search box adds by hand too: a repository the token cannot list (a public
// one you have nothing to do with) is still a legitimate thing to track, and
// re-using this box avoids a second field that means almost the same.
const typed = computed(() => parseRepos(term.value).repos[0] ?? null)
const addable = computed(
  () =>
    typed.value !== null &&
    !props.selected.includes(typed.value) &&
    !visible.value.some((r) => r.fullName === typed.value),
)

const isSelected = (fullName: string): boolean => props.selected.includes(fullName)

function addTyped(): void {
  if (!typed.value) return
  // Deliberately not cleared here: the parent has to ask GitHub whether the
  // token can see it, and if the answer is no the box should still hold what
  // was typed so it can be corrected rather than retyped.
  emit('add', typed.value)
}
</script>

<template>
  <div
    class="overlay"
    data-test="repo-picker-overlay"
    @click.self="emit('close')"
    @keyup.escape="emit('close')"
  >
    <div class="dialog card stack" role="dialog" aria-modal="true" data-test="repo-picker">
      <header class="head">
        <h2>{{ $t('integrations.repositoriesChoose') }}</h2>
        <button
          type="button"
          class="icon"
          data-test="repo-picker-close"
          :title="$t('common.close')"
          :aria-label="$t('common.close')"
          @click="emit('close')"
        >
          <X :size="16" />
        </button>
      </header>

      <input
        v-model="term"
        v-focus
        type="search"
        autocomplete="off"
        spellcheck="false"
        data-test="repo-search"
        :placeholder="$t('integrations.repositoriesSearch')"
        :aria-label="$t('integrations.repositoriesSearch')"
      />

      <!-- Sits under the box that produced it, holding the text that was typed:
           the usual cause is a token that cannot reach this owner at all, which
           is invisible from the web UI where everything is accessible. -->
      <p v-if="addError" class="error" data-test="repo-add-error">{{ addError }}</p>

      <p v-if="errorMessage" class="error" data-test="repo-picker-error">
        {{ errorMessage }}
        <button type="button" class="ghost" data-test="repo-picker-retry" @click="emit('retry')">
          {{ $t('integrations.retry') }}
        </button>
      </p>
      <p v-else-if="loading" class="muted" data-test="repo-picker-loading">…</p>

      <ul v-else class="options" data-test="repo-options">
        <!-- typed something the token cannot list: offer it anyway -->
        <li v-if="addable">
          <button
            type="button"
            class="option"
            data-test="repo-add"
            :disabled="checking"
            @click="addTyped"
          >
            <Plus :size="14" />
            <span class="name">{{ $t('integrations.repositoriesAdd', { repo: typed }) }}</span>
          </button>
        </li>
        <li v-for="repo in visible" :key="repo.fullName">
          <button
            type="button"
            class="option"
            :class="{ on: isSelected(repo.fullName) }"
            :aria-pressed="isSelected(repo.fullName)"
            data-test="repo-option"
            @click="emit('toggle', repo.fullName)"
          >
            <Check v-if="isSelected(repo.fullName)" :size="14" />
            <span v-else class="tick-space" />
            <span class="name">{{ repo.fullName }}</span>
            <span v-if="repo.private" class="chip tag">{{ $t('integrations.private') }}</span>
          </button>
        </li>
        <li v-if="!visible.length && !addable" class="muted empty" data-test="repo-empty">
          {{
            repos.length ? $t('integrations.repositoriesNone') : $t('integrations.repositoriesAll')
          }}
        </li>
      </ul>

      <!-- Said up front, not only once something is missing: this list is what
           the *token* can reach, which is narrower than what the web UI shows,
           and there is no way to tell from in here which repositories are
           absent. -->
      <p class="muted hint" data-test="repo-picker-hint">
        {{ $t('integrations.repositoriesHint') }}
      </p>

      <!-- No OK/Cancel: every click is already stored, so closing is only ever
           closing. The count is here so that is obvious before leaving. -->
      <footer class="foot">
        <span class="muted" data-test="repo-picker-count">
          {{ $t('integrations.repositoriesSelected', { count: selected.length }) }}
        </span>
        <button type="button" data-test="repo-picker-done" @click="emit('close')">
          {{ $t('common.close') }}
        </button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 50;
}
.dialog {
  width: calc(100% - var(--space-8));
  max-width: 460px;
  /* the list scrolls inside; the dialog itself never outgrows the window */
  max-height: min(70vh, 560px);
}
.head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.head h2 {
  flex: 1 1 auto;
  margin: 0;
  font-size: 1rem;
}
.icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.options {
  flex: 1 1 auto;
  min-height: 0;
  list-style: none;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
}
/* full-width rows that shed the global button styling — this is a list, and it
   should read as one */
.option {
  width: 100%;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-weight: 400;
  text-align: left;
  cursor: pointer;
}
.option:hover {
  filter: none;
  background: var(--surface-hover);
}
.option.on {
  color: var(--primary);
}
/* keeps unselected names in line with the selected ones, which carry a tick */
.tick-space {
  display: inline-block;
  width: 14px;
}
.name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tag {
  flex: none;
  font-size: 0.72rem;
}
.empty {
  padding: var(--space-2) var(--space-3);
}
.hint {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.45;
}
.foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
.ghost {
  background: transparent;
  border-color: var(--border);
  color: var(--text-muted);
}
.error {
  margin: 0;
  color: var(--danger);
}
</style>
