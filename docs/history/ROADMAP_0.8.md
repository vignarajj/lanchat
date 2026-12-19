# LAN Chat 0.8: developer tools

## 1. Goal

Make LAN Chat good for sharing code, commands, logs and errors between
developers on one network, without a cloud service, a protocol change or a
database change. Eight features, one commit each.

## 2. Feasibility

**High.** Seven features are browser-only. The eighth uses the AI assist
service that 0.7 already ships. Confidence is high for 1 to 7. For 8 the
logic can be tested against a stub; quality of explanations depends on the
person's local model.

## 3. Stack and repository

- pnpm workspace, Node 26, Svelte 5, Vite, Tailwind 4, Vitest.
- Checks (as CI): `pnpm test`, `pnpm typecheck`,
  `pnpm --filter @lanchat/app check`, `pnpm --filter @lanchat/app build`,
  `pnpm network:audit`.
- Pure logic lives in `app/src/lib/*.ts` with a test beside it. Screens not
  needed at first view are lazy chunks listed in `screens.ts`.
- Strict Content Security Policy, one origin, black-and-white interface with
  colour only where it carries meaning.

## 4. Assumptions

- No new dependency. Highlighting is a small tokenizer of our own, so it adds
  no third-party code and stays a few KiB.
- A message keeps its wire format. Code fences are read from `text` when it is
  shown, so older app versions still receive the same message, as plain text.
- "Explain this" runs only on a model on this device.

## 5. Risks

| Risk | Impact | Mitigation | Detected by |
|---|---|---|---|
| Message text turned into HTML becomes a script injection path | High | Escape every character before building markup; only our code adds elements; tests with hostile input | `code.test.ts`, existing `rich.test.ts` |
| A backtick in ordinary prose is read as code | Low | Inline code needs a closing backtick on the same line; an unclosed fence stays plain text | unit tests |
| Large file or message freezes a phone | Medium | Size and line caps on preview and highlighting | unit tests, browser check |
| Someone else's words reach a cloud model | High | The service itself refuses a non-local target, including an Ollama model routed to a cloud | `ai-service.test.ts` |
| Search shows a message that has disappeared | Medium | Skip tombstones and expired records; rerun after a sweep | `search.test.ts` |
| Enter no longer sends while a fence is open | Low | Ctrl or Cmd + Enter always sends | browser check |

## 6. Approaches considered

For code in messages:

1. **Read fences when showing (chosen).** No wire or storage change; works on
   history already saved. Previews show the backticks.
2. Convert to `rich` when sending. Needs the composer to rewrite what was
   typed and does nothing for older history.

For highlighting: our own tokenizer (chosen, small, covers common languages
roughly) against a bundled library (fuller grammar, a new dependency and a
much larger download).

## 7. Phases

Every phase is one commit that passes all checks and can be reverted by
itself, except where a dependency is stated.

### Phase 0: baseline
- Branch `feat/developer-tools`; record the checks passing before any change.
- Commit this plan.

### Phase 1: copy and wrap on code blocks
- `code-blocks.ts`: a Svelte action that gives each `<pre>` in a message a bar
  with **Copy** and **Wrap**.
- The code editor stores new lines as `<br>` or `<div>`, so copy reads the
  block with the same line rules as `plainText`, not `textContent`.
- Success: copy puts exactly the code on the clipboard, line breaks included;
  wrap toggles between wrapped and sideways scrolling; the message box is
  untouched.
- Tests: action on a DOM fragment. Not yet: highlighting.

### Phase 2: typed fences and backticks
- `code.ts`: split text into prose, inline code and fenced blocks (with an
  optional language), and build escaped HTML. Used for plain messages; inline
  backticks also apply inside formatted messages, outside existing code.
- Composer: Enter adds a line while a fence is open.
- Depends on 1 (blocks get the same bar).
- Tests: parser, hostile input, links not made inside code.

### Phase 3: long paste as a file
- When a paste is longer than 60 lines or 4 KiB, offer **Send as a file** or
  **Paste as text**. The file is `pasted-….txt` (`.json` or `.diff` when the
  content clearly is).
- Offline or a transfer in progress: say why sending a file is not possible.
- Tests: threshold and file naming.

### Phase 4: text, code, log and diff preview
- `previewKind` gains `text`. The viewer shows line numbers, a wrap toggle,
  Copy, and tinted added and removed lines in a diff. The file card gets an
  **Open** button, and the viewer's types and labels learn the new kind.
- Browsers call a `.ts` file `video/mp2t`. A `.ts` or `.mts` file of 1 MiB or
  less is treated as text; the NUL check rejects a real video stream.
- A declared `text/html` or SVG type stays without a preview, whatever the
  name, as the existing tests require. The one expectation that changes is
  that `notes.txt` now previews.
- Caps: 1 MiB and 5,000 lines shown; a file with NUL bytes is not shown.
- SVG stays without a preview. Content is only ever set as text.
- Tests: kinds, caps, binary detection.

