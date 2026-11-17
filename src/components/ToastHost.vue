<script setup lang="ts">
import { X } from '@lucide/vue'
import { useToastsStore } from '@/stores/toasts'
import BaseButton from '@/components/ui/BaseButton.vue'

const toasts = useToastsStore()
</script>

<template>
  <div class="toast-host" role="status" aria-live="polite">
    <TransitionGroup name="toast">
      <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- hover only pauses the auto-dismiss; the close button is a real button -->
      <div
        v-for="t in toasts.items"
        :key="t.id"
        class="toast"
        data-test="toast"
        @mouseenter="toasts.pause(t.id)"
        @mouseleave="toasts.resume(t.id)"
      >
        <div class="toast-row">
          <span class="toast-msg">{{ t.message }}</span>
          <BaseButton
            v-if="t.actionLabel"
            variant="plain"
            class="toast-action"
            data-test="toast-action"
            @click="toasts.runAction(t.id)"
          >
            {{ t.actionLabel }}
          </BaseButton>
          <BaseButton
            variant="plain"
            class="toast-close"
            :title="$t('common.close')"
            :aria-label="$t('common.close')"
            @click="toasts.dismiss(t.id)"
          >
            <X :size="15" />
          </BaseButton>
        </div>
        <span
          v-if="t.duration > 0"
          class="toast-timer"
          :style="{ '--dur': `${t.duration}ms` }"
          aria-hidden="true"
        />
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-host {
  position: fixed;
  left: 50%;
  bottom: var(--space-6);
  transform: translateX(-50%);
  z-index: 100;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  pointer-events: none;
}
.toast {
  position: relative;
  overflow: hidden;
  pointer-events: auto;
  width: min(92vw, 420px);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: 0 8px 28px rgba(15, 20, 35, 0.22);
}
.toast-row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-2) var(--space-3) var(--space-4);
}
.toast-msg {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 0.88rem;
  line-height: 1.4;
  color: var(--text);
  /* wrap long task names onto new lines instead of truncating the message */
  overflow-wrap: anywhere;
}
.toast-action {
  flex: 0 0 auto;
  align-self: center;
  padding: var(--space-1) var(--space-3);
  border: none;
  border-radius: 999px;
  background: var(--primary-soft);
  color: var(--primary);
  font: inherit;
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
  transition: filter 0.12s ease;
}
.toast-action:hover {
  filter: brightness(0.96);
}
.toast-close {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.toast-close:hover {
  background: var(--surface-hover);
  color: var(--text);
}

/* auto-hide countdown bar; pauses while the toast is hovered */
.toast-timer {
  position: absolute;
  left: 0;
  bottom: 0;
  width: 100%;
  height: 3px;
  background: var(--primary);
  transform-origin: left center;
  animation: toast-countdown var(--dur) linear forwards;
}
.toast:hover .toast-timer {
  animation-play-state: paused;
}
@keyframes toast-countdown {
  from {
    transform: scaleX(1);
  }
  to {
    transform: scaleX(0);
  }
}

.toast-enter-active,
.toast-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
@media (prefers-reduced-motion: reduce) {
  .toast-enter-active,
  .toast-leave-active {
    transition: opacity 0.2s ease;
  }
  .toast-enter-from,
  .toast-leave-to {
    transform: none;
  }
}
</style>
