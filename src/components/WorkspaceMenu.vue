<script setup lang="ts">
import {
  DropdownMenuItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from 'reka-ui'
import { Ellipsis } from '@lucide/vue'
import AppDropdownContent from '@/components/ui/AppDropdownContent.vue'

const props = defineProps<{ workspaceId: string; canMoveUp?: boolean; canMoveDown?: boolean }>()
const emit = defineEmits<{
  'add-project': []
  'add-client': []
  'move-up': []
  'move-down': []
}>()
</script>

<template>
  <div class="ws-menu">
    <DropdownMenuRoot :modal="false">
      <!-- .stop: the trigger sits in the workspace's row, which a click, Enter or
           Space would also pick and fold -->
      <DropdownMenuTrigger
        class="trigger"
        :data-test="`workspace-menu-${props.workspaceId}`"
        :title="$t('workspace.menu')"
        :aria-label="$t('workspace.menu')"
        @click.stop
        @keydown.enter.stop
        @keydown.space.stop
      >
        <Ellipsis :size="15" />
      </DropdownMenuTrigger>
      <AppDropdownContent class="ws-menu-list" data-test="ws-menu-list">
        <DropdownMenuItem
          class="app-menu-item"
          data-test="ws-menu-add-project"
          @select="emit('add-project')"
        >
          {{ $t('workspace.addProject') }}
        </DropdownMenuItem>
        <DropdownMenuItem
          class="app-menu-item"
          data-test="ws-menu-add-client"
          @select="emit('add-client')"
        >
          {{ $t('client.add') }}
        </DropdownMenuItem>
        <DropdownMenuSeparator class="app-menu-sep" />
        <DropdownMenuItem
          class="app-menu-item"
          data-test="ws-menu-move-up"
          :disabled="!canMoveUp"
          @select="emit('move-up')"
        >
          {{ $t('workspace.moveUp') }}
        </DropdownMenuItem>
        <DropdownMenuItem
          class="app-menu-item"
          data-test="ws-menu-move-down"
          :disabled="!canMoveDown"
          @select="emit('move-down')"
        >
          {{ $t('workspace.moveDown') }}
        </DropdownMenuItem>
        <DropdownMenuSeparator class="app-menu-sep" />
        <DropdownMenuItem as-child>
          <RouterLink
            :to="`/workspace/${props.workspaceId}/edit`"
            class="app-menu-item"
            data-test="ws-menu-settings"
          >
            {{ $t('workspace.settings') }}
          </RouterLink>
        </DropdownMenuItem>
        <!-- most people have one workspace, so making another lives here and in
             Settings → Workspaces, not as a button of its own in the sidebar -->
        <DropdownMenuItem as-child>
          <RouterLink to="/workspaces/new" class="app-menu-item" data-test="ws-menu-new-workspace">
            {{ $t('workspace.new') }}
          </RouterLink>
        </DropdownMenuItem>
      </AppDropdownContent>
    </DropdownMenuRoot>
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
.trigger[aria-expanded='true'] {
  background: var(--surface-hover);
  color: var(--text);
}
</style>

<style>
/* the sidebar's smaller type */
.app-menu.ws-menu-list {
  min-width: 170px;
  font-size: 0.82rem;
}
</style>
