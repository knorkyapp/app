<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Download } from '@lucide/vue'
import { GROUP_DIMENSIONS } from '@/domain/types'
import type { DateRange, GroupDimension } from '@/domain/types'
import { RANGE_PRESETS, presetRange } from '@/composables/useReportQuery'
import type { RangePreset, ReportMode } from '@/composables/useReportQuery'
import { localDateStartToIso } from '@/utils/datetime'
import { useFormat } from '@/composables/useFormat'
import { clockNow } from '@/utils/clock'
import BaseButton from '@/components/ui/BaseButton.vue'

// Controlled: range / dimensions / mode are owned by the page (and, through it,
// the URL). This component only ever proposes replacements via emit — it never
// writes back into a prop.
const props = defineProps<{
  range: DateRange
  dimensions: GroupDimension[]
  mode: ReportMode
}>()
const emit = defineEmits<{
  'update:range': [DateRange]
  'update:dimensions': [GroupDimension[]]
  'update:mode': [ReportMode]
  export: []
}>()

const fmt = useFormat()

// ---- range presets ----

// The custom picker is a manual choice, not something derivable from the range
// prop alone (a hand-picked range can coincidentally match no preset — or, once
// selected, the page hasn't round-tripped the new range back yet). Once picked,
// stay on "custom" until another preset is chosen explicitly.
const manualCustom = ref(false)
const invalid = ref(false)

const matchedPreset = computed<RangePreset | null>(() => {
  const now = new Date(clockNow())
  return (
    RANGE_PRESETS.find((p) => {
      if (p === 'custom') return false
      const r = presetRange(p, now, fmt.weekStart.value)
      return r.from === props.range.from && r.to === props.range.to
    }) ?? null
  )
})

const activePreset = computed<RangePreset>(
  () => (manualCustom.value ? 'custom' : matchedPreset.value) ?? 'custom',
)

