import { computed, type WritableComputedRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'

export interface AddressValueOptions<T extends string> {
  /** The value when the address has none; it is never written there. */
  fallback: T
  /** The values the page knows; any other counts as the fallback. */
  allowed?: readonly T[]
  /** Change the entry instead of adding one: for text typed letter by letter. */
  replace?: boolean
}

/**
 * One of a page's choices (a tab, a view, a filter) kept in its address as
 * `?<key>=`, so Back and Forward step through it and a reload or a bookmark
 * keeps it. Setting it adds a history step, unless `replace`. The rest of the
 * address stays as it is.
 */
export function useAddressValue<T extends string>(
  key: string,
  options: AddressValueOptions<T>,
): WritableComputedRef<T> {
  const route = useRoute()
  const router = useRouter()
  return computed({
    get() {
      const raw = route.query[key]
      const value = (Array.isArray(raw) ? raw[0] : raw) ?? ''
      if (!value) return options.fallback
      if (options.allowed && !options.allowed.includes(value as T)) return options.fallback
      return value as T
    },
    set(next) {
      const query = { ...route.query, [key]: next === options.fallback ? undefined : next }
      if ((route.query[key] ?? undefined) === query[key]) return
      const to = { path: route.path, query, hash: route.hash }
      void (options.replace ? router.replace(to) : router.push(to))
    },
  })
}
