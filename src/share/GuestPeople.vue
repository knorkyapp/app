<script setup lang="ts">
import { initials } from '@/utils/initials'

// The top of a guest's page: who the project's links are for, each as an
// avatar with their name; the guest reading the page is marked "you".
defineProps<{ guests: string[]; me: string }>()
</script>

<template>
  <ul class="people" :aria-label="$t('share.guest.people')" data-test="guest-people">
    <li v-for="(name, i) in guests" :key="`${i}-${name}`" class="person" data-test="guest-person">
      <span class="avatar" aria-hidden="true">{{ initials(name) }}</span>
      <span class="name">{{ name }}</span>
      <span v-if="name === me" class="muted you">({{ $t('share.guest.you') }})</span>
    </li>
  </ul>
</template>

<style scoped>
.people {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}
.person {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  max-width: 100%;
  font-size: 0.9rem;
}
.avatar {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--primary-soft);
  color: var(--primary);
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.02em;
}
.name {
  overflow-wrap: anywhere;
}
.you {
  font-size: 0.8rem;
}
</style>
