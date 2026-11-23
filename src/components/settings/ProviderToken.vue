<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ExternalLink } from '@lucide/vue'
import { SecretUnavailableError } from '@/integrations/secrets'
import { keychainVault, type KeyPlace, type TokenVault } from '@/integrations/tokenVault'
import { openExternal } from '@/utils/openExternal'
import type { TokenCheck } from '@/integrations/issues/types'
import SettingRow from '@/components/settings/SettingRow.vue'
import TokenPlaceDialog from '@/components/settings/TokenPlaceDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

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
  /** Where the token is kept; the OS keychain under `account` if not given. */
  vault?: TokenVault
}>()

const vault = props.vault ?? keychainVault(props.account, props.verify)

const { t } = useI18n()

const token = ref('')
const hasStored = ref(false)
// Where the stored token is, when the vault keeps it in one of two places.
const place = ref<KeyPlace | null>(null)
// Open while the user picks where a new token goes.
const choosing = ref(false)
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

async function readStored(): Promise<void> {
  hasStored.value = await vault.has()
  place.value = hasStored.value ? ((await vault.place?.()) ?? null) : null
}

onMounted(async () => {
  try {
    await readStored()
  } catch (err) {
    report(err)
  }
})

/** Verify what is already stored. Nothing is written — there is nothing new. */
async function test(): Promise<void> {
  busy.value = true
  reset()
  try {
    const check = await vault.test()
    if (check === null) {
      // removed from the store behind our back: fall back to the entry state
      // rather than offering to test a credential that is not there
      hasStored.value = false
      place.value = null
      return
    }
    show(check)
  } catch (err) {
    report(err)
  } finally {
    busy.value = false
  }
}

/** Ask where a new token goes when the vault offers two places; else save
 *  it where the vault keeps tokens. */
async function startSave(): Promise<void> {
  busy.value = true
  reset()
  let ask = false
  try {
    ask = (await vault.offersChoice?.()) ?? false
  } catch {
    ask = false // the account cannot be asked: this device is what is left
  }
  busy.value = false
  if (ask) choosing.value = true
  else await save()
}

function choose(where: KeyPlace): void {
  choosing.value = false
  void save(where)
}

/** Verify a newly entered token, and store it only if it is accepted. */
async function save(where?: KeyPlace): Promise<void> {
  busy.value = true
  reset()
  try {
    const check = await vault.save(token.value.trim(), where)
    if (check.ok) {
      token.value = ''
      await readStored()
    }
    show(check)
  } catch (err) {
    report(err)
  } finally {
    busy.value = false
  }
}

const REASON = {
  rejected: 'integrations.tokenRejected',
  unexpected: 'integrations.unexpectedAnswer',
  signedOut: 'integrations.signInFirst',
  outdatedAccount: 'integrations.outdatedAccount',
} as const

function show(check: TokenCheck): void {
  if (check.ok) {
    // The AI services take a key without naming any account.
    ok.value = check.name
      ? t('integrations.connected', { name: check.name })
      : t('integrations.connectedNoName')
  } else if (check.reason) errorText.value = t(REASON[check.reason])
  else errorText.value = check.message ?? t('integrations.verifyFailed')
}

async function remove(): Promise<void> {
  try {
    await vault.remove()
    reset()
    // a token in the other place may be what is stored now
    await readStored()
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

  <p v-if="hasStored && place" class="place muted" :data-test="`${account}-place`">
    {{ $t(place === 'account' ? 'integrations.storedInAccount' : 'integrations.storedOnDevice') }}
  </p>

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
    <BaseButton
      variant="primary"
      :disabled="!canAct"
      :data-test="`${account}-save`"
      @click="hasStored ? test() : startSave()"
    >
      {{ $t(actionKey) }}
    </BaseButton>
    <BaseButton
      v-if="hasStored"
      variant="outline"
      class="remove"
      :data-test="`${account}-remove`"
      @click="remove"
    >
      {{ $t('integrations.remove') }}
    </BaseButton>
  </div>

  <p v-if="ok" class="ok" :data-test="`${account}-ok`">{{ ok }}</p>
  <!-- "unavailable" and "rejected token" are different problems (retrying never
       helps the former) and must render as distinct elements, not just distinct text -->
  <p v-if="unavailable" class="error" :data-test="`${account}-unavailable`">
    {{ $t('integrations.unavailable') }}
  </p>
  <p v-else-if="errorText" class="error" :data-test="`${account}-error`">{{ errorText }}</p>

  <TokenPlaceDialog v-if="choosing" @choose="choose" @cancel="choosing = false" />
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
.place {
  margin: 0;
  font-size: 0.82rem;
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
/* removing a stored token: it warns in red before the click */
.remove:hover:not(:disabled) {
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
