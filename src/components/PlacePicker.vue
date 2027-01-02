<script setup lang="ts">
import { useTemplateRef } from 'vue'
import type { Place } from '@/domain/place'
import {
  NEW_CLIENT,
  NEW_PROJECT,
  usePlaceOptions,
  type PlacePickerProps,
} from '@/composables/usePlaceOptions'
import { usePlaceDraft } from '@/composables/usePlaceDraft'
import SelectPill from './SelectPill.vue'
import PlaceNameField from './PlaceNameField.vue'

// Where something belongs, in up to three boxes: the workspace; in it a client
// or a project without one; and, once a client is chosen, that client's
// projects. Used wherever a place is chosen or filtered by.
const props = defineProps<PlacePickerProps>()
const emit = defineEmits<{
  'update:modelValue': [Place]
  /** A project was made here: the focus can go on to the next field. */
  projectMade: []
}>()

const {
  place,
  ownerId,
  projectId,
  workspaceOptions,
  ownerOptions,
  projectOptions,
  inWorkspace,
  ofOwner,
  onProject,
} = usePlaceOptions(props)

const field = useTemplateRef<InstanceType<typeof PlaceNameField>>('field')
const pick = (next: Place) => emit('update:modelValue', next)
const { draft, newName, start, cancel, confirm } = usePlaceDraft(props, () => place.value, {
  pick,
  focusField: () => field.value?.focus(),
  projectMade: () => emit('projectMade'),
})

function pickWorkspace(id: string): void {
  if (draft.value) cancel(draft.value) // it was for the workspace before
  if (id !== place.value.workspaceId) pick(inWorkspace(id))
}
function pickOwner(id: string): void {
  if (id === NEW_CLIENT) return start('client')
  if (id === NEW_PROJECT) return start('loose')
  if (draft.value) cancel(draft.value)
  if (id !== ownerId.value) pick(ofOwner(id))
}
function pickProject(id: string): void {
  if (id === NEW_PROJECT) return start('project')
  pick(onProject(id))
}
</script>

<template>
  <div class="place-picker">
    <SelectPill
      v-if="!hideWorkspace"
      :model-value="place.workspaceId"
      :options="workspaceOptions"
      :placeholder="$t('task.workspace')"
      :label="$t('task.workspace')"
      :testid="`${name}-workspace`"
      @update:model-value="pickWorkspace"
    />
    <PlaceNameField
      v-if="draft === 'client' || draft === 'loose'"
      ref="field"
      v-model="newName"
      :name="name"
      :label="draft === 'client' ? $t('nav.newClient') : $t('nav.newProject')"
      @confirm="confirm"
      @cancel="cancel(draft)"
    />
    <SelectPill
      v-else
      :model-value="ownerId"
      :options="ownerOptions"
      :placeholder="$t('place.clientOrProject')"
      :label="$t('place.clientOrProject')"
      :testid="`${name}-client`"
      @update:model-value="pickOwner"
    />
    <template v-if="place.clientId">
      <PlaceNameField
        v-if="draft === 'project'"
        ref="field"
        v-model="newName"
        :name="name"
        :label="$t('nav.newProject')"
        @confirm="confirm"
        @cancel="cancel('project')"
      />
      <SelectPill
        v-else
        :model-value="projectId"
        :options="projectOptions"
        :placeholder="$t('task.project')"
        :label="$t('task.project')"
        :testid="`${name}-project`"
        @update:model-value="pickProject"
      />
    </template>
  </div>
</template>

<style scoped>
/* One cascading choice, so the boxes stay on a single line whatever the names
   are: each may shrink and truncate (the full name is on its tooltip), down to
   a width that still reads. */
.place-picker {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}
.place-picker > * {
  flex: 0 1 auto;
  min-width: 4.5rem;
}
/* Phone (PHONE_MAX_WIDTH): three on one line shrank to "Mein …", "Mülle…",
   "Web…". There they wrap, each as wide as its name. */
@media (max-width: 640px) {
  .place-picker {
    flex-wrap: wrap;
  }
  .place-picker > * {
    max-width: 100%;
  }
}
</style>
