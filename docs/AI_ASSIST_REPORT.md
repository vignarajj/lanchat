# Bring-your-own-model AI assist: feasibility and risk report

Status: analysis only. Nothing in this report is built. Written after 0.5.0 on
`main` (a46c0d3). Facts about the code were read from the repository; facts
about Ollama come from its published docs; anything not yet checked on a real
device is listed in section 7.

## 1. The idea

Each person can point LAN Chat at a model of their own choosing:

- a local Ollama on their machine, or
- an existing cloud configuration they already have (any provider that offers
  an OpenAI-style `/v1/chat/completions` endpoint, plus their own API key).

The model only ever works for the person who set it up. Other people in the
room never see that AI is involved, and no message format changes.

## 2. What the code allows today

| Fact | Where | Consequence |
|---|---|---|
| The page's policy is `connect-src 'self' wss:` | `server/src/index.ts` `contentSecurityPolicy` | A browser call to Ollama or a cloud API is **blocked today**. Any browser-direct design needs an operator-controlled change to this line. |
| Scripts are same-origin only, no inline scripts except one hashed | same | An API key kept in the browser is hard to steal by injected script. A real protection worth keeping. |
| The only outbound request the server makes is the link preview, and `LINK_PREVIEWS=off` stops it | `docs/OPERATOR_RUNBOOK.md` | The operator already owns "can this install talk to the outside". An AI switch follows the same pattern. |
| `scripts/network-audit.mjs` fails on any external URL in the bundle, but allows `localhost` | script | A default of `http://localhost:11434` passes. A provider URL typed by a person is not in the bundle, so it passes too. |
| Small per-browser settings live in `localStorage` (`lanchat.profile.v1`, theme, emoji) | `profile.ts`, `theme.ts`, `emoji.ts` | AI settings can live here with no IndexedDB version bump. |
| History export and "move to another device" carry the profile and stickers | `history.ts`, `move.ts` | AI settings and keys must be kept **out** of both. |
| Messages are only sent over WebRTC DataChannels; the server relays signaling only | README, `payload-events.md` | An AI feature that stays on the device needs no protocol change. |

## 3. Where the call is made

| Option | How it works | Verdict |
|---|---|---|
| **A. Browser-direct** (recommended) | The person's browser calls the provider. The key and the text never touch the LAN Chat server. | Matches the privacy design. Needs an operator-set allow-list in the CSP (below). |
| B. Server proxy | The LAN Chat server calls the provider for the person. | Not recommended. The server would see message text and hold keys, the "no outside requests" claim ends, and it adds an SSRF surface on top of the link-preview one. |
| C. One shared room model | The operator configures one model for everyone. | Later, if ever. It is a different feature (shared cost and shared exposure). |

### The operator gate for option A

Add an operator setting, for example `AI_ORIGINS`, default **empty**:

- empty: AI settings show "turned off by the operator" and the CSP is unchanged;
- a comma-separated list such as `http://localhost:11434,https://api.example.com`:
  those origins are appended to `connect-src`.

Default-off keeps the current security posture for everyone who does nothing.
It also keeps the existing test (`server/test/static.test.ts`) valid, with new
tests for the appended origins. Avoid `connect-src https: http:`: it would let
any injected script send data anywhere.

## 4. Constraints that decide what works where

1. **Ollama's cross-origin rule.** By default Ollama accepts browser requests
   only from `127.0.0.1`/`0.0.0.0` origins. The LAN Chat page is served from
   `https://<lan-ip>:<port>`, so the person must start Ollama with
   `OLLAMA_ORIGINS` including that origin.
2. **"localhost" is per device.** Ollama binds `127.0.0.1:11434` by default. On
   a phone, `localhost` is the phone. A phone can use a cloud provider, or an
   Ollama on another machine only if that Ollama is exposed on the network
   (`OLLAMA_HOST`).
3. **Mixed content.** The page is HTTPS. Browsers generally allow calls from an
   HTTPS page to `http://localhost`/`127.0.0.1` but block them to
   `http://192.168.x.x`. So "Ollama on a LAN box" needs HTTPS in front of it.
   Not yet verified on the supported browsers (section 7).
4. **Cloud providers differ.** The OpenAI-style request shape is accepted by
   Ollama and many providers. Some providers do not allow browser calls at all
   or need special headers. Each cloud option has to be tried before it is
   listed as supported.
5. **Cloud models behind Ollama.** Ollama can route some models to its own
   cloud. Its model list marks those with a `remote_host`. The app must show
   such a model as **cloud**, not "local", because the text leaves the device.

