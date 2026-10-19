<script setup lang="ts">
import { useFormat } from '@/composables/useFormat'
import type { ReportGroup } from '@/utils/report/types'

defineProps<{ groups: ReportGroup[]; depth?: number; label: (g: ReportGroup) => string }>()
const fmt = useFormat()
</script>

<template>
  <template v-for="group in groups" :key="group.key">
    <tr data-test="group-row" :style="{ '--depth': depth ?? 0 }">
      <td class="name">
        <span class="name-in">
          <span v-if="group.color" class="dot" :style="{ background: group.color }" />
          {{ label(group) }}
        </span>
      </td>
      <td class="num">{{ fmt.duration(group.ms) }}</td>
      <td class="num">{{ fmt.duration(group.billableMs) }}</td>
      <td class="num amounts">
        <span v-for="amount in group.amounts" :key="amount.currency">
          {{ fmt.money(amount.cents, amount.currency) }}
        </span>
      </td>
    </tr>
    <!-- self-recursion: a component can reference itself by name in its own template -->
    <ReportGroupTable
      v-if="group.children.length"
      :groups="group.children"
      :depth="(depth ?? 0) + 1"
      :label="label"
    />
  </template>
</template>

<style scoped>
.name {
  /* one level deeper per nested group, so parent and child columns stay aligned
     without nesting a table inside a table */
  padding-left: calc(var(--depth) * 1rem);
}
/* the flex row lives inside the cell: a flex <td> stops being a table cell,
   and its row's line and height come apart from the others */
.name-in {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex: none;
}
.num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
/* a group can span currencies: one amount per line rather than run together */
.amounts span {
  display: block;
}
</style>
