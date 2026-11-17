<script setup lang="ts">
import { watch } from 'vue'
import { APP_NAME } from '@/config/app'
import ShareBrand from './ShareBrand.vue'
import ShareReport from './ShareReport.vue'
import { useSharePage } from './useSharePage'
import BaseButton from '@/components/ui/BaseButton.vue'

// What a client sees: the sections the link shows, and only those. Who is
// being worked on for them now; the month's tasks and time, with amounts when
// the owner chose so; and goals. Read-only, and built only from what the
// server's answer holds. Rows are keyed by place: two may well read the same,
// and nothing in a row has state.
const { state, view, load } = useSharePage()

watch(view, (v) => {
  document.title = v ? `${v.client} · ${APP_NAME}` : APP_NAME
})
</script>

<template>
  <main class="share-page">
    <ShareBrand />
    <p v-if="state === 'loading'" class="muted">{{ $t('common.loading') }}</p>
    <div v-else-if="state === 'gone'" class="card notice" data-test="share-gone">
      <h1>{{ $t('share.goneTitle') }}</h1>
      <p class="muted">{{ $t('share.goneText') }}</p>
    </div>
    <div v-else-if="state === 'failed'" class="card notice" data-test="share-failed">
      <p>{{ $t('share.failed') }}</p>
      <BaseButton data-test="share-retry" @click="load()">
        {{ $t('share.retry') }}
      </BaseButton>
    </div>

    <template v-else-if="view">
      <h1 class="client" data-test="share-client">
        <span class="dot" :style="{ background: view.color }" />
        {{ view.client }}
      </h1>

      <section v-if="view.working_now" class="card" data-test="share-working">
        <h2>{{ $t('share.workingNow') }}</h2>
        <ul v-if="view.working_now.length" class="working">
          <li v-for="(item, i) in view.working_now" :key="i">
            <span class="live" />
            <span>{{ item.task }}</span>
            <span class="muted">{{ item.project }}</span>
          </li>
        </ul>
        <p v-else class="muted" data-test="share-idle">{{ $t('share.nothingNow') }}</p>
      </section>

      <ShareReport v-if="view.report" :report="view.report" @go="load" />

      <p class="muted foot">{{ $t('share.footer', { app: APP_NAME }) }}</p>
    </template>
  </main>
</template>

<style scoped>
.share-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  max-width: 760px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
}
h1 {
  margin: 0;
  font-size: 1.4rem;
}
h2 {
  margin: 0;
  font-size: 1rem;
}
.client {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  overflow-wrap: anywhere;
}
.dot {
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 50%;
}
.card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.card p {
  margin: 0;
}
.notice {
  align-items: flex-start;
}
.working {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.working li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  overflow-wrap: anywhere;
}
.live {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--success);
}
.foot {
  margin: 0;
  font-size: 0.8rem;
  text-align: center;
}
</style>
