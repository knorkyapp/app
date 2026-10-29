<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import ReportView from '@/components/report/ReportView.vue'
import PanelCollapseButton from '@/components/panel/PanelCollapseButton.vue'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { useReportQuery } from '@/composables/useReportQuery'
import { useActiveSavedView } from '@/composables/useActiveSavedView'
import { useSavedViewsStore } from '@/stores/savedViews'
import { REPORT_PANEL_ID } from '@/panels/registry'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const savedViews = useSavedViewsStore()

// The report's state is the URL, so "which saved view am I in" is derivable
// here without the child telling us. Reading it from the same composable the
// switcher uses is what keeps the trail and the pill naming the same view.
const { state } = useReportQuery()
const activeView = useActiveSavedView(
  () => state.value,
  () => savedViews.items,
)

// Under Reports. A last crumb only when the report *is* a saved view: "Detailed
// report" then leads back to the unfiltered report, which is what dropping the
// view means.
useBreadcrumbs(() => {
  const reports = { label: t('nav.reports'), to: '/reports' }
  return activeView.value
    ? [
        reports,
        { label: t('report.title'), to: '/reports/detailed' },
        { label: activeView.value.name },
      ]
    : [reports, { label: t('report.title') }]
})

// A single leading slash only: rejects both a relative value (no route to land
// on) and `//host/path`, which the browser treats as protocol-relative and
// would navigate off-app. Same guard as the Issues page.
function isSafeFrom(value: string): boolean {
  return value.startsWith('/') && !value.startsWith('//')
}

// `?panelFrom=` is where the panel was opened from. Without it (a cold deep link
// to /report), or with a stale or hand-edited value that fails the check above,
// fall back to Tasks with the panel open.
//
// The rest of the query rides along either way: it *is* the report's state, so
// collapsing must not silently reset the range and filters back to defaults.
function collapseToPanel(): void {
  const raw = route.query.panelFrom
  const from = typeof raw === 'string' && isSafeFrom(raw) ? raw : null
  if (from) {
    void router.push(from)
    return
  }
  void router.push({
    path: '/',
    query: { ...route.query, panelFrom: undefined, panel: REPORT_PANEL_ID },
  })
}
</script>

<template>
  <section class="page stack">
    <div class="head">
      <h1>{{ $t('report.title') }}</h1>
      <PanelCollapseButton data-test="report-collapse" @collapse="collapseToPanel" />
    </div>

    <ReportView />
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
</style>
