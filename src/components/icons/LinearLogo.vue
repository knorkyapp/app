<script setup lang="ts">
// Linear's brand mark. Not a Lucide icon — @lucide/vue carries no brand logos,
// so the path is inlined here (source: simple-icons, CC0). `currentColor` lets
// the badge tint it like any other glyph rather than forcing Linear's purple
// onto a surface that may be light or dark.
withDefaults(defineProps<{ size?: number }>(), { size: 13 })
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    focusable="false"
    data-test="linear-logo"
  >
    <path
      d="M2.886 4.18A11.982 11.982 0 0 1 11.99 0C18.624 0 24 5.376 24 12.01c0 3.64-1.62 6.903-4.18 9.104L2.886 4.18ZM1.372 6.31l16.318 16.318c-.734.325-1.507.578-2.31.75L.622 8.62c.172-.803.425-1.576.75-2.31Zm-1.334 5.36 12.293 12.292c-.685-.041-1.35-.152-2.01-.32L.358 13.68c-.168-.66-.279-1.325-.32-2.01Zm.75 5.588 5.954 5.954a12.02 12.02 0 0 1-5.954-5.954Z"
    />
  </svg>
</template>
