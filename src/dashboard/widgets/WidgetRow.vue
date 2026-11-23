<template>
  <div class="widget-row"><slot /></div>
</template>

<style scoped>
.widget-row {
  display: grid;
  grid-auto-columns: minmax(0, 1fr);
  grid-auto-flow: column;
  gap: var(--space-4);
}
/* a phone stacks what a wide window places side by side */
@media (max-width: 560px) {
  .widget-row {
    grid-auto-flow: row;
  }
}
</style>
