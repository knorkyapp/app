<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ExternalLink } from '@lucide/vue'
import { deleteSecret, getSecret, setSecret, SecretUnavailableError } from '@/integrations/secrets'
import { openExternal } from '@/utils/openExternal'
import type { TokenCheck } from '@/integrations/issues/types'
import SettingRow from '@/components/settings/SettingRow.vue'

// One provider's credential: enter, verify, store, remove. Both integrations
// need exactly this, and a second hand-written copy is how the two would drift
// apart on the distinction below (unavailable store vs. rejected token).
const props = defineProps<{
  /** the OS credential-store account, and the data-test prefix */
  account: string
  descKey: string
  /** The page that issues the token — the description says where it lives, this
   *  goes there. */
  tokenUrl: string
  verify: (token: string) => Promise<TokenCheck>
}>()

const { t } = useI18n()

const token = ref('')
const hasStored = ref(false)
const busy = ref(false)
const ok = ref<string | null>(null)
const errorText = ref<string | null>(null)
// Set only from a real SecretUnavailableError (no OS credential store), never
// from a rejected token — the two mean "this machine can't store anything,
// ever" vs. "try a different token", and must not collapse into one message.
const unavailable = ref(false)

// Stored, the action has nothing left to save: it checks the credential that is
// already there. Entering a replacement means removing this one first, which is
// also what keeps the field from ever showing a secret back to the screen.
const actionKey = computed(() => (hasStored.value ? 'integrations.test' : 'integrations.save'))
const canAct = computed(
  () => !busy.value && !unavailable.value && (hasStored.value || token.value.trim() !== ''),
)

function report(err: unknown): void {
  if (err instanceof SecretUnavailableError) unavailable.value = true
  else errorText.value = (err as Error).message
}

function reset(): void {
  ok.value = null
  errorText.value = null
  unavailable.value = false
}

onMounted(async () => {
  try {
    hasStored.value = (await getSecret(props.account)) !== null
  } catch (err) {
    report(err)
  }
})

/** Verify what is already stored. Nothing is written — there is nothing new. */
async function test(): Promise<void> {
  busy.value = true
  reset()
  try {
    const stored = await getSecret(props.account)
    if (stored === null) {
      // removed from the OS store behind our back: fall back to the entry state
      // rather than offering to test a credential that is not there
      hasStored.value = false
      return
    }
    const check = await props.verify(stored)
    if (check.ok) ok.value = t('integrations.connected', { name: check.name ?? '' })
    else errorText.value = check.message ?? t('integrations.verifyFailed')
  } catch (err) {
    report(err)
  } finally {
    busy.value = false
  }
}

/** Verify a newly entered token, and store it only if it is accepted. */
async function save(): Promise<void> {
  busy.value = true
  reset()
  try {
    const check = await props.verify(token.value.trim())
    if (!check.ok) {
      errorText.value = check.message ?? t('integrations.verifyFailed')
      return
    }
    await setSecret(props.account, token.value.trim())
    hasStored.value = true
    token.value = ''
    ok.value = t('integrations.connected', { name: check.name ?? '' })
  } catch (err) {
    report(err)
  } finally {
    busy.value = false
  }
}

async function remove(): Promise<void> {
  try {
    await deleteSecret(props.account)
    hasStored.value = false
    reset()
  } catch (err) {
    report(err)
  }
}
</script>

<template>
  <SettingRow
    :id="`${account}-token`"
    label-key="integrations.token"
    :desc-key="descKey"
    layout="stacked"
  >
    <!-- Stored: the field is a statement, not an entry point. A password input
         holding a placeholder invites editing that would silently do nothing. -->
    <span
      v-if="hasStored"
      class="masked"
      :data-test="`${account}-stored`"
      :aria-label="$t('integrations.stored')"
      :title="$t('integrations.stored')"
      >••••••••••</span
    >
    <input
      v-else
      v-model="token"
      type="password"
      autocomplete="off"
      :data-test="`${account}-token`"
      :aria-label="$t('integrations.token')"
    />
  </SettingRow>

  <!-- Above the buttons, because it is the step before either of them: you
       cannot test or save a token you have not been given yet. -->
  <!-- href kept real so "copy link address" still works; the click is taken over
       because the desktop webview would otherwise swallow it entirely. -->
  <a
    class="token-link"
    target="_blank"
    rel="noreferrer"
    :href="tokenUrl"
    :data-test="`${account}-token-link`"
    @click.prevent="openExternal(tokenUrl)"
  >
    <ExternalLink :size="13" />
    {{ $t('integrations.getToken') }}
  </a>

  <div class="actions" :data-test="`${account}-actions`">
    <button :disabled="!canAct" :data-test="`${account}-save`" @click="hasStored ? test() : save()">
      {{ $t(actionKey) }}
    </button>
    <button v-if="hasStored" class="ghost" :data-test="`${account}-remove`" @click="remove">
      {{ $t('integrations.remove') }}
    </button>
  </div>

  <p v-if="ok" class="ok" :data-test="`${account}-ok`">{{ ok }}</p>
  <!-- "unavailable" and "rejected token" are different problems (retrying never
       helps the former) and must render as distinct elements, not just distinct text -->
  <p v-if="unavailable" class="error" :data-test="`${account}-unavailable`">
    {{ $t('integrations.unavailable') }}
  </p>
  <p v-else-if="errorText" class="error" :data-test="`${account}-error`">{{ errorText }}</p>
</template>

<style scoped>
/* Their own row, and the same width as each other. Equal fraction tracks in a
   max-content grid resolve to the wider button's size for both, so the pair
   matches whatever the labels say in whatever locale — no fixed width to keep
   in step with the translations. align-self keeps the row from stretching
   across the settings column, which is a flex column. */
.actions {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: var(--space-2);
  width: max-content;
  align-self: flex-start;
}
.masked {
  /* lines up with where the input's text would be, at the input's own size */
  padding: var(--space-2) 0;
  color: var(--text-muted);
  letter-spacing: 0.1em;
  user-select: none;
}
.ok {
  margin: 0;
  color: var(--primary);
}
.error {
  margin: 0;
  color: var(--danger);
}
/* Subordinate to the action beside it, and destructive: same footprint, but it
   never competes for the eye, and it turns dangerous on approach rather than
   sitting there red. */
.ghost {
  background: transparent;
  border-color: var(--border);
  color: var(--text-muted);
}
.ghost:hover:not(:disabled) {
  filter: none;
  border-color: var(--danger);
  color: var(--danger);
}
/* No box of its own: the card around it supplies the spacing, and align-self
   keeps the hit area on the text rather than the full column width. */
.token-link {
  display: inline-flex;
  align-self: flex-start;
  align-items: center;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  font-size: 0.82rem;
  color: var(--text-muted);
  text-decoration: none;
  white-space: nowrap;
}
.token-link:hover {
  color: var(--text);
  text-decoration: underline;
}
</style>
