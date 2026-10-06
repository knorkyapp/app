// Prepares the local Logto for testing sync by hand, and prints what to type
// into each app. See docs/testing-sync.md.
//
//   node scripts/sync-pair/setup.mjs                    one user: synctest
//   node scripts/sync-pair/setup.mjs synctest synctest2 any number of users
import { prepareLogto } from './logto.mjs'
import { loadEnv } from './env.mjs'

const env = loadEnv()
const usernames = process.argv.slice(2).filter((a) => !a.startsWith('-'))
if (usernames.length === 0) usernames.push(env.username)

const { desktopClientId, webClientId } = await prepareLogto(env, usernames)

const rows = (fields) => fields.map(([k, v]) => `    ${k.padEnd(16)}${v}`).join('\n')

console.log(`
Logto is ready.

Users (password for all: ${env.password})
${usernames.map((u) => `    ${u}`).join('\n')}

Desktop app: Settings -> Account -> Use my own server
${rows([
  ['Login server', `${env.logtoUrl}/oidc`],
  ['Application ID', desktopClientId],
  ['Data server', env.apiUrl],
])}

Web app (${env.devWebUrl}): Settings -> Account -> Use my own server
${rows([
  ['Login server', `${env.logtoUrl}/oidc`],
  ['Application ID', webClientId],
  ['Data server', env.apiUrl],
])}
`)
