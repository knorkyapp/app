<script setup lang="ts">
import { ref } from 'vue'
import { DialogTitle } from 'reka-ui'
import AppDialog from '@/components/ui/AppDialog.vue'
import { useDemoMode } from '@/composables/useDemoMode'
import { useAccountStore } from '@/stores/account'
import AppWordmark from '@/components/AppWordmark.vue'

// The first thing the signed-out web app shows: sign in or create an account to
// keep your data, or try it out — empty or with demo data — knowing that
// nothing is kept. Escape chooses trying it out empty; a click outside does
// nothing, so a stray click cannot choose.
const { tryOut, tryWithDemo, signIn } = useDemoMode()
const account = useAccountStore()

const registerBtn = ref<HTMLButtonElement | null>(null)
</script>

<template>
  <AppDialog
    max-width="440px"
    :backdrop-closes="false"
    :initial-focus="() => registerBtn"
    data-test="demo-welcome"
    @close="tryOut()"
  >
    <AppWordmark class="brand" data-test="demo-welcome-wordmark" />
    <DialogTitle as="h2">{{ $t('demo.welcomeTitle') }}</DialogTitle>
    <p>{{ $t('demo.welcomeText') }}</p>
    <div class="actions">
      <button
        ref="registerBtn"
        type="button"
        data-test="demo-welcome-register"
        :disabled="account.busy"
        @click="signIn('register')"
      >
        {{ $t('demo.register') }}
      </button>
      <button
        type="button"
        class="secondary"
        data-test="demo-welcome-sign-in"
        :disabled="account.busy"
        @click="signIn('sign-in')"
      >
        {{ $t('demo.signIn') }}
      </button>
    </div>
    <div class="try">
      <p class="muted">{{ $t('demo.welcomeTryText') }}</p>
      <div class="try-actions">
        <button
          type="button"
          class="outline"
          data-test="demo-welcome-try-demo"
          @click="tryWithDemo()"
        >
          {{ $t('demo.tryWithDemo') }}
        </button>
        <button type="button" class="outline" data-test="demo-welcome-try" @click="tryOut()">
          {{ $t('demo.tryOut') }}
        </button>
      </div>
    </div>
  </AppDialog>
</template>

<style scoped>
h2,
p {
  margin: 0;
}
.brand {
  height: 40px;
  align-self: flex-start;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.actions button {
  flex: 1 1 auto;
}
/* set apart from the account actions: the option that keeps nothing */
.try {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}
.try-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-self: stretch;
}
.try-actions button {
  flex: 1 1 auto;
}
.try p {
  margin: 0;
  font-size: 0.85rem;
}
</style>
