<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import NotesView from '@/components/notes/NotesView.vue'

// Notes at the content's full width: where the side panel's "full screen"
// button goes, and where the "New note" command opens its dialog.
const { t } = useI18n()
useBreadcrumbs(() => [{ label: t('notes.title') }])
</script>

<template>
  <section class="page stack notes-page">
    <h1>{{ $t('notes.title') }}</h1>
    <NotesView />
  </section>
</template>

<style scoped>
h1 {
  margin: 0;
}
</style>
