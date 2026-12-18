<script setup lang="ts">
import { TriangleAlert } from '@lucide/vue'
import { useDemoMode } from '@/composables/useDemoMode'
import { useAccountStore } from '@/stores/account'
import BaseButton from '@/components/ui/BaseButton.vue'

// Above the page for as long as the signed-out web demo lasts: nothing here is
// saved, and the way out is an account.
const { signIn } = useDemoMode()
const account = useAccountStore()
</script>

<template>
  <div class="demo-banner" role="status" data-test="demo-banner">
    <TriangleAlert :size="16" class="icon" aria-hidden="true" />
    <span class="text">{{ $t('demo.banner') }}</span>
    <span class="actions">
      <BaseButton
        data-test="demo-banner-sign-in"
        :disabled="account.busy"
        @click="signIn('sign-in')"
      >
        {{ $t('demo.bannerSignIn') }}
      </BaseButton>
      <BaseButton
        variant="primary"
        data-test="demo-banner-register"
        :disabled="account.busy"
        @click="signIn('register')"
      >
        {{ $t('demo.bannerRegister') }}
      </BaseButton>
    </span>
  </div>
</template>

<style scoped>
.demo-banner {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-2) var(--space-4);
  border-bottom: 1px solid var(--border);
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  background: color-mix(in srgb, var(--danger) 10%, var(--surface));
  color: var(--text);
  font-size: 0.85rem;
}
.icon {
  flex: none;
  color: var(--danger);
}
.text {
  flex: 1 1 16rem;
  min-width: 0;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  max-width: 100%;
  margin-left: auto;
}
.actions button {
  padding: var(--space-1) var(--space-3);
  max-width: 100%;
  white-space: normal;
}
</style>
