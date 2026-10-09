import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import type { Session, SessionStore } from '../session'

export const ISSUER = 'https://auth.example/oidc'
export const CLIENT_ID = 'web-app'
export const CONFIG = {
  endpoint: ISSUER,
  clientId: CLIENT_ID,
  resource: 'https://api.example',
  apiUrl: 'https://api.example',
}

type TokenReply =
  | { access: string; refresh?: string; idToken?: boolean; expiresIn?: number }
  | { status: number; body: unknown }

/**
 * A sign-in server answering discovery, the token endpoint (from a script),
 * its signing keys and revocation, with an ES384 key of its own so ID tokens
 * are signed and verified for real.
 */
export async function fakeProvider() {
  const { publicKey, privateKey } = await generateKeyPair('ES384')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES384' }
  const script: TokenReply[] = []
  const forms: Array<Record<string, string>> = []
  const revoked: string[] = []
  let subject = 'user-1'
  let issuer = ISSUER
  let claims: { email?: string; name?: string } = { email: 'a@example.com', name: 'A' }

  const idToken = () =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'ES384', kid: 'k1' })
      .setSubject(subject)
      .setIssuer(issuer)
      .setAudience(CLIENT_ID)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(privateKey)

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      return Response.json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/auth`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/jwks`,
        revocation_endpoint: `${ISSUER}/token/revocation`,
        id_token_signing_alg_values_supported: ['ES384'],
        code_challenge_methods_supported: ['S256'],
      })
    }
    if (url === `${ISSUER}/jwks`) return Response.json({ keys: [jwk] })
    if (url === `${ISSUER}/token/revocation`) {
      revoked.push(new URLSearchParams(String(init?.body)).get('token') ?? '')
      return new Response(null, { status: 200 })
    }
    if (url === `${ISSUER}/token`) {
      forms.push(Object.fromEntries(new URLSearchParams(String(init?.body))))
      const reply = script.shift()
      if (!reply) throw new TypeError('Failed to fetch')
      if ('status' in reply)
        return new Response(JSON.stringify(reply.body), { status: reply.status })
      return Response.json({
        access_token: reply.access,
        refresh_token: reply.refresh,
        expires_in: reply.expiresIn ?? 3600,
        id_token: reply.idToken === false ? undefined : await idToken(),
      })
    }
    return new Response('not found', { status: 404 })
  }

  return {
    fetch: fetchImpl,
    script,
    forms,
    revoked,
    setSubject: (s: string) => (subject = s),
    setIssuer: (s: string) => (issuer = s),
    setClaims: (c: { email?: string; name?: string }) => (claims = c),
  }
}

export function memoryStore(
  initial: Session | null = null,
): SessionStore & { current: Session | null } {
  const store = {
    current: initial,
    async load() {
      return store.current
    },
    async save(s: Session) {
      store.current = s
    },
    async clear() {
      store.current = null
    },
  }
  return store
}

export const SESSION: Session = {
  endpoint: ISSUER,
  clientId: CLIENT_ID,
  subject: 'user-1',
  email: null,
  name: null,
  refreshToken: 'r0',
  resource: 'https://api.example',
  apiUrl: 'https://api.example',
}
