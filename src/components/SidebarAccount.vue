<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { LogIn, User } from '@lucide/vue'
import { useAccountStore } from '@/stores/account'

// The foot of the sidebar: who is signed in, or a way to sign in. Both open
// Settings → Account, where signing in and out happen.
defineProps<{ collapsed: boolean }>()

const account = useAccountStore()
onMounted(() => void account.load())

/** "Ada Lovelace" → "AL", "ada@example.com" → "A"; empty when there is neither. */
const initials = computed(() => {
  const who = account.account
  const words = (who?.name ?? '').trim().split(/\s+/).filter(Boolean)
  if (words.length > 1) return (words[0][0] + words[words.length - 1][0]).toUpperCase()
  if (words.length === 1) return words[0][0].toUpperCase()
  return (who?.email ?? '').trim().charAt(0).toUpperCase()
})
</script>

<template>
  <RouterLink
    v-if="account.signedIn"
    to="/settings/account"
    class="account"
    :class="{ collapsed }"
    :title="$t('settings.accountSignedInAs', { who: account.label })"
    data-test="sidebar-account"
  >
    <span class="avatar" data-test="sidebar-avatar">
      <template v-if="initials">{{ initials }}</template>
      <User v-else :size="15" />
    </span>
    <span v-if="!collapsed" class="who">{{ account.displayName }}</span>
  </RouterLink>
  <RouterLink
    v-else
    to="/settings/account"
    class="account"
    :class="{ collapsed }"
    :title="$t('settings.accountSignIn')"
    data-test="sidebar-sign-in"
  >
    <LogIn :size="16" />
    <span v-if="!collapsed" class="who">{{ $t('nav.signIn') }}</span>
  </RouterLink>
</template>

<style scoped>
.account {
  /* the foot of the sidebar: "Send feedback" above it holds the auto margin */
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius);
  color: var(--text-muted);
  text-decoration: none;
  min-width: 0;
}
.account:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.account.router-link-active {
  background: var(--primary-soft);
  color: var(--primary);
}
.account.collapsed {
  justify-content: center;
  padding: var(--space-2);
}
.avatar {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--primary-soft);
  color: var(--primary);
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.02em;
}
.who {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.85rem;
}
</style>
