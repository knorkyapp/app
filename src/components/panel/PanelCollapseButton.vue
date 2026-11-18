<script setup lang="ts">
import { PanelRight } from '@lucide/vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The control that sends a full-width page back into the side panel. Shared by
// /report and /issues so both read as the same affordance, and shaped like the
// rail button it collapses *into* (RightBar's .rb-item) rather than like a
// bordered form button sitting next to a page title.
defineEmits<{ collapse: [] }>()
</script>

<template>
  <BaseButton
    variant="ghost"
    size="sm"
    icon
    class="panel-collapse"
    data-test="panel-collapse"
    :title="$t('panel.collapse')"
    :aria-label="$t('panel.collapse')"
    @click="$emit('collapse')"
  >
    <PanelRight :size="16" />
  </BaseButton>
</template>

<style scoped></style>
