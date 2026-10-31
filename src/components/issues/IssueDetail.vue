<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { ExternalLink, GitPullRequest } from '@lucide/vue'
import { SOURCE_LOGOS } from '@/components/icons/sourceLogo'
import { openExternal } from '@/utils/openExternal'
import { formatDate } from '@/utils/datetime'
import { useSettingsStore } from '@/stores/settings'
import { SOURCE_NAME, type IssueDetail } from '@/integrations/issues/types'
import { useIssueStateLabel } from '@/composables/useIssueStateLabel'

// Loaded on demand: the markdown parser is the heaviest thing the app depends
// on, and most sessions never open an issue at all — let alone one with a
// description. Keeping it out of the entry chunk costs nothing here.
const MarkdownView = defineAsyncComponent(() => import('@/components/MarkdownView.vue'))

// Presentation only, apart from the link out: what you can *do* with an issue
// needs the project to add it into, whether a task already tracks it, and
// whether an Add is in flight — all of which live in IssuesView, which draws
// those controls above this. Where the issue *lives* is the issue's own fact,
// so that link belongs on the line naming it.
const props = defineProps<{ detail: IssueDetail }>()

const settings = useSettingsStore()
const stateLabel = useIssueStateLabel()
const stateText = computed(() =>
  stateLabel(props.detail.source, props.detail.stateName, props.detail.status),
)

const logo = computed(() => SOURCE_LOGOS[props.detail.source])
const sourceName = computed(() => SOURCE_NAME[props.detail.source])
// The same slot means different things per source — Linear's team, GitHub's
// repository — so the label follows the source rather than the field name.
const ownerLabelKey = computed(() =>
  props.detail.source === 'github' ? 'issues.repository' : 'issues.team',
)
</script>

<template>
  <article class="detail stack" data-test="issue-detail">
    <div class="ident-line">
      <component :is="logo" :size="13" />
      <span class="ident" data-test="detail-identifier">{{ detail.identifier }}</span>
      <span v-if="detail.kind === 'pull'" class="chip kind" data-test="detail-kind-pull">
        <GitPullRequest :size="12" />
        {{ $t('issues.pullRequest') }}
      </span>
      <span v-if="stateText" class="chip" data-test="detail-state">
        {{ stateText }}
      </span>

      <!-- href kept real so "copy link address" still works; the click is taken
           over because the desktop webview would otherwise swallow it entirely. -->
      <a
        class="open-link"
        data-test="detail-open-source"
        target="_blank"
        rel="noreferrer"
        :href="detail.url"
        @click.prevent="openExternal(detail.url)"
      >
        <ExternalLink :size="13" />
        {{ $t('issues.openIn', { name: sourceName }) }}
      </a>
    </div>

    <h3 class="title" data-test="detail-title">{{ detail.title }}</h3>

    <dl class="meta">
      <template v-if="detail.assigneeName">
        <dt>{{ $t('issues.assignee') }}</dt>
        <dd data-test="detail-assignee">{{ detail.assigneeName }}</dd>
      </template>
      <template v-if="detail.teamName">
        <dt>{{ $t(ownerLabelKey) }}</dt>
        <dd data-test="detail-team">{{ detail.teamName }}</dd>
      </template>
      <template v-if="detail.priorityLabel">
        <dt>{{ $t('issues.priority') }}</dt>
        <dd data-test="detail-priority">{{ detail.priorityLabel }}</dd>
      </template>
      <template v-if="detail.updatedAt">
        <dt>{{ $t('issues.updated') }}</dt>
        <dd data-test="detail-updated">
          {{ formatDate(detail.updatedAt, settings.dateFormat, settings.locale) }}
        </dd>
      </template>
    </dl>

    <div v-if="detail.labels.length" class="labels" data-test="detail-labels">
      <span v-for="label in detail.labels" :key="label" class="chip">{{ label }}</span>
    </div>

    <!-- Both providers store descriptions as markdown, and both let anyone who
         can file an issue write it — so it is parsed and rendered as vnodes
         under an allow-list rather than handed to v-html. See utils/markdown. -->
    <MarkdownView
      v-if="detail.description"
      class="description"
      data-test="detail-description"
      :source="detail.description"
    />
    <p v-else class="muted" data-test="detail-no-description">
      {{ $t('issues.noDescription') }}
    </p>
  </article>
</template>

<style scoped>
.detail {
  gap: var(--space-3);
}
/* The line that names the issue also carries the way to its source, pushed to
   the far end. It wraps rather than overflowing: at the panel's 280px minimum
   an identifier, a state and a link do not fit on one line, and the link keeps
   its right edge on whichever line it lands on. */
.ident-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  color: var(--text-muted);
}
.open-link {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-size: 0.8rem;
  white-space: nowrap;
  color: var(--text-muted);
  text-decoration: none;
}
.open-link:hover {
  color: var(--text);
  text-decoration: underline;
}
.ident {
  font-variant-numeric: tabular-nums;
  font-size: 0.8rem;
}
/* the global .chip is not a flex box; this one holds a glyph beside its text */
.kind {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
}
.title {
  margin: 0;
  font-size: 1rem;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.meta {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: var(--space-1) var(--space-3);
  margin: 0;
  font-size: 0.85rem;
}
.meta dt {
  color: var(--text-muted);
}
.meta dd {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
}
.labels {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}
/* the description is the one long field; its typography lives in MarkdownView,
   so all that is left here is to stop it stretching the panel */
.description {
  min-width: 0;
}
</style>
