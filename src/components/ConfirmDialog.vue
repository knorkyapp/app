<script setup lang="ts">
import { ref } from 'vue'
import AppAlertDialog from '@/components/ui/AppAlertDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{
  title: string
  message: string
  confirmLabel: string
  cancelLabel?: string
  /** For what cannot be undone: a red button, and the focus on Cancel, so
   *  an Enter pressed out of habit does not do it. */
  danger?: boolean
}>()
const emit = defineEmits<{ confirm: []; cancel: [] }>()

const okBtn = ref<InstanceType<typeof BaseButton> | null>(null)
const cancelBtn = ref<InstanceType<typeof BaseButton> | null>(null)
const safeButton = () => (props.danger ? cancelBtn : okBtn).value
</script>

<template>
  <AppAlertDialog
    :title="title"
    :description="message"
    :initial-focus="safeButton"
    overlay-test="confirm-overlay"
    data-test="confirm-dialog"
    @cancel="emit('cancel')"
  >
    <template #actions>
      <BaseButton ref="cancelBtn" data-test="confirm-cancel" @click="emit('cancel')">
        {{ cancelLabel ?? $t('common.cancel') }}
      </BaseButton>
      <BaseButton
        ref="okBtn"
        :variant="danger ? 'danger' : 'primary'"
        data-test="confirm-ok"
        @click="emit('confirm')"
      >
        {{ confirmLabel }}
      </BaseButton>
    </template>
  </AppAlertDialog>
</template>
