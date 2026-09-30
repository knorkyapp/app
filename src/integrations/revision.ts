import { ref, type Ref } from 'vue'

/**
 * Bumped whenever something a provider reads its configuration from is written:
 * a stored token, the GitHub repository list.
 *
 * The Issues panel outlives the settings page that configures it — both are
 * mounted at once whenever the panel is open over Settings — so "learn the
 * configuration when you mount" leaves the panel offering "connect this"
 * on top of a token that was just saved. Watching this is how it finds out.
 */
export const integrationsRevision: Ref<number> = ref(0)

/** Announce a configuration write. Called by the code that performs the write
 *  rather than the UI that triggered it, so a future caller cannot forget. */
export function integrationsChanged(): void {
  integrationsRevision.value += 1
}
