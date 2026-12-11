<script setup lang="ts">
import GithubIntegration from '@/components/settings/integrations/GithubIntegration.vue'
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('integrations.github') }}</h2>
    <GithubIntegration />
  </section>
</template>
