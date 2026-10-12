<script setup lang="ts">
// /settings has no content of its own — on a wide screen, send the user to the
// first section. On a phone /settings is the list of sections itself (see
// settings.vue), so it stays.
// A programmatic replace rather than definePage({ redirect }), because
// definePage needs unplugin-vue-router/client in tsconfig "types".
import { onBeforeMount } from 'vue'
import { useRouter } from 'vue-router'
import { DEFAULT_SETTINGS_PATH } from '@/settings/tree'
import { useIsPhone } from '@/composables/useIsPhone'

const router = useRouter()
const isPhone = useIsPhone()
onBeforeMount(() => {
  if (!isPhone.value) void router.replace(DEFAULT_SETTINGS_PATH)
})
</script>

<template>
  <span data-test="settings-redirect" />
</template>
