<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ArrowLeft } from '@lucide/vue'
import IssuesView from '@/components/issues/IssuesView.vue'
import PanelCollapseButton from '@/components/panel/PanelCollapseButton.vue'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { providePanelBack } from '@/panels/panelBack'
import { ISSUES_PANEL_ID } from '@/panels/registry'
import BaseButton from '@/components/ui/BaseButton.vue'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()

useBreadcrumbs(() => [{ label: t('issues.title') }])

// The same contract the side panel offers: content one level deep hands its way
// back to whatever frames it, and the frame draws it beside the title.
const back = providePanelBack()

// A single leading slash only: rejects both a relative value (no route to land
// on) and `//host/path`, which the browser treats as protocol-relative and
// would navigate off-app.
function isSafeFrom(value: string): boolean {
  return value.startsWith('/') && !value.startsWith('//')
}

// `?panelFrom=` is where the panel was opened from. Without it (a cold deep link
// to /issues), or with a stale or hand-edited value that fails the check above,
// fall back to Tasks rather than back(), which has nowhere to go.
function collapseToPanel(): void {
  const raw = route.query.panelFrom
  const from = typeof raw === 'string' && isSafeFrom(raw) ? raw : null
  void router.push(from ?? { path: '/', query: { panel: ISSUES_PANEL_ID } })
}
</script>

<template>
  <section class="page stack">
    <div class="head">
      <BaseButton
        v-if="back"
        variant="ghost"
        class="back"
        data-test="issues-back"
        :title="back.label"
        :aria-label="back.label"
        @click="back.go()"
      >
        <ArrowLeft :size="16" />
      </BaseButton>
      <h1>{{ $t('issues.title') }}</h1>
      <PanelCollapseButton data-test="issues-collapse" @collapse="collapseToPanel" />
    </div>

    <IssuesView />
  </section>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
.head h1 {
  margin: 0;
  margin-right: auto; /* keeps the collapse button on the far right */
}
.back {
  flex: none;
}
</style>
