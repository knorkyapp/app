<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChevronRight } from '@lucide/vue'
import { SETTINGS_TREE, nodeAvailable, trailForPath, type SettingNode } from '@/settings/tree'
import { useSettingsSearch } from '@/composables/useSettingsSearch'
import { isTauri } from '@/storage'
import BaseButton from '@/components/ui/BaseButton.vue'

const route = useRoute()
const router = useRouter()
const { results, active } = useSettingsSearch()

const PARENT_IDS = SETTINGS_TREE.filter((n) => n.children?.length).map((n) => n.id)

/** Ids of the nodes above `path` — the branch that must be open to reveal it. */
const ancestorsOf = (path: string) =>
  trailForPath(path)
    .slice(0, -1)
    .map((n) => n.id)

// parents start collapsed, except the branch holding the current section — a
// deep link to a child would otherwise land on a node nobody can see.
// A filtered tree ignores this entirely and expands everything.
const collapsed = ref(new Set(PARENT_IDS))
ancestorsOf(route.path).forEach((id) => collapsed.value.delete(id))

// same guarantee for later navigation (deep links, back/forward)
watch(
  () => route.path,
  (path) => {
    const reveal = ancestorsOf(path).filter((id) => collapsed.value.has(id))
    if (!reveal.length) return
    const next = new Set(collapsed.value)
    reveal.forEach((id) => next.delete(id))
    collapsed.value = next
  },
)

// desktop-only nodes (e.g. Lexware, whose key needs the OS credential store)
// don't work on web — same threshold as the sidebar's isTauri()-gated Issues
// link, not a hard route guard. Nodes behind a feature switch wait for it.
const desktop = isTauri()
const visible = (node: SettingNode) => nodeAvailable(node, desktop)

function matches(node: SettingNode): boolean {
  if (!visible(node)) return false
  if (!active.value) return true
  if (results.value.sections.has(node.id)) return true
  return (node.children ?? []).some(matches)
}

const roots = computed(() => SETTINGS_TREE.filter(matches))
const childrenOf = (node: SettingNode) => (node.children ?? []).filter(matches)
const isExpanded = (node: SettingNode) => active.value || !collapsed.value.has(node.id)
const isActive = (node: SettingNode) => route.path === node.path
const isEmpty = computed(() => active.value && roots.value.length === 0)

function toggle(node: SettingNode) {
  // immutable update so the computed above re-evaluates
  const next = new Set(collapsed.value)
  if (next.has(node.id)) next.delete(node.id)
  else next.add(node.id)
  collapsed.value = next
}

function go(node: SettingNode) {
  if (route.path !== node.path) void router.push(node.path)
}

/** Visible nodes in render order — the axis arrow-key navigation moves along. */
const flat = computed(() =>
  roots.value.flatMap((n) => [n, ...(isExpanded(n) ? childrenOf(n) : [])]),
)

const buttons = ref<HTMLButtonElement[]>([])
function registerButton(el: unknown, index: number) {
  if (el instanceof HTMLButtonElement) buttons.value[index] = el
}

function onKeydown(event: KeyboardEvent, node: SettingNode, index: number) {
  const step = (delta: number) => {
    event.preventDefault()
    buttons.value[index + delta]?.focus()
  }
  if (event.key === 'ArrowDown') return step(1)
  if (event.key === 'ArrowUp') return step(-1)
  if (event.key === 'ArrowRight' && node.children?.length && !isExpanded(node)) {
    event.preventDefault()
    return toggle(node)
  }
  if (event.key === 'ArrowLeft' && node.children?.length && isExpanded(node)) {
    event.preventDefault()
    return toggle(node)
  }
}
</script>

<template>
  <nav class="tree" :aria-label="$t('settings.title')" data-test="settings-tree">
    <ul class="level" role="tree">
      <li v-for="node in roots" :key="node.id" role="none">
        <div class="node-line">
          <!-- for the pointer only: the item beside it carries the state, and
               ArrowRight/ArrowLeft on it fold the branch. A button of its own
               in the tree would be a stop that is no item of it. A press never
               focuses it: focus on a hidden element would be lost to a reader. -->
          <BaseButton
            v-if="node.children?.length"
            variant="plain"
            class="twisty"
            tabindex="-1"
            aria-hidden="true"
            data-test="tree-toggle"
            :data-toggle="node.id"
            :disabled="active"
            @mousedown.prevent
            @click="toggle(node)"
          >
            <ChevronRight :size="14" :class="{ open: isExpanded(node) }" />
          </BaseButton>
          <span v-else class="twisty-spacer" aria-hidden="true" />
          <BaseButton
            :ref="(el) => registerButton(el, flat.indexOf(node))"
            variant="plain"
            class="node"
            :class="{ active: isActive(node) }"
            role="treeitem"
            :aria-selected="isActive(node)"
            :aria-expanded="node.children?.length ? isExpanded(node) : undefined"
            data-test="tree-node"
            :data-node="node.id"
            @click="go(node)"
            @keydown="onKeydown($event, node, flat.indexOf(node))"
          >
            {{ $t(node.labelKey) }}
          </BaseButton>
        </div>

        <ul v-if="isExpanded(node)" class="level children" role="group">
          <li v-for="child in childrenOf(node)" :key="child.id" role="none">
            <div class="node-line">
              <span class="twisty-spacer" aria-hidden="true" />
              <BaseButton
                :ref="(el) => registerButton(el, flat.indexOf(child))"
                variant="plain"
                class="node"
                :class="{ active: isActive(child) }"
                role="treeitem"
                :aria-selected="isActive(child)"
                data-test="tree-node"
                :data-node="child.id"
                @click="go(child)"
                @keydown="onKeydown($event, child, flat.indexOf(child))"
              >
                {{ $t(child.labelKey) }}
              </BaseButton>
            </div>
          </li>
        </ul>
      </li>
    </ul>

    <p v-if="isEmpty" class="empty muted" data-test="tree-empty">
      {{ $t('settings.search.noResults') }}
    </p>
  </nav>
</template>

<style scoped>
.level {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.children {
  padding-left: var(--space-4);
}
.node-line {
  display: flex;
  align-items: center;
  gap: 2px;
}
.twisty,
.twisty-spacer {
  flex: 0 0 auto;
  width: 18px;
  height: 18px;
}
.twisty {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.twisty:disabled {
  cursor: default;
  opacity: 0.4;
}
.twisty svg {
  transition: transform 0.12s ease;
}
.twisty svg.open {
  transform: rotate(90deg);
}
@media (prefers-reduced-motion: reduce) {
  .twisty svg {
    transition: none;
  }
}
.node {
  flex: 1 1 auto;
  min-width: 0;
  text-align: left;
  padding: var(--space-1) var(--space-2);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.node:hover {
  background: var(--surface-hover);
}
.node.active {
  background: var(--primary-soft);
  font-weight: 600;
}
.empty {
  margin: var(--space-3) var(--space-2) 0;
  font-size: 0.85rem;
}

/* Phone (PHONE_MAX_WIDTH): the tree is the whole settings screen there, tapped
   with a finger, so each row and twisty is a full touch target. */
@media (max-width: 640px) {
  .twisty,
  .twisty-spacer {
    width: 32px;
    height: 44px;
  }
  .node {
    min-height: 44px;
  }
}
</style>
