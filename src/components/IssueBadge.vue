<script setup lang="ts">
import { computed } from 'vue'
import { GitPullRequest } from '@lucide/vue'
import { useRoute, useRouter } from 'vue-router'
import { SOURCE_LOGOS } from '@/components/icons/sourceLogo'
import { issueLocation } from '@/panels/issueLocation'
import { isMiddleClick, openExternalFromEvent } from '@/utils/openExternal'
import { isHttpsUrl } from '@/utils/httpsUrl'
import type { TaskLink } from '@/storage/Repository'
import IssueStatusIcon from '@/components/IssueStatusIcon.vue'
import { useIssueStateLabel } from '@/composables/useIssueStateLabel'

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

// Only the tracker's own id is known yet (a link imported from a backup):
// nothing to open or show but the provider, until it is connected.
// A stored address that is not https (only a damaged or crafted backup holds
// one) counts as unknown too: it never becomes an href or gets opened.
const url = computed(() => (isHttpsUrl(props.link.url) ? props.link.url : null))
const pending = computed(() => url.value === null || props.link.identifier === null)

// A plain click opens the issue in the Issues panel; the href stays real so
// ctrl/cmd/middle-click and "copy link address" still reach the provider itself.
function open(event: MouseEvent): void {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    if (url.value) openExternalFromEvent(event, url.value)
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
  if (!isMiddleClick(event) || !url.value) return
  openExternalFromEvent(event, url.value)
}

const logo = SOURCE_LOGOS[props.link.source]

// A GitHub pull request shares its issues' numbers and logo; its page is the
// one place a stored link says which it is.
const isPull = computed(() => /\/pull\/\d+/.test(props.link.url ?? ''))

// The tracker's state, once a status sync has read it (useIssueStatusSync).
const stateLabel = useIssueStateLabel()
const statusText = computed(() =>
  stateLabel(props.link.source, props.link.statusName, props.link.status),
)
</script>

<template>
  <component
    :is="static || pending ? 'span' : 'a'"
    class="chip issue-badge"
    :class="{ pending }"
    data-test="task-link-badge"
    :href="static || pending ? undefined : (url ?? undefined)"
    :target="static || pending ? undefined : '_blank'"
    :rel="static || pending ? undefined : 'noreferrer'"
    :title="
      pending
        ? $t('taskInfo.linkedIssuePendingHint')
        : statusText
          ? $t('taskInfo.linkedIssueStatus', { status: statusText })
          : $t('taskInfo.linkedIssue')
    "
    @click="static || pending ? undefined : open($event)"
    @auxclick="static || pending ? undefined : openAux($event)"
  >
    <component :is="logo" />
    <GitPullRequest
      v-if="isPull"
      :size="12"
      role="img"
      :aria-label="$t('taskInfo.pullRequest')"
      data-test="issue-badge-pull"
    />
    <span class="ident">{{ pending ? $t('taskInfo.linkedIssuePending') : link.identifier }}</span>
    <IssueStatusIcon v-if="link.status" :status="link.status" />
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
/* details not fetched yet: quieter, and not a link */
.issue-badge.pending .ident {
  font-style: italic;
  color: var(--text-muted);
}
</style>
