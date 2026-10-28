import { settingKey } from '@/config/app'

/**
 * Features that are built but not released: off unless a build or a device
 * switches them on.
 *
 * - `invoiceTools`: draft invoices in sevDesk and easybill beside Lexware
 *   Office, until each has been tried with a real account
 *   (docs/invoicing.md).
 */
export type Feature = 'invoiceTools'

const DEVICE_KEY = settingKey('features')

/** A comma-separated list of features, as a build or a device names them. */
function names(list: string | undefined | null): string[] {
  return (list ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
}

/**
 * On when the build names it (`VITE_FEATURES=invoiceTools`) or this device
 * does (local storage under `settingKey('features')`, for trying it on one
 * machine). Read on every call, so switching it on needs no rebuild of state.
 */
export function featureEnabled(feature: Feature): boolean {
  if (names(import.meta.env.VITE_FEATURES).includes(feature)) return true
  try {
    return names(localStorage.getItem(DEVICE_KEY)).includes(feature)
  } catch {
    return false // no storage (private mode): the build alone decides
  }
}
