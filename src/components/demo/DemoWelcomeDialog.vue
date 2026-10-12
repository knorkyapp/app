<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useDemoMode } from '@/composables/useDemoMode'
import { useAccountStore } from '@/stores/account'
import AppWordmark from '@/components/AppWordmark.vue'

// The first thing the signed-out web app shows: sign in or create an account to
// keep your data, or try it out knowing that nothing is kept.
const { tryOut, signIn } = useDemoMode()
const account = useAccountStore()

const registerBtn = ref<HTMLButtonElement | null>(null)
onMounted(() => registerBtn.value?.focus())
</script>

<template>
  <div class="overlay" data-test="demo-welcome" @keyup.escape="tryOut()">
    <div
      class="dialog card stack"
      role="dialog"
      aria-modal="true"
      aria-labelledby="demo-welcome-title"
    >
      <AppWordmark class="brand" data-test="demo-welcome-wordmark" />
      <h2 id="demo-welcome-title">{{ $t('demo.welcomeTitle') }}</h2>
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
        <button type="button" class="outline" data-test="demo-welcome-try" @click="tryOut()">
          {{ $t('demo.tryOut') }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* With the ordinary modals (50): nothing else is open yet at launch. */
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 50;
}
.dialog {
  max-width: 440px;
  width: calc(100% - var(--space-8));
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
.try p {
  margin: 0;
  font-size: 0.85rem;
}
</style>
