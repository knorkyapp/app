import { computed, ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ISSUE_SOURCES,
  SOURCE_NAME,
  type ConfigurationState,
  type IssueProvider,
  type IssueSource,
} from '@/integrations/issues/types'

/** Which issue trackers the Issues panel can use, and what to say about the rest. */
export function useIssueConfiguration(
  providers: Record<IssueSource, IssueProvider>,
  source: Ref<IssueSource>,
) {
  const { t } = useI18n()

  // What each provider says about itself, kept whole rather than reduced to a
  // boolean: "connected but nothing to search" is a different instruction to
  // the user than "connect this", and only the state tells them apart.
  const states = ref<Record<IssueSource, ConfigurationState>>({
    linear: 'noToken',
    github: 'noToken',
  })
  const configured = computed(
    () =>
      Object.fromEntries(ISSUE_SOURCES.map((s) => [s, states.value[s] === 'ready'])) as Record<
        IssueSource,
        boolean
      >,
  )
  const activeConfigured = computed(() => configured.value[source.value])

  /** Ask every provider whether it can be used. Not a one-off: a token saved in
   *  Settings changes the answer while the panel is still mounted. */
  async function refreshConfigured(): Promise<void> {
    const checks = await Promise.all(ISSUE_SOURCES.map((s) => providers[s].configuration()))
    states.value = Object.fromEntries(ISSUE_SOURCES.map((s, i) => [s, checks[i]])) as Record<
      IssueSource,
      ConfigurationState
    >
  }

  // "Connect GitHub" over a token that is already stored describes a problem the
  // user does not have — the missing half is the repository list, and the
  // message has to say so or Settings looks broken.
  const setupMessage = computed(() => {
    const name = SOURCE_NAME[source.value]
    return states.value[source.value] === 'noScope'
      ? t('issues.unscoped', { name })
      : t('issues.unconfigured', { name })
  })

  return { configured, activeConfigured, refreshConfigured, setupMessage }
}