## 5. Privacy rule that applies to every feature

Sending a message to a cloud model sends **someone else's words to a third
party**, without their say. The design rules that follow:

- Everything is **user-initiated**: a tap on one message, or a button on the
  person's own draft. No background reading of incoming messages.
- Before the first cloud use, and again when the provider changes, show what
  will be sent and to which host.
- A badge on each AI result says **Local** or **Cloud · host**.
- AI output is shown to the person and is **never** sent to peers as a
  message on its own; it only fills the composer for the person to edit and
  send themselves.
- No key, URL or AI result goes into history export or the move-to-device QR.

## 6. Features, ordered by implementation risk (lowest first)

Risk columns: **Data** = whose text leaves the device; **Wire** = protocol or
message-format change; **Store** = database change.

| # | Feature | Data | Wire | Store | Risk |
|---|---|---|---|---|---|
| 0 | **Foundation**: settings panel, provider client (streaming, timeout, cancel), "Test connection", model list, Local/Cloud badge, `AI_ORIGINS` gate | none | none | `localStorage` | Low |
| 1 | **Improve my draft**: fix grammar, shorter, friendlier, more formal; result replaces the composer text only after the person accepts | own draft only | none | none | **Lowest** |
| 2 | **Translate my draft** into a chosen language before sending | own draft only | none | none | Lowest |
| 3 | **Translate / explain one message** the person taps | one message of someone else | none | none | Low (consent notice for cloud) |
| 4 | **Describe an image / read text in it** for one received image, using a vision-capable model | one image of someone else | none | none | Low-medium (large payload, needs a vision model) |
| 5 | **Reply suggestions** for the last message: three drafts to pick from | last few messages | none | none | Medium (reads several messages) |
| 6 | **Catch me up**: summary of the unread or last N messages | many messages of others | none | none | Medium (largest exposure per tap; truncate and cap N) |
| 7 | **Search by meaning** using embeddings | the entire history | none | new vector store, DB v7, export/move must handle it | **Higher**. Allow with local providers only, never cloud. |
| 8 | **Shared "@ai" bot in a room**, visible to everyone | everyone's | new message type | yes | **Highest. Do not build.** |
| 9 | Auto-translate or auto-summarize every incoming message | everything, silently | none | maybe | **Reject.** It breaks the user-initiated rule. |

Why 1 and 2 first: they send only text the person wrote themselves, change
nothing the other side sees, and a bad model answer is harmless because the
person reads it before sending. They exercise the whole foundation (settings,
gate, client, badge) without a consent problem, so the risky pieces get proven
on the safest features.

### Suggested build order

1. Phase A: foundation (item 0) plus item 1. Ships behind `AI_ORIGINS`.
2. Phase B: items 2 and 3.
3. Phase C: item 4, then 5 and 6 once the consent notice is proven.
4. Phase D (optional, separate decision): item 7, local providers only.

Each phase is its own commit, as for 0.5.

## 7. What is not verified yet

- Browser-direct calls from the HTTPS page to `http://localhost:11434` on the
  qualified browsers (Chrome 158 on the Mac; Chromium 140 on the Pixel). Needs
  a real check, not an assumption.
- Behaviour on Edge, Firefox and Safari. These remain unverified for the app as
  a whole, so AI assist would be unverified there too.
- Which cloud providers accept browser calls with a key. Pick one or two to
  test; list only those that pass.
- Streaming through `fetch` on the Pixel.
- Model quality and speed. Small local models can be slow or poor at
  translation; the feature should show progress, allow cancel, and say which
  model answered.

## 8. How it would be tested

- Unit tests with a stub OpenAI-style server: request shape, streaming,
  cancel, timeout, error mapping, key never logged.
- Server tests: `AI_ORIGINS` empty leaves the CSP unchanged; a list appends
  exactly those origins; a bad entry is rejected at startup.
- Browser checks (Playwright, as in earlier phases) against the stub: settings
  flow, badge, consent notice, draft replace, nothing sent to peers.
- Checks that export and the move QR contain no AI settings.
- `network-audit` stays PASS.
- Real Ollama on the Mac, and a phone with a cloud provider, before any
  release note says it works.

## 9. Recommendation

Build option A (browser-direct, operator allow-list, default off), starting
with the foundation and "Improve my draft". Treat items 7 to 9 as separate
decisions. This adds no protocol change and no database change for items 0
to 6.
