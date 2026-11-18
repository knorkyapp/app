<script setup lang="ts">
import { useTemplateRef } from 'vue'

// The app's one button. Every button is a BaseButton: it gives the look
// (variant, size) and a safe default type, so a button inside a form only
// submits it when it says so. Attributes and listeners (disabled, aria-*,
// data-test, @click) go on to the <button>.
//
//   <BaseButton variant="primary" type="submit">Save</BaseButton>
//   <BaseButton variant="ghost" icon :aria-label="…"><X :size="16" /></BaseButton>
//
// `plain` draws no look of its own: the screen styles the button itself (a
// list row, a swatch, a chip). Its styles go on the button through `class`.
export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'plain'
export type ButtonSize = 'sm' | 'md'

const props = withDefaults(
  defineProps<{
    variant?: ButtonVariant
    size?: ButtonSize
    /** Square, for a button that shows only an icon (it needs an aria-label). */
    icon?: boolean
    type?: 'button' | 'submit' | 'reset'
  }>(),
  { variant: 'secondary', size: 'md', icon: false, type: 'button' },
)

const el = useTemplateRef<HTMLButtonElement>('el')

defineExpose({
  /** The <button> itself, for measuring or for a parent that needs the element. */
  el,
  focus: (options?: FocusOptions) => el.value?.focus(options),
})
</script>

<template>
  <button
    ref="el"
    :type="props.type"
    :class="
      props.variant === 'plain'
        ? undefined
        : [
            'base-btn',
            `base-btn--${props.variant}`,
            `base-btn--${props.size}`,
            { 'base-btn--icon': props.icon },
          ]
    "
  >
    <slot />
  </button>
</template>

<!-- Not scoped, and one class deep: a screen's own scoped class on a
     BaseButton (a width, a margin) is more specific and wins. The global
     `button` rule in tokens.css has no weight (:where), so these win over it. -->
<style>
.base-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 32px;
  max-width: 100%;
  /* a long label wraps on a narrow screen rather than pushing past its edge */
  /* side padding is twice the top and bottom */
  padding: 6px var(--space-3);
  text-align: center;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  filter: none;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease,
    color 0.12s ease,
    box-shadow 0.12s ease,
    transform 0.12s ease;
}
.base-btn > svg {
  flex: none;
}
.base-btn--sm {
  min-height: 26px;
  padding: var(--space-1) var(--space-2);
  font-size: 13px;
  gap: 4px;
}
.base-btn--icon {
  flex: none;
  width: 32px;
  padding: 0;
}
.base-btn--sm.base-btn--icon {
  width: 26px;
}
.base-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* the brand button: a glossy 2000s pill (a shine on the top half, a bevel
   light on top) that sits on a solid ledge and presses down into it */
.base-btn--primary {
  --ledge: color-mix(in srgb, var(--primary) 62%, #000);
  border-color: var(--ledge);
  border-radius: 999px;
  background-color: var(--primary);
  background-image: linear-gradient(
    rgb(255 255 255 / 0.38),
    rgb(255 255 255 / 0.12) 50%,
    rgb(255 255 255 / 0) 50%,
    rgb(255 255 255 / 0.1)
  );
  color: var(--on-primary);
  font-weight: 600;
  text-shadow: 0 1px 0 rgb(0 0 0 / 0.18);
  box-shadow:
    inset 0 1px 0 rgb(255 255 255 / 0.55),
    0 2px 0 var(--ledge),
    0 3px 8px -2px color-mix(in srgb, var(--primary) 55%, transparent);
}
.base-btn--primary:hover:not(:disabled) {
  background-color: color-mix(in srgb, var(--primary) 88%, #fff);
}
.base-btn--primary:active:not(:disabled) {
  transform: translateY(2px);
  box-shadow:
    inset 0 1px 2px rgb(0 0 0 / 0.2),
    0 0 0 var(--ledge);
}
@media (prefers-reduced-motion: reduce) {
  .base-btn--primary:active:not(:disabled) {
    transform: none;
  }
}
.base-btn--secondary {
  background: var(--surface);
  border-color: var(--border);
  color: var(--text);
}
.base-btn--outline {
  background: transparent;
  border-color: var(--border);
  color: var(--text);
}
.base-btn--ghost {
  background: transparent;
  color: var(--text-muted);
}
.base-btn--secondary:hover:not(:disabled),
.base-btn--outline:hover:not(:disabled),
.base-btn--ghost:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}
.base-btn--danger {
  background: var(--danger);
  border-color: var(--danger);
  color: var(--on-danger);
}
.base-btn--danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger) 88%, var(--text));
  border-color: color-mix(in srgb, var(--danger) 88%, var(--text));
}

/* a thumb's size on a touch screen */
@media (pointer: coarse) {
  .base-btn {
    min-height: 40px;
  }
  .base-btn--icon,
  .base-btn--sm.base-btn--icon {
    width: 40px;
  }
}
</style>
