# Feedback endpoint

"Send feedback" at the foot of the sidebar posts the user's message to the
website, not to the data server: it works signed out, and in builds that sync
with someone's own server.

The app sends it; the website receives it. This page is the contract between
the two.

## Request

```
POST https://knorky.com/api/feedback
Content-Type: application/json
Accept: application/json
```

```json
{
  "message": "The week bar is great. Could it start on Sunday?",
  "from": { "email": "ada@example.com", "name": "Ada Lovelace" },
  "app": { "version": "0.1.2", "platform": "desktop", "locale": "de" }
}
```

| Field          |                                                                                                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `message`      | Trimmed, 1 to 5000 characters (`FEEDBACK_MAX_LENGTH`, `src/feedback/send.ts`).                                                                                                     |
| `from`         | Name and email of the signed-in account, either may be `null`. `null` as a whole when the user ticked "Send anonymously" or is signed out: then nothing in the request names them. |
| `app.version`  | The app's version (`package.json`).                                                                                                                                                |
| `app.platform` | `"web"` or `"desktop"`.                                                                                                                                                            |
| `app.locale`   | The app's language, `"en"` or `"de"`.                                                                                                                                              |

`from` is what the user's account says; the app does not prove it. Treat it as
a reply address, not as an identity.

## Response

- **2xx**: received. The body is ignored; `204 No Content` is enough.
- **Anything else**, or no answer within 15 seconds: the dialog says it could
  not send and keeps the text, so the user can try again.

The endpoint should answer `400` for a missing or too long `message`, and rate
limit by IP, since anyone can post to it.

## CORS

The web app posts from its own origin with the browser's `fetch`, so the
endpoint must answer the preflight:

```
Access-Control-Allow-Origin: https://app.knorky.com
Access-Control-Allow-Methods: POST, OPTIONS
Access-Control-Allow-Headers: Content-Type, Accept
```

The desktop app sends from Rust (Tauri's http plugin), where CORS does not
apply. Its permission names the exact URL in
`src-tauri/capabilities/default.json`.

## Another address

A build can send feedback elsewhere with `VITE_KNORKY_FEEDBACK_URL`
(`feedbackUrl()`, `src/config/hosted.ts`). For the desktop app, that URL must
also be added to the http permission above, or Tauri refuses the request.
