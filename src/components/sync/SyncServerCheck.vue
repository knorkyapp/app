<script setup lang="ts">
import { computed } from 'vue'
import { Activity, UserRoundCheck } from '@lucide/vue'
import { useServerCheck } from '@/composables/useServerCheck'
import { useAccountStore } from '@/stores/account'

// "Test server": does the data server answer, how fast, and does this
// device's clock agree with it. "Reload account": ask the login server about
// the account and plan again, after a payment or a profile change, without
// signing out. Signed out there is no server to ask: the app contacts none then.
const account = useAccountStore()
const { result, checking, check } = useServerCheck()

/** A clock this close to the server's is the same clock, for the user. */
const SAME_CLOCK_MS = 1_000

const clockSeconds = computed(() => {
  const r = result.value
  if (!r?.reachable || r.offsetMs === null) return null
  return Math.abs(r.offsetMs) < SAME_CLOCK_MS ? 0 : Math.round(Math.abs(r.offsetMs) / 100) / 10
})
</script>

<template>
  <div v-if="account.signedIn" class="check" data-test="sync-check">
    <div class="buttons">
      <button
        class="secondary with-icon"
        data-test="sync-check-run"
        :disabled="checking"
        @click="check"
      >
        <Activity :size="15" aria-hidden="true" />
        {{ checking ? $t('syncPanel.check.running') : $t('syncPanel.check.run') }}
      </button>
      <button
        class="secondary with-icon"
        data-test="sync-reload-account"
        :disabled="account.busy"
        @click="account.refresh()"
      >
        <UserRoundCheck :size="15" aria-hidden="true" />
        {{ $t('syncPanel.check.reloadAccount') }}
      </button>
    </div>
    <div v-if="result" class="result" :class="{ bad: !result.reachable }" aria-live="polite">
      <template v-if="result.reachable">
        <p data-test="sync-check-ok">{{ $t('syncPanel.check.ok', { ms: result.roundTripMs }) }}</p>
        <p v-if="clockSeconds !== null" class="muted" data-test="sync-check-clock">
          {{
            clockSeconds === 0
              ? $t('syncPanel.check.clockOk')
              : $t('syncPanel.check.clock', { seconds: clockSeconds })
          }}
        </p>
      </template>
      <p v-else data-test="sync-check-failed">
        {{ $t('syncPanel.check.failed', { message: result.message }) }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.check {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
}
.buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.result {
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border-left: 3px solid var(--success);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--success) 7%, var(--surface));
}
.result.bad {
  border-left-color: var(--danger);
  background: color-mix(in srgb, var(--danger) 7%, var(--surface));
}
p {
  margin: 0;
  overflow-wrap: anywhere;
}
.muted {
  color: var(--text-muted);
  font-size: 0.85rem;
}
</style>
