<script setup lang="ts">
// The app's two live regions, mounted once and always: a region that appears
// together with its text is often not read. `announce()` fills them.
import { announcements } from '@/a11y/announcer'
</script>

<template>
  <div class="live-announcer">
    <div role="status" aria-live="polite" aria-atomic="true" data-test="announce-polite">
      {{ announcements.polite }}
    </div>
    <div role="alert" aria-live="assertive" aria-atomic="true" data-test="announce-assertive">
      {{ announcements.assertive }}
    </div>
  </div>
</template>

<style scoped>
/* heard, not seen */
.live-announcer {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
