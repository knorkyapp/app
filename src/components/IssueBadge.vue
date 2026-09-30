<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import { SOURCE_LOGOS } from '@/components/icons/sourceLogo'
import { issueLocation } from '@/panels/issueLocation'
import { isMiddleClick, openExternalFromEvent } from '@/utils/openExternal'
import type { TaskLink } from '@/storage/Repository'

// One chip: the provider's logo plus its issue identifier. Stateless apart from
// the router — every call site hands it a link it already has, so it stays safe
// to render inside a v-for.
const props = withDefaults(
  defineProps<{
    link: TaskLink
    /** Render as a plain chip instead of a link — for rows that own the click. */
    static?: boolean
  }>(),
  { static: false },
)

// Both are undefined when no router is installed (some component tests mount
// without one). Nothing here touches them until a click, which those tests
// never make — so rendering stays safe.
const router = useRouter()
const route = useRoute()

// A plain click opens the issue in the Issues panel; the href stays real so
// ctrl/cmd/middle-click and "copy link address" still reach the provider itself.
function open(event: MouseEvent): void {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    openExternalFromEvent(event, props.link.url)
    return
  }
  event.preventDefault()
  void router.push({
    query: issueLocation(route.query, props.link.source, props.link.externalId),
  })
}

// Middle-click is the other "open in a new tab" gesture, and the one that never
// reaches `click` at all — so it needs its own handler rather than a branch in
// the one above. The right button is left alone: that is the context menu.
function openAux(event: MouseEvent): void {
  if (!isMiddleClick(event)) return
  openExternalFromEvent(event, props.link.url)
}

const logo = SOURCE_LOGOS[props.link.source]
</script>

<template>
  <component
    :is="static ? 'span' : 'a'"
    class="chip issue-badge"
    data-test="task-link-badge"
    :href="static ? undefined : link.url"
    :target="static ? undefined : '_blank'"
    :rel="static ? undefined : 'noreferrer'"
    :title="$t('taskInfo.linkedIssue')"
    @click="static ? undefined : open($event)"
    @auxclick="static ? undefined : openAux($event)"
  >
    <component :is="logo" />
    <span class="ident">{{ link.identifier }}</span>
  </component>
</template>

<style scoped>
/* box, border and hover come from the global .chip primitive; only the
   identifier's own typography is local. Deliberately no align-self: in a
   centered row (the task card) it would top-align the chip — column parents
   set it themselves. */
.ident {
  font-variant-numeric: tabular-nums;
}
</style>
