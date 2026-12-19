# LAN Chat 0.7 — bring-your-own-model AI assist (first slice)

Agreed scope for the release after 0.6. It builds the first slice of
`docs/history/AI_ASSIST_REPORT.md`: the foundation plus **Improve my draft**. Each
phase lands as its own commit, with tests, typecheck, svelte-check, docs and a
browser check, as in 0.5 and 0.6. No protocol change and no database change.

## 1. Requirement, as understood

1. A person can connect the app to a model of their own: a **local Ollama** on
   the same device, or **one cloud provider** with an OpenAI-style API.
2. Their own draft can be improved with one tap (fix grammar, shorter,
   friendlier, more formal). The result replaces the draft only after the
   person accepts it.
3. A server does nothing new unless its operator allows it. Default: AI is off
   and the security policy is exactly what it is today.

## 2. Decisions (agreed)

| Question | Decision |
|---|---|
| First release scope | Foundation (report item 0) plus **Improve my draft** (item 1). Translate and the rest follow in later releases. |
| Providers | Local Ollama, plus one OpenAI-style cloud provider. A provider is listed as supported only after a real browser call passes. |
| Who turns it on | The operator, with `AI_ORIGINS` (default empty). Empty means off: the settings say "turned off by the operator" and the CSP is unchanged. |

The call is made by the person's browser. The LAN Chat server never sees a
draft, a key or an answer (option A in the report).

## 3. Design

### 3.1 Operator gate (server)

- `AI_ORIGINS` is a comma-separated list of origins (`scheme://host[:port]`,
  no path). Each entry is appended to `connect-src`, after `'self' wss:`.
- A bad entry (path, query, wildcard, credentials, unknown scheme, duplicate,
  more than 10) stops the server at startup with a clear message naming it.
  `https:`/`http:` alone and `*` are refused. `http://` is accepted only for
  loopback hosts (`localhost`, `127.0.0.1`, `[::1]`): browsers block an HTTPS
  page from calling plain http elsewhere, so allowing it would only open a
  policy hole.
- `/health` reports `aiOrigins` (the list, empty by default) so the app can
  tell "off", "on" and which origins are allowed. No secret is involved.
- Empty list: the CSP string stays byte-identical to 0.6.

### 3.2 Settings (client)

- Settings → **AI assist**: provider (Ollama, or a named OpenAI-style cloud),
  base URL, model, key (cloud only), **Test connection**.
- The base URL must be one of `aiOrigins`; if it is not, the screen says which
  origin to ask the operator to add. It never tries the request.
- Stored in `localStorage` under its own key. The API key is **kept in memory
  for the tab** unless the person ticks "Remember on this device"; the screen
  says plainly that a remembered key sits in this browser's storage.
- Excluded from history export, the all-chats export and the move-to-device QR.

### 3.3 Provider client

- Ollama: `GET /api/tags` for the model list; chat through the OpenAI-style
  `POST /v1/chat/completions`, streamed. Cloud providers use the same shape.
- Timeouts: 60 s to the first response (a cold local model can be slow), 30 s
  of silence while an answer streams, 180 s in all. Cancel at any time; one
  request at a time. The draft is capped at 4,000 characters and the answer
  at 20,000.
- A fixed error set with plain messages: not allowed by the operator, no model
  chosen, busy, too long, unreachable (which also covers a browser block, since
  `fetch` cannot tell them apart, so the message names `OLLAMA_ORIGINS`),
  rejected key, unknown model, rate limited, server error, unreadable answer,
  timed out, cancelled. A key is never logged, never put in a URL or body, and
  is redacted from any provider message that echoes it.
- Requests carry no cookies and no referrer, and send the key only as a bearer
  header, only when one is set.
- **Local or Cloud:** a loopback host is Local. Any other host is
  **Cloud · host**. An Ollama model that lists a `remote_host` is **Cloud ·
  that host**, because the text leaves the device.

### 3.4 Improve my draft (client)

- A button in the composer, enabled when there is a draft. The person picks
  Fix grammar, Shorter, Friendlier or More formal.
- Before the first cloud use, and again when the provider changes, a notice
  shows what will be sent (the draft only) and to which host.
- The answer streams into a preview with the badge (Local, or Cloud · host).
  **Use this** replaces the draft; **Discard** keeps it. Nothing is sent to
  anyone by the feature, and Cancel works while it runs.
- Only the person's own draft is ever sent. No incoming message is read.

## 4. What is not in scope

- Translate, explain a received message, reply suggestions, catch-me-up,
  image description, search by meaning (report items 2 to 7).
- A shared `@ai` bot or automatic translation or summaries (items 8 and 9).
- A server proxy for model calls, or one model shared by a room.
- Any protocol, schema, export or move-QR change.

## 5. Phases

| # | Phase | Scope |
|---|---|---|
| A | Server: `AI_ORIGINS` | Parse and validate the list, append to `connect-src`, refuse bad entries at startup, report `aiOrigins` in `/health`. Tests that an empty list leaves the CSP unchanged. Runbook. |
| B | Client: settings and provider client | AI settings store (memory key by default), origin check against `aiOrigins`, provider client (model list, streaming chat, timeout, cancel, error mapping, Local/Cloud classification) with tests against a stub OpenAI-style server. |
| C | Client: screens | Settings → AI assist with Test connection and the badge; the composer's Improve my draft with the cloud notice, streaming preview, Use this and Discard. |
| D | Verification and docs | Browser run against the stub (settings, off by default, origin not allowed, badge, notice, draft replaced only on accept, nothing sent to a peer, export and move QR free of AI settings); real local Ollama on the Mac; one cloud provider with the owner's key; `network-audit`; docs and release notes. |

Release is a separate step, after the phases pass.

## 6. Acceptance

- With `AI_ORIGINS` empty: the CSP is unchanged, the settings say it is off,
  and no request leaves the page.
- With an allowed Ollama origin: Test connection lists models; Improve my
  draft streams a result; Use this fills the composer; nothing is sent until
  the person sends it.
- The badge says Local for loopback and Cloud · host otherwise, including an
  Ollama model that is routed to a cloud.
- A key never appears in an error, in storage unless "Remember" is ticked, in
  an export or in the move QR.
- Cancel and timeout stop the request and leave the draft untouched.
- All existing browser checks (phases 1, 2, C, D, E) still pass; `network-audit`
  stays PASS.

## 7. Verification status

Verified (phase D, Chrome 158 on the Mac):

- The HTTPS page called a real local Ollama (`http://localhost:11434`), listed
  its 19 models, streamed an improvement from `qwen2.5:7b` in about 3 seconds
  and filled the composer only on Use this. A model routed to Ollama's cloud
  (`ergo:cloud`) was badged Cloud · ollama.com.
- Ollama's default cross-origin rule: `https://localhost:<port>` is allowed,
  `https://<lan-ip>:<port>` gets 403 (shown as "Could not reach the model",
  with the `OLLAMA_ORIGINS` hint). With `OLLAMA_ORIGINS` set to the LAN origin
  (a second Ollama on another port) the same page connected.
- Stub server run (57 checks), earlier browser checks (phases 1, 2, 0.6 C, D)
  and `network-audit` pass.

## 8. Not verified yet

- One cloud provider with a key: the owner names one and supplies the key for
  the check. A key is never put in the repo or a test.
- Chromium 140 on the Pixel, Safari, Firefox and Edge; streaming through
  `fetch` on a phone.
- On a phone `localhost` is the phone. A phone can use a cloud provider, or an
  Ollama on another machine only if that Ollama is exposed on the network
  and reachable over HTTPS.
- Quality and speed of small local models beyond the one tried.
