<script setup lang="ts">
// The first tab stop of the shell: hidden until it has focus, then a jump past
// the title bar and sidebar. It is a real link to #main for assistive tech, but
// the click is handled here: the desktop app routes by hash (`#/tasks`), so
// following `#main` would navigate the router away.
function skip(event: Event) {
  event.preventDefault()
  // The tasks page's list holds one tab stop (the card with tabindex 0); land there.
  const target =
    document.querySelector<HTMLElement>('#main li[data-task-card][tabindex="0"]') ??
    document.getElementById('main')
  target?.focus()
}
</script>

<template>
  <a class="skip-link" href="#main" data-test="skip-link" @click="skip">{{
    $t('a11y.skipToContent')
  }}</a>
</template>

<style scoped>
.skip-link {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 1000;
  /* visually hidden until focused; clip keeps it out of sight but still tabbable */
  clip-path: inset(50%);
  width: 1px;
  height: 1px;
  overflow: hidden;
  white-space: nowrap;
}
.skip-link:focus {
  clip-path: none;
  width: auto;
  height: auto;
  overflow: visible;
  margin: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--primary);
  color: var(--on-primary);
  border-radius: var(--radius-sm);
  outline: 2px solid var(--text);
  outline-offset: 2px;
  text-decoration: none;
}
</style>
