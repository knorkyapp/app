<!-- What a page that needs an account shows while signed out: one line and
     the way to Settings → Account, where signing in happens. -->
<template>
  <p class="muted sign-in-first" data-test="sign-in-first">
    {{ $t('settings.signInFirst') }}
    <RouterLink to="/settings/account" data-test="sign-in-first-link">
      {{ $t('settings.signInFirstLink') }}
    </RouterLink>
  </p>
</template>

<style scoped>
.sign-in-first {
  max-width: 620px;
  margin: 0;
}
</style>
