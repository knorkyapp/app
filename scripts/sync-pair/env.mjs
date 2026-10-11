// The addresses, ports and names both sync-pair scripts work with.
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'

export function loadEnv() {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
  const identity = JSON.parse(readFileSync(join(repoRoot, 'src/config/app-identity.json'), 'utf8'))
  const workDir = join(tmpdir(), `${identity.slug}-sync-pair`)
  const desktopPort = 1520
  const webPort = 1521

  return {
    repoRoot,
    slug: identity.slug,
    // The name end users read, e.g. in the verification emails.
    appDisplayName: identity.name,
    identifier: `dev.dantio.${identity.slug}`,
    profile: 'synctest',
    workDir,
    authUrlFile: join(workDir, 'desktop-auth-url.txt'),
    desktopPort,
    desktopUrl: `http://localhost:${desktopPort}`,
    webPort,
    webUrl: `http://localhost:${webPort}`,
    // The everyday `pnpm dev` server, for a web app signed in by hand.
    devWebUrl: 'http://localhost:1420',
    desktopCdpPort: 9333,
    logtoUrl: 'http://localhost:3001',
    apiUrl: 'http://localhost:8080',
    // The checkout whose compose stack runs: this one, or the one named by
    // COMPOSE_DIR (a git worktree has no .env and no stack of its own).
    postgresContainer: execFileSync('docker', ['compose', 'ps', '-q', 'postgres'], {
      cwd: process.env.COMPOSE_DIR ?? repoRoot,
      encoding: 'utf8',
    }).trim(),
    postgresUser: process.env.POSTGRES_USER ?? identity.slug,
    appName: 'Sync pair test',
    // Local-only test accounts on the developer's own docker Logto.
    username: 'synctest',
    password: 'sync-pair-local-only-1',
    headless: false,
    rounds: Number(process.env.ROUNDS ?? 3),
  }
}
