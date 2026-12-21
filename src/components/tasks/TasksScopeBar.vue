<script setup lang="ts">
import { useRouter } from 'vue-router'
import { ChartColumn } from '@lucide/vue'
import StatsBar from '@/components/StatsBar.vue'
import { useViewStore } from '@/stores/view'
import { useTaskScope } from '@/composables/useTaskScope'
import type { DashboardStats } from '@/utils/clientStats'
import type { Project } from '@/domain/types'
import { scopeOfView, scopeToQuery } from '@/utils/reportScope'
import BaseButton from '@/components/ui/BaseButton.vue'
import ClientMenu from './ClientMenu.vue'
import ProjectMenu from './ProjectMenu.vue'

// The tasks page's header: who you are looking at (badge + name), the one
// number that qualifies it, and what you can do about it.
defineProps<{ stats: DashboardStats }>()
const emit = defineEmits<{
  'edit-project': [project: Project]
  'new-project': []
  'add-task': [projectId: string]
}>()
const router = useRouter()
const view = useViewStore()
const { selectedClient, looseProject, scopeHeading, scopeDot } = useTaskScope()

// the reports of what is open: this client on its open project tab, or a
// project without a client
function openReports() {
  router.push({ path: '/reports', query: scopeToQuery(scopeOfView(view)) })
}
</script>

<template>
  <header class="scopebar">
    <div class="scope-block" :class="{ 'no-dot': !scopeDot }">
      <span v-if="scopeDot" class="dot scope-dot" :style="{ background: scopeDot.color }">
        {{ scopeDot.glyph }}
      </span>
      <div class="scope-title">
        <h2 class="scope">
          <!-- the name is the shortest path to this client's reports; the
               button beside it keeps that destination visible for anyone who
               would never think to click a heading -->
          <a
            v-if="view.selectedClientId"
            class="scope-link"
            href="#"
            data-test="client-reports-link"
            @click.prevent="openReports"
          >
            {{ scopeHeading }}
          </a>
          <template v-else>{{ scopeHeading }}</template>
        </h2>
        <!-- what can be done with the client, or with a project without one -->
        <ClientMenu
          v-if="selectedClient"
          :client="selectedClient"
          @new-project="emit('new-project')"
        />
        <ProjectMenu
          v-else-if="looseProject"
          :project="looseProject"
          @edit="emit('edit-project', $event)"
          @add-task="emit('add-task', $event)"
        />
      </div>
      <StatsBar v-if="view.selectedClientId" class="scope-stats" :stats="stats" />
    </div>
    <div class="scopebar-actions">
      <BaseButton
        v-if="view.selectedClientId || looseProject"
        variant="plain"
        class="quiet action-btn"
        data-test="scope-reports"
        @click="openReports"
      >
        <ChartColumn :size="15" />
        {{ $t('nav.reports') }}
      </BaseButton>
    </div>
  </header>
</template>

<style scoped>
/* The page's title block, not a panel. It carries no surface, border or radius
   of its own — it is the top-level element, and boxing it would make it look
   nested inside something. Hierarchy comes from type size and whitespace. */
.scopebar {
  display: flex;
  /* the actions centre against the whole two-row block rather than hugging the
     title row, which is what keeps the header reading as one object */
  align-items: center;
  gap: var(--space-4);
  /* flush with the cards below; only the breathing room under it is padding */
  padding: 0 0 var(--space-1);
}
.scope-block {
  flex: 1;
  min-width: 0;
  display: grid;
  /* the badge column keeps the stats line indented under the name rather than
     under the badge, so the two rows read as one block */
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-areas: 'dot title' '. stats';
  align-items: center;
  column-gap: var(--space-2);
  row-gap: var(--space-1);
}
/* no entity to stand for (the "no client selected" placeholder): drop the badge
   column entirely, or its column-gap would indent the heading against nothing */
.scope-block.no-dot {
  grid-template-columns: minmax(0, 1fr);
  grid-template-areas: 'title' 'stats';
}
.scope-dot {
  grid-area: dot;
}
.scope-title {
  grid-area: title;
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}
.scope-stats {
  grid-area: stats;
}
/* the page title: sized and weighted like one, since no card frames it */
.scope {
  margin: 0;
  min-width: 0;
  font-size: 1.35rem;
  font-weight: 650;
  letter-spacing: -0.01em;
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.scope-link {
  /* a box of its own, cut off with the heading: a run of text past the
     heading's end would still lie under the menu button beside it */
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  color: inherit;
  text-decoration: none;
}
.scope-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
/* quiet: a real action that should not compete with the page primary one */
.quiet {
  background: transparent;
  border-color: transparent;
  color: var(--text-muted);
}
.quiet:hover {
  background: var(--surface-hover);
  color: var(--text);
  filter: none;
}
.scopebar-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.action-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  height: 34px;
  padding: 0 var(--space-3);
  font-size: 0.85rem;
}
</style>
