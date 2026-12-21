<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  DropdownMenuItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from 'reka-ui'
import { Ellipsis } from '@lucide/vue'
import AppDropdownContent from '@/components/ui/AppDropdownContent.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import type { Client } from '@/domain/types'
import { isTauri } from '@/storage'
import { useClientsStore } from '@/stores/clients'
import { useViewStore } from '@/stores/view'
import { monthKeyOf } from '@/utils/workGoal'

// What can be done with the client the tasks page shows, right of its name.
// Invoices are made in the desktop app only, as on the reports page.
const props = defineProps<{ client: Client }>()
const emit = defineEmits<{ 'new-project': [] }>()
const router = useRouter()
const clients = useClientsStore()
const view = useViewStore()
const canInvoice = isTauri()
const asking = ref(false)

const thisMonth = () => monthKeyOf(new Date())

async function archive() {
  try {
    await clients.archive(props.client.id)
    view.selectClient(clients.items[0]?.id ?? null)
  } finally {
    asking.value = false // closed once done, as the project's menu does
  }
}
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger
      class="more-btn"
      data-test="client-menu"
      :title="$t('client.actionsFor', { name: client.name })"
      :aria-label="$t('client.actionsFor', { name: client.name })"
    >
      <Ellipsis :size="16" aria-hidden="true" />
    </DropdownMenuTrigger>
    <AppDropdownContent align="start" data-test="client-menu-list">
      <DropdownMenuItem
        class="app-menu-item"
        data-test="client-menu-settings"
        @select="router.push(`/client/${client.id}/edit`)"
      >
        {{ $t('client.settings') }}
      </DropdownMenuItem>
      <DropdownMenuItem
        class="app-menu-item"
        data-test="client-menu-new-project"
        @select="emit('new-project')"
      >
        {{ $t('tasks.newProject') }}
      </DropdownMenuItem>
      <DropdownMenuItem
        v-if="canInvoice"
        class="app-menu-item"
        data-test="client-menu-invoice"
        @select="router.push(`/invoice/${client.id}/${thisMonth()}`)"
      >
        {{ $t('invoice.createInvoice') }}
      </DropdownMenuItem>
      <DropdownMenuItem
        class="app-menu-item"
        data-test="client-menu-timesheet"
        @select="router.push(`/timesheet/${client.id}/${thisMonth()}`)"
      >
        {{ $t('timesheet.button') }}
      </DropdownMenuItem>
      <DropdownMenuSeparator class="app-menu-sep" />
      <DropdownMenuItem
        class="app-menu-item danger"
        data-test="client-menu-archive"
        @select="asking = true"
      >
        {{ $t('common.archive') }}
      </DropdownMenuItem>
    </AppDropdownContent>
  </DropdownMenuRoot>
  <ConfirmDialog
    v-if="asking"
    danger
    :title="$t('client.archiveConfirmTitle', { name: client.name })"
    :message="$t('client.archiveHint')"
    :confirm-label="$t('common.archive')"
    @confirm="archive"
    @cancel="asking = false"
  />
</template>

<style scoped src="./more-menu.css"></style>
