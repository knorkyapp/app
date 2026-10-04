---
name: translate-on-sight
description: Use whenever you see user-facing text in this app that does not go through i18n — a hard-coded English or German string in a .vue or .ts file, a fallback like `?? 'Task'`, a title, button, placeholder, aria-label or toast — and whenever you add UI text. Translate it on the spot, in the same piece of work; never note it for later.
---

# Translate on sight

Every word the app shows goes through `src/i18n/index.ts`, in English **and**
German (vue-i18n). When you see one that does not, fix it now, in the change
you are making. Do not list it as "not fixed" or "out of scope" — that is the
one thing this skill exists to stop. `AGENTS.md` states the same rule.

## Fix it

1. **Find a key.** Search the messages for the text. Reuse a key only when it
   means the same thing in that place (a report column heading is not the
   name of a missing task). Otherwise add one, in the block that fits, to
   both the English and the German messages. `common.*` holds words used
   across screens.
2. **Use it.**
   - Template: `{{ $t('block.key') }}`, attributes `:title="$t('block.key')"`.
   - `<script setup>` and composables: `const { t } = useI18n()` from
     `vue-i18n`, then `t('block.key')`.
   - Interpolate, do not concatenate: `t('block.key', { name })`.
3. **Keep words out of the data layer.** `src/storage/`, `src/domain/` and
   the Rust side return data. A label such as "Client" or "Task" belongs to the screen that
   shows it; return `null` and let the screen translate.
4. **Test it in German.** Switch with
   `i18n.global.locale.value = 'de'` (import `i18n` from `@/i18n`), reset it
   in `afterEach`, and expect the German text. Check that the test fails
   with the old string.

## Look for the rest

The same mistake usually sits next to the one you found. Before finishing:

```sh
# fallbacks that print a word
grep -rnE "\?\? '[A-Z(][A-Za-z ()]+'" src --include=*.vue --include=*.ts | grep -v "\.test\.ts"
# literal text between tags, and literal attributes
grep -rnE ">[[:space:]]*[A-Z][a-z]+( [a-z]+)*[[:space:]]*<" src --include=*.vue
grep -rnE "(title|placeholder|aria-label|label)=\"[A-Z][a-z]" src --include=*.vue
```

Not words, so leave them: currency and language codes (`'EUR'`, `'de'`), CSS
values, keys, ids, log messages for developers, proper names such as color
theme names ("Nord", "Tokyo Night") and product names, and the app's name
(use `APP_NAME`, see `AGENTS.md`). The searches also match TypeScript
generics and code comments; skip those.

## Done means

`pnpm test`, `pnpm lint`, `pnpm build` and `pnpm format:check` pass, and the
report names every text you translated.
