// What the local Logto shows end users: the sign-up form (username, email,
// password, with the email confirmed by a code), the email connector that
// sends that code, and the Account Center (the profile page where users change
// their password, username and email). Locally the email goes to Mailpit
// (`docker compose --profile dev up -d`), never to a real inbox.
//
// Every call is idempotent: running it again brings a changed setting back.
// A production Logto is set up by hand, with the same values: see "Sign-up
// and the profile page" in docs/logto-setup.md.

const SMTP_CONNECTOR = 'simple-mail-transfer-protocol'

/** Every kind of email Logto can send with a code; one plain-text template each. */
const USAGE_TYPES = [
  'Register',
  'SignIn',
  'ForgotPassword',
  'Generic',
  'BindNewIdentifier',
  'UserPermissionValidation',
  'MfaVerification',
  'BindMfa',
  'OrganizationInvitation',
]

function templates(appName) {
  return USAGE_TYPES.map((usageType) => ({
    usageType,
    contentType: 'text/plain',
    subject: `${appName} verification code`,
    content: `Your ${appName} verification code is {{code}}. It is valid for 10 minutes.`,
  }))
}

/** The SMTP connector, pointed at Mailpit inside the compose network. */
async function ensureEmailConnector(env, api) {
  const config = {
    host: 'mailpit',
    port: 1025,
    // Mailpit takes any login (MP_SMTP_AUTH_ACCEPT_ANY); the connector
    // insists on one.
    auth: { type: 'login', user: 'logto', pass: 'local-only' },
    fromEmail: `no-reply@${env.slug}.test`,
    templates: templates(env.appDisplayName),
  }
  const connectors = await api('GET', '/connectors')
  const found = connectors.find((c) => c.connectorId === SMTP_CONNECTOR)
  if (found) {
    await api('PATCH', `/connectors/${found.id}`, { config })
    return
  }
  await api('POST', '/connectors', { connectorId: SMTP_CONNECTOR, config })
}

/**
 * Sign-up asks for a username, a password and an email address, and confirms
 * the email with a code before the account exists. Sign-in takes either the
 * username or the email, with the password.
 */
async function ensureSignUp(api) {
  await api('PATCH', '/sign-in-exp', {
    signUp: {
      identifiers: ['username'],
      password: true,
      verify: true,
      secondaryIdentifiers: [{ identifier: 'email', verify: true }],
    },
    signIn: {
      methods: [
        {
          identifier: 'username',
          password: true,
          verificationCode: false,
          isPasswordPrimary: true,
        },
        { identifier: 'email', password: true, verificationCode: false, isPasswordPrimary: true },
      ],
    },
  })
}

/**
 * The Account Center at `<login server>/account`: Logto's own profile page.
 * Users change their name, username, email (confirmed by a code to the new
 * address) and password (after entering the current one), and see their
 * sessions. Everything else stays off.
 */
async function ensureAccountCenter(api) {
  await api('PATCH', '/account-center', {
    enabled: true,
    fields: {
      name: 'Edit',
      username: 'Edit',
      email: 'Edit',
      password: 'Edit',
      session: 'Edit',
    },
  })
}

export async function prepareExperience(env, api) {
  // The connector first: Logto refuses an email sign-up without one.
  await ensureEmailConnector(env, api)
  await ensureSignUp(api)
  await ensureAccountCenter(api)
}
