<script setup lang="ts">
import { APP_NAME } from '@/config/app'
import wordmark from '@/assets/logo/wordmark.svg?raw'

// The logo with the name beside it. Inlined rather than an <img>: the name is
// drawn in currentColor, so it takes the theme's text colour — dark on a light
// theme, light on a dark one. Size it by height; the width follows.
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -- our own asset, not user content -->
  <span class="wordmark" role="img" :aria-label="APP_NAME" :title="APP_NAME" v-html="wordmark" />
</template>

<style scoped>
.wordmark {
  display: inline-flex;
  color: var(--text);
}
.wordmark :deep(svg) {
  display: block;
  height: 100%;
  width: auto;
}
.wordmark :deep(title) {
  display: none;
}
</style>
