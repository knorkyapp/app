<script setup lang="ts">
// /settings has no content of its own — send the user to the first section.
// A programmatic replace rather than definePage({ redirect }), because
// definePage needs unplugin-vue-router/client in tsconfig "types".
import { onBeforeMount } from 'vue'
import { useRouter } from 'vue-router'
import { DEFAULT_SETTINGS_PATH } from '@/settings/tree'

const router = useRouter()
onBeforeMount(() => {
  void router.replace(DEFAULT_SETTINGS_PATH)
})
</script>

<template>
  <span data-test="settings-redirect" />
</template>