### Phase 5: search message history
- `search.ts`: case-insensitive match over stored messages, newest first, at
  most 50 results; skips system lines, stickers and disappeared messages.
- The Chats search box lists matching messages under matching names. Choosing
  one opens the chat, scrolls to the message and marks it briefly.
- Messages are already in memory in the direct and group managers, so search
  reads those and adds no database query.
- Jumping to a message must win over the chat's own scroll to the newest one.
- Tests: matching, skipping, snippet.

### Phase 6: syntax highlighting
- `highlight.ts`, loaded only when a code block with a known language is on
  screen: JavaScript and TypeScript, JSON, Python, shell, C-style languages,
  Go, Rust, SQL, YAML, diff.
- Monochrome: weight, slant and dimming. Language from the fence tag, or a
  guess only for JSON, diff and a shebang line.
- A formatted `<pre>` holding bold text or links is left as written, so no
  formatting is lost.
- Depends on 1 and 2; used by 4. Limit: 20,000 characters per block and
  200,000 per file.
- Tests: tokens rebuild the source exactly.

### Phase 7: local developer tools
- A lazy panel above the message box: format or minify JSON, decode a JWT
  (signature not checked), Base64 and URL encode or decode, convert a
  timestamp. **Copy** or **Put in message** (as a code block).
- Nothing is sent or stored; closing the panel forgets what was typed.
- Depends on 2, which makes the inserted fence show as a code block.
- Tests: each conversion and its error message.

### Phase 8: explain an error with a local model
- `AiService.explain` refuses unless the target is Local after the model list
  is read, and for Ollama unless the model is in that list. Input is cut to
  the last 4,000 characters, and the panel says so.
- The 0.7 promise "no incoming message is read" now has one exception, started
  by the person and kept on the device. README and the runbook say so.
- **Explain** appears on code blocks and in the tools panel only when AI
  assist is ready and Local. The answer is shown as plain text and is never
  sent to the chat.
- Depends on 1 and 7.
- Tests: cloud and routed-cloud targets refused with no request made.

### UI pass
After phase 8: one design pass over the new surfaces, phone and desktop, light
and dark, as its own commit.

**Order:** 0 → 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → UI pass.

**Checking in a browser:** two identities on one machine use two origins
(`localhost` and `127.0.0.1`), which keeps their storage apart.

**Rollback:** nothing changes on the wire or in the database, so reverting a
commit, or running 0.7 against the same history, is safe.

`pnpm network:audit` rewrites `results/phase6-network-audit.json`; that file is
put back and not committed.

**Not in this work:** terminal or CI posting, a version number change, a
release, a push.

## 8. Status

| Phase | Work item | Status | Commit |
|---|---|---|---|
| 0 | Baseline and plan | Done | this commit |
| 1 | Copy and wrap | Done | `feat(chat): copy and wrap code blocks` |
| 2 | Fences and backticks | Done | `feat(chat): show typed fences and backticks as code` |
| 3 | Long paste | Done | `feat(chat): offer a long paste as a file` |
| 4 | File preview | Done | `feat(files): preview text, code, log and diff files` |
| 5 | Search | Done | `feat(search): search message history` |
| 6 | Highlighting | Done | `feat(chat): highlight code, loaded only when shown` |
| 7 | Developer tools | Done | `feat(chat): add local developer tools` |
| 8 | Explain | Done | `feat(ai): explain code and errors with a local model` |
| UI | Design pass | Done | `style(ui): polish the developer tools` |

Fixes after testing with a real local model: Ollama is asked not to think (a
thinking model could use its whole output limit and answer nothing), search
results drop the code marks, and files over 1 MiB offer only Save.

Checked in headless Chrome with two people against the built app and the real
server, at 1280×800 and 390×844, light and dark, with a stand-in model. Not
checked: a physical phone, Safari or Firefox, and a real model's answers.

## 9. Plan review

Checked against the code before work started. Verdict: **ready, with the fixes
below folded into the phases above**.

| Found | Phase |
|---|---|
| Copying a formatted code block would lose line breaks | 1 |
| `.ts` files would be shown as video | 4 |
| HTML and SVG must stay without a preview; one existing test changes | 4 |
| Jumping to a search result would be overridden by auto-scroll | 5 |
| Highlighting could drop formatting inside a code block | 6 |
| Phase 7 depends on phase 2 | 7 |
| The documented AI privacy promise changes | 8 |

Not verifiable beforehand: how well a particular local model explains an error,
and behaviour on a physical phone.

## 10. Definition of done

- All eight work between two devices in a browser, with screenshots checked.
- All CI checks pass; `network:audit` reports no new reference. It already
  reports REVIEW before this work, for the composer's `https://` link
  template, which is not an outside request.
- No change to the wire protocol, database version or CSP.
- README, user guide and release notes describe the features.
- One commit per phase; nothing pushed.
