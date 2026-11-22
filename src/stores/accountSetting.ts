import { ref, watch, type Ref } from 'vue'
import type { AccountSettingName, AccountSettings } from '@/domain/types'
import { getRepository } from '@/storage'
import { createLogger } from '@/utils/log'

const log = createLogger('settings')

/** A setting of the account, as the settings store holds it. */
export interface AccountSettingRef<K extends AccountSettingName> {
  value: Ref<AccountSettings[K]>
  /** Reads the account's value; until then a change is not written. */
  load(): Promise<void>
}

/**
 * A setting every device of the account shares, kept in `account_settings`.
 * It starts as `fallback`; `load` reads the account's value once the data is
 * open (a value it does not know counts as `fallback`), and from then on each
 * change is written back.
 */
export function accountSetting<K extends AccountSettingName>(
  name: K,
  isValid: (v: unknown) => v is AccountSettings[K],
  fallback: AccountSettings[K],
): AccountSettingRef<K> {
  const value = ref(fallback) as Ref<AccountSettings[K]>
  // the account's value as last read or written; null until read
  let stored: AccountSettings[K] | null = null
  watch(value, (v) => {
    if (stored === null || v === stored) return
    stored = v
    void getRepository()
      .then((repo) => repo.setAccountSetting(name, v))
      .catch((e: unknown) => log.error(`could not save the setting ${name}`, e))
  })
  async function load(): Promise<void> {
    const repo = await getRepository()
    const read = await repo.getAccountSetting(name)
    stored = isValid(read) ? read : fallback
    value.value = stored
  }
  return { value, load }
}
