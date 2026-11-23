import { useI18n } from 'vue-i18n'
import type { ChatContext } from '@/ai/aiChatStore'
import { buildIdLookups } from '@/ai/idLookups'
import { useClientsStore } from '@/stores/clients'
import { useDashboardStore } from '@/stores/dashboard'
import { useProjectsStore } from '@/stores/projects'
import { useTagsStore } from '@/stores/tags'
import { localDay } from '@/utils/dueDate'

/** What a chat turn needs from the app, read fresh for every question. */
export function useAiChatContext(): () => ChatContext {
  const { locale } = useI18n()
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const tags = useTagsStore()
  const dashboard = useDashboardStore()
  return () => ({
    widgets: dashboard.widgetStore,
    lookups: () => buildIdLookups(clients.items, projects.items, tags.items),
    locale: locale.value,
    today: localDay(),
  })
}