function toDateInput(iso: string): string {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// `range.to` is the exclusive upper bound everywhere in the domain, but the
// "To" field is a day picker: it must show the last *included* day, one
// before the exclusive boundary, or a report ending 31 August would show
// 1 September with no way to decode it.
function toDateInputInclusiveEnd(iso: string): string {
  const d = new Date(iso)
  d.setDate(d.getDate() - 1)
  return toDateInput(d.toISOString())
}

const customFrom = ref(toDateInput(props.range.from))
const customTo = ref(toDateInputInclusiveEnd(props.range.to))

// Resync the drafts whenever the range prop's actual values change (e.g. the
// URL was applied elsewhere, or our own valid edit round-tripped back in).
// Watching by value rather than by the `range` object's identity matters: the
// page passes a fresh `{ from, to }` literal on every render, so watching the
// object itself would resync — and discard whatever the user is mid-typing —
// on any unrelated re-render (entries arriving, `loading` flipping, a filter
// chip changing).
//
// This must be the multi-source array-of-getters form — `watch([a, b], cb)`
// — not a single getter returning an array (`watch(() => [a, b], cb)`).
// Vue compares each source in the array individually by value; a single
// getter returns a brand-new array on every run, which always compares unequal
// by reference and would fire on every re-render, whether or not `from`/`to`
// changed.
watch([() => props.range.from, () => props.range.to], ([from, to]) => {
  customFrom.value = toDateInput(from)
  customTo.value = toDateInputInclusiveEnd(to)
})

function onPresetChange(e: Event) {
  const value = (e.target as HTMLSelectElement).value as RangePreset
  if (value === 'custom') {
    manualCustom.value = true
    invalid.value = false
    return
  }
  manualCustom.value = false
  invalid.value = false
  emit('update:range', presetRange(value, new Date(clockNow()), fmt.weekStart.value))
}

// The "To" field holds the last *included* day, not the exclusive boundary
// (see toDateInputInclusiveEnd above), so picking the same day for both
// fields is a valid one-day range, not a zero-length one — the guard rejects
// only an actually reversed pair (`to` before `from`).
function onCustomChange() {
  if (!customFrom.value || !customTo.value) {
    invalid.value = true
    return
  }
  const from = localDateStartToIso(customFrom.value)
  const toStart = localDateStartToIso(customTo.value) // start of the last included day
  if (toStart < from) {
    invalid.value = true
    return
  }
  invalid.value = false
  const to = new Date(toStart)
  to.setDate(to.getDate() + 1) // exclusive end: one day past the last included day
  emit('update:range', { from, to: to.toISOString() })
}

// ---- grouping ----

const primary = computed<GroupDimension>(() => props.dimensions[0] ?? 'client')
const secondary = computed<GroupDimension | ''>(() => props.dimensions[1] ?? '')
const secondaryOptions = computed(() => GROUP_DIMENSIONS.filter((d) => d !== primary.value))

function onPrimaryChange(e: Event) {
  const value = (e.target as HTMLSelectElement).value as GroupDimension
  const next: GroupDimension[] =
    secondary.value && secondary.value !== value ? [value, secondary.value] : [value]
  emit('update:dimensions', next)
}
function onSecondaryChange(e: Event) {
  const value = (e.target as HTMLSelectElement).value
  emit('update:dimensions', value ? [primary.value, value as GroupDimension] : [primary.value])
}

// ---- mode ----

function setMode(mode: ReportMode) {
  emit('update:mode', mode)
}
</script>

<template>
  <div class="toolbar card">
    <div class="toolbar-row">
      <label class="field">
        <span class="field-label">{{ $t('report.range') }}</span>
        <select data-test="range-preset" :value="activePreset" @change="onPresetChange">
          <option v-for="p in RANGE_PRESETS" :key="p" :value="p">
            {{ $t(`report.presets.${p}`) }}
          </option>
        </select>
      </label>

      <template v-if="activePreset === 'custom'">
        <label class="field">
          <span class="field-label">{{ $t('history.from') }}</span>
          <input
            v-model="customFrom"
            type="date"
            data-test="range-from"
            :aria-invalid="invalid"
            @change="onCustomChange"
          />
        </label>
        <label class="field">
          <span class="field-label">{{ $t('history.to') }}</span>
          <input
            v-model="customTo"
            type="date"
            data-test="range-to"
            :aria-invalid="invalid"
            @change="onCustomChange"
          />
        </label>
      </template>
    </div>

    <p v-if="invalid" class="muted error" data-test="range-invalid">
      {{ $t('report.invalidRange') }}
    </p>

    <div class="toolbar-row">
      <label class="field">
        <span class="field-label">{{ $t('report.groupBy') }}</span>
        <select data-test="group-1" :value="primary" @change="onPrimaryChange">
          <option v-for="d in GROUP_DIMENSIONS" :key="d" :value="d">
            {{ $t(`report.dimension.${d}`) }}
          </option>
        </select>
      </label>
      <label class="field">
        <span class="field-label">{{ $t('report.thenBy') }}</span>
        <select data-test="group-2" :value="secondary" @change="onSecondaryChange">
          <option value="">—</option>
          <option v-for="d in secondaryOptions" :key="d" :value="d">
            {{ $t(`report.dimension.${d}`) }}
          </option>
        </select>
      </label>

      <div class="mode-toggle" role="group">
        <BaseButton
          variant="plain"
          class="mode-btn"
          :class="{ active: mode === 'overview' }"
          data-test="mode-overview"
          @click="setMode('overview')"
        >
          {{ $t('report.overview') }}
        </BaseButton>
        <BaseButton
          variant="plain"
          class="mode-btn"
          :class="{ active: mode === 'detailed' }"
          data-test="mode-detailed"
          @click="setMode('detailed')"
        >
          {{ $t('report.detailed') }}
        </BaseButton>
      </div>

      <BaseButton
        variant="outline"
        class="export-btn"
        data-test="report-export"
        @click="emit('export')"
      >
        <Download :size="15" />
        {{ $t('report.export') }}
      </BaseButton>
    </div>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.toolbar-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-3);
}
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: 0.85rem;
  color: var(--text-muted);
}
.error {
  color: var(--danger);
}
input[aria-invalid='true'],
select[aria-invalid='true'] {
  border-color: var(--danger);
}
.mode-toggle {
  display: inline-flex;
  margin-left: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  overflow: hidden;
}
.mode-btn {
  border: none;
  border-radius: 0;
  background: var(--surface);
  color: var(--text-muted);
  font-weight: 500;
}
.mode-btn.active {
  background: var(--primary-soft);
  color: var(--primary);
  font-weight: 600;
}
.mode-btn:hover {
  filter: none;
  background: var(--surface-hover);
}
.mode-btn.active:hover {
  background: var(--primary-soft);
}
.export-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
}

/* Phone (PHONE_MAX_WIDTH): the selects kept their desktop widths, half-empty
   rows that wrapped at random. Two columns at full width instead: the range
   alone, then from and to, then the two groupings, then the view switch
   across the width and the export under it. */
@media (max-width: 640px) {
  .toolbar-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    align-items: end;
  }
  .toolbar-row:first-child > .field:first-child {
    grid-column: 1 / -1;
  }
  .field select,
  .field input {
    width: 100%;
    min-width: 0;
  }
  .mode-toggle {
    grid-column: 1 / -1;
    margin-left: 0;
    display: flex;
  }
  .mode-btn {
    flex: 1 1 0;
    min-height: 44px;
  }
  .export-btn {
    grid-column: 1 / -1;
    justify-self: end;
    min-height: 44px;
  }
}
</style>
