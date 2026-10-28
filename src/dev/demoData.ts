import type { TaskFieldType, TaxType } from '@/domain/types'

/**
 * The sample data `seedDemo` writes (`src/dev/demoSeed.ts`). Long, real-looking
 * names on purpose: they are what tests a layout. Development only.
 */

export interface DemoTask {
  title: string
  estimateMinutes?: number
  billable?: boolean
  done?: boolean
  /** Names from DEMO.tags. */
  tags?: string[]
  /** Finished minutes today, ending before now. */
  today?: number
  /** Finished minutes on earlier workdays: [workdays ago, minutes]. */
  past?: Array<[number, number]>
  /** Task field values by field label; a selection's by its option's label. */
  fields?: Record<string, string>
}

export interface DemoField {
  label: string
  type: TaskFieldType
  /** A selection's option labels. */
  options?: string[]
}

export interface DemoProject {
  name: string
  color: string
  /** A name from DEMO.clients; none for a project without a client. */
  client?: string
  hourlyRateCents?: number
  tasks: DemoTask[]
}

export interface DemoClient {
  name: string
  color: string
  hourlyRateCents: number
  taxType: TaxType
  taxRatePercentage: number
  /** Monthly hour targets. */
  goalHours?: number[]
}

export const DEMO: {
  workspaceRateCents: number
  tags: Array<{ name: string; color: string }>
  fields: DemoField[]
  clients: DemoClient[]
  projects: DemoProject[]
} = {
  workspaceRateCents: 9000,
  tags: [
    { name: 'Dringend', color: '#d23b3b' },
    { name: 'Kunde wartet', color: '#e8a13c' },
    { name: 'Recherche', color: '#0d9488' },
  ],
  fields: [
    { label: 'Ticket', type: 'text' },
    { label: 'Hinweise für den Kunden', type: 'textarea' },
    { label: 'Priorität', type: 'select', options: ['Niedrig', 'Normal', 'Hoch'] },
  ],
  clients: [
    {
      name: 'Müller & Söhne GmbH',
      color: '#3257e8',
      hourlyRateCents: 9500,
      taxType: 'net',
      taxRatePercentage: 19,
      goalHours: [40],
    },
    {
      name: 'Stadtwerke Nord',
      color: '#1f9d57',
      hourlyRateCents: 12000,
      taxType: 'net',
      taxRatePercentage: 19,
      goalHours: [60, 20],
    },
    {
      name: 'Bäckerei Hansen',
      color: '#ec4899',
      hourlyRateCents: 7500,
      taxType: 'vatfree',
      taxRatePercentage: 0,
    },
  ],
  projects: [
    {
      name: 'Website Relaunch',
      color: '#8b5cf6',
      client: 'Müller & Söhne GmbH',
      hourlyRateCents: 11000,
      tasks: [
        {
          title: 'Startseite gestalten',
          estimateMinutes: 480,
          fields: {
            Ticket: 'WEB-1042',
            'Hinweise für den Kunden':
              'Bildmaterial kommt bis Freitag, die Farben sind mit dem Marketing abgestimmt.',
            Priorität: 'Hoch',
          },
          today: 95,
          past: [
            [1, 120],
            [3, 90],
          ],
        },
        {
          title: 'Kontaktformular mit Validierung bauen',
          tags: ['Dringend'],
          fields: { Ticket: 'WEB-1051', Priorität: 'Normal' },
          today: 40,
          past: [[2, 75]],
        },
        {
          title: 'SEO-Texte überarbeiten',
          tags: ['Recherche'],
          past: [
            [4, 60],
            [6, 45],
          ],
        },
        { title: 'Bilder komprimieren', estimateMinutes: 60 },
        { title: 'Newsletter-Anbindung testen', tags: ['Kunde wartet'] },
        { title: 'Interne Abstimmung zum Zeitplan', billable: false, past: [[5, 30]] },
        {
          title: 'Styleguide abstimmen',
          done: true,
          past: [
            [8, 150],
            [9, 90],
          ],
        },
      ],
    },
    {
      name: 'Onlineshop Wartung',
      color: '#e8a13c',
      client: 'Müller & Söhne GmbH',
      tasks: [
        { title: 'Plugin-Updates einspielen', today: 25, past: [[7, 40]] },
        { title: 'Zahlungsanbieter prüfen', tags: ['Dringend'] },
        { title: 'Backup-Wiederherstellung testen', done: true, past: [[11, 60]] },
      ],
    },
    {
      name: 'Kundenportal',
      color: '#0ea5e9',
      client: 'Stadtwerke Nord',
      tasks: [
        {
          title: 'Anmeldung mit Zwei-Faktor-Authentifizierung',
          estimateMinutes: 960,
          tags: ['Kunde wartet'],
          past: [
            [1, 180],
            [2, 150],
            [4, 120],
          ],
        },
        { title: 'Zählerstand-Formular', estimateMinutes: 240, past: [[3, 100]] },
        { title: 'Barrierefreiheit prüfen (WCAG 2.2)', tags: ['Recherche'], past: [[10, 90]] },
        {
          title: 'Abschlagsrechnungen als PDF',
          done: true,
          past: [
            [12, 210],
            [13, 120],
          ],
        },
      ],
    },
    {
      name: 'Störungsmelder-App',
      color: '#64748b',
      client: 'Stadtwerke Nord',
      tasks: [
        {
          title: 'Push-Benachrichtigungen einrichten',
          past: [
            [6, 110],
            [8, 70],
          ],
        },
        { title: 'Kartenansicht der Störungen', estimateMinutes: 600 },
        { title: 'Testflug mit dem Kundendienst', tags: ['Kunde wartet'] },
      ],
    },
    {
      name: 'Social Media',
      color: '#ec4899',
      client: 'Bäckerei Hansen',
      tasks: [
        { title: 'Wochenplan für Instagram-Beiträge', today: 30, past: [[5, 45]] },
        { title: 'Fotos der neuen Torten bearbeiten', past: [[9, 60]] },
        { title: 'Gewinnspiel zum Jubiläum', done: true, past: [[14, 80]] },
      ],
    },
    {
      name: 'Weiterbildung',
      color: '#1f9d57',
      tasks: [
        {
          title: 'Vue-3-Workshop nacharbeiten',
          billable: false,
          past: [
            [7, 90],
            [12, 60],
          ],
        },
        { title: 'Fachartikel zu Barrierefreiheit lesen', billable: false },
      ],
    },
  ],
}
