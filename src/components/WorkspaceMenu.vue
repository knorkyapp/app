<script setup lang="ts">
import { ref } from 'vue'
import { Ellipsis } from '@lucide/vue'

const props = defineProps<{ workspaceId: string }>()
const emit = defineEmits<{ 'add-project': []; 'add-client': [] }>()

const open = ref(false)
const triggerEl = ref<HTMLButtonElement | null>(null)
const menuStyle = ref<{ top: string; left: string }>({ top: '0px', left: '0px' })

const ESTIMATED_MENU_HEIGHT = 165
const ESTIMATED_MENU_WIDTH = 220

function positionMenu() {
  if (!triggerEl.value) return
  const r = triggerEl.value.getBoundingClientRect()
  const openUpward = r.bottom + ESTIMATED_MENU_HEIGHT > window.innerHeight
  // Left-align the menu to the trigger (opens rightward), clamped to the viewport.
  // The trigger lives in the left sidebar, so right-aligning a menu wider than the
  // trigger's x-offset would run it off the left edge of the screen.
  const left = Math.max(8, Math.min(r.left, window.innerWidth - ESTIMATED_MENU_WIDTH - 8))
  menuStyle.value = {
    top: openUpward ? `${Math.max(4, r.top - ESTIMATED_MENU_HEIGHT - 4)}px` : `${r.bottom + 4}px`,
    left: `${left}px`,
  }
}

function onWindowChange() {
  close()
}

function toggle() {
  if (open.value) {
    close()
    return
  }
  positionMenu()
  open.value = true
  window.addEventListener('scroll', onWindowChange, true)
  window.addEventListener('resize', onWindowChange)
}
function close() {
  open.value = false
  window.removeEventListener('scroll', onWindowChange, true)
  window.removeEventListener('resize', onWindowChange)
}
function onAddProject() {
  emit('add-project')
  close()
}
function onAddClient() {
  emit('add-client')
  close()
}
</script>

<template>
  <div class="ws-menu" @keyup.escape="close">
    <button
      ref="triggerEl"
      type="button"
      class="trigger"
      :data-test="`workspace-menu-${props.workspaceId}`"
      :title="$t('workspace.menu')"
      aria-haspopup="menu"
      :aria-expanded="open"
      @click.stop="toggle"
    >
      <Ellipsis :size="15" />
    </button>

    <Teleport to="body">
      <div v-if="open" class="backdrop" @click.stop="close" />
      <ul v-if="open" class="dropdown" role="menu" :style="menuStyle">
        <li>
          <button
            type="button"
            class="item"
            data-test="ws-menu-add-project"
            @click.stop="onAddProject"
          >
            {{ $t('workspace.addProject') }}
          </button>
        </li>
        <li>
          <button
            type="button"
            class="item"
            data-test="ws-menu-add-client"
            @click.stop="onAddClient"
          >
            {{ $t('client.add') }}
          </button>
        </li>
        <li class="sep" role="separator" />
        <li>
          <RouterLink
            :to="`/workspace/${props.workspaceId}/edit`"
            class="item"
            data-test="ws-menu-settings"
            @click="close"
          >
            {{ $t('workspace.settings') }}
          </RouterLink>
        </li>
        <!-- most people have one workspace, so making another lives here and in
             Settings → Workspaces, not as a button of its own in the sidebar -->
        <li>
          <RouterLink
            to="/workspaces/new"
            class="item"
            data-test="ws-menu-new-workspace"
            @click="close"
          >
            {{ $t('workspace.new') }}
          </RouterLink>
        </li>
      </ul>
    </Teleport>
  </div>
</template>

<style scoped>
.ws-menu {
  position: relative;
  display: inline-flex;
}
.trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.trigger:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
}
.dropdown {
  position: fixed;
  z-index: 91;
  min-width: 170px;
  margin: 0;
  padding: var(--space-1);
  list-style: none;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  box-shadow: 0 8px 24px rgba(20, 30, 50, 0.18);
}
.item {
  display: block;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 0.82rem;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.item:hover {
  background: var(--surface-hover);
}
.sep {
  height: 1px;
  margin: var(--space-1) 0;
  background: var(--border);
}
</style>
