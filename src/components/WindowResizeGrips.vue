<script setup lang="ts">
import { useWindowControls } from '@/composables/useWindowControls'

// The borderless desktop window has no frame to drag: these edge and corner
// grips resize it. Nothing renders in a browser.
const { desktop, startResize } = useWindowControls()
</script>

<template>
  <template v-if="desktop">
    <!-- eslint-disable vuejs-accessibility/no-static-element-interactions -- edge grips are a mouse route; on Windows the OS window menu (Alt+Space) and snap keys resize by keyboard -->
    <div class="rz rz-n" @mousedown="startResize('North')" />
    <div class="rz rz-s" @mousedown="startResize('South')" />
    <div class="rz rz-e" @mousedown="startResize('East')" />
    <div class="rz rz-w" @mousedown="startResize('West')" />
    <div class="rz rz-ne" @mousedown="startResize('NorthEast')" />
    <div class="rz rz-nw" @mousedown="startResize('NorthWest')" />
    <div class="rz rz-se" @mousedown="startResize('SouthEast')" />
    <div class="rz rz-sw" @mousedown="startResize('SouthWest')" />
    <!-- eslint-enable vuejs-accessibility/no-static-element-interactions -->
  </template>
</template>

<style scoped>
.rz {
  position: fixed;
  z-index: 40;
}
.rz-n,
.rz-s {
  left: 0;
  right: 0;
  height: 5px;
  cursor: ns-resize;
}
.rz-n {
  top: 0;
}
.rz-s {
  bottom: 0;
}
.rz-e,
.rz-w {
  top: 0;
  bottom: 0;
  width: 5px;
  cursor: ew-resize;
}
.rz-e {
  right: 0;
}
.rz-w {
  left: 0;
}
.rz-ne,
.rz-nw,
.rz-se,
.rz-sw {
  width: 10px;
  height: 10px;
}
.rz-ne {
  top: 0;
  right: 0;
  cursor: nesw-resize;
}
.rz-nw {
  top: 0;
  left: 0;
  cursor: nwse-resize;
}
.rz-se {
  bottom: 0;
  right: 0;
  cursor: nwse-resize;
}
.rz-sw {
  bottom: 0;
  left: 0;
  cursor: nesw-resize;
}
</style>
