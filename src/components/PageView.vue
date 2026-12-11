<script setup lang="ts">
import { computed, provide, reactive } from 'vue'
import { routeLocationKey, START_LOCATION, useRouter } from 'vue-router'
import type { RouteLocationNormalizedLoaded } from 'vue-router'
import { backgroundRoute } from '@/router/settingsModal'

// The page of the app. While the settings are open, their modal shows over the
// page the user came from (src/router/settingsModal.ts): this view keeps that
// page, and tells it, through useRoute(), that it is still at its own address.
// Without that, a page reading its parameters (a task's id) would read the
// settings address and lose its content behind the modal.
const router = useRouter()
const shown = computed(() => backgroundRoute(router))

const keys = Object.keys(START_LOCATION) as (keyof RouteLocationNormalizedLoaded)[]
const route = reactive(
  Object.fromEntries(keys.map((key) => [key, computed(() => shown.value[key])])),
) as unknown as RouteLocationNormalizedLoaded
provide(routeLocationKey, route)
</script>

<template>
  <RouterView :route="shown" />
</template>
