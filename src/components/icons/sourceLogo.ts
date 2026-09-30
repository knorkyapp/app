import type { Component } from 'vue'
import type { IssueSource } from '@/integrations/issues/types'
import LinearLogo from './LinearLogo.vue'
import GithubLogo from './GithubLogo.vue'

/** One mark per issue source, in one place: the badge, the detail view and the
 *  source switcher all render the same glyph for the same source without any of
 *  them repeating a v-if chain. */
export const SOURCE_LOGOS: Record<IssueSource, Component> = {
  linear: LinearLogo,
  github: GithubLogo,
}
