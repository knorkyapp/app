<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { LogIn, User } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { useAccountStore } from '@/stores/account'
import { usePlanStore } from '@/stores/plan'
import { planTier } from '@/capabilities/planTier'
import { initials } from '@/utils/initials'

// The foot of the sidebar: who is signed in and on which plan, or a way to sign in. Both open
// Settings → Account, where signing in and out happen.
defineProps<{ collapsed: boolean }>()

const { t } = useI18n()
const account = useAccountStore()
const plan = usePlanStore()
onMounted(() => void account.load())

/** "Ada Lovelace" → "AL", "ada@example.com" → "A"; empty when there is neither. */
const avatarText = computed(() => {
  const who = account.account
  return initials(who?.name ?? '') || initials(who?.email ?? '')
})

/** The plan as the server names it; none on a server that sells none. */
const planName = computed(() => (plan.offered ? plan.label : null))
const tier = computed(() => plan.answer && planTier(plan.answer.capabilities))
const title = computed(() =>
  planName.value
    ? t('settings.accountSignedInAsOnPlan', { who: account.label, plan: planName.value })
    : t('settings.accountSignedInAs', { who: account.label }),
)
</script>

<template>
  <RouterLink
    v-if="account.signedIn"
    to="/settings/account"
    class="account"
    :class="{ collapsed }"
    :title="title"
    data-test="sidebar-account"
  >
    <span class="avatar" data-test="sidebar-avatar">
      <template v-if="avatarText">{{ avatarText }}</template>
      <User v-else :size="15" />
    </span>
    <template v-if="!collapsed">
      <span class="who">{{ account.displayName }}</span>
      <span v-if="planName" class="chip plan" :class="tier" data-test="sidebar-plan">{{
        planName
      }}</span>
    </template>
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
/* a long name is cut off, never the plan; a very long plan name is cut too */
.plan {
  flex: none;
  display: block;
  max-width: 50%;
  overflow: hidden;
  text-overflow: ellipsis;
  border-color: transparent;
  font-weight: 600;
}
.plan.limited {
  background: var(--success);
  color: var(--on-success);
}
.plan.full {
  background: var(--primary);
  color: var(--on-primary);
}
/* gold in every theme, so its dark text is fixed too */
.plan.sharing {
  background: #f5b301;
  color: #1c1400;
}
</style>
