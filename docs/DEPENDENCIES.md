# Dependency and license inventory

Generated 2026-12-15T09:49:28.317Z by `pnpm licenses:report`.
Full machine-readable inventory: `docs/dependencies.json` (126 package-version entries).

## Direct dependencies

| Package | Version | Scope | License |
|---|---|---|---|
| @sveltejs/vite-plugin-svelte | 6.2.4 | build/test | MIT |
| @tailwindcss/vite | 4.3.5 | build/test | MIT |
| @types/node | 26.6.11 | build/test | MIT |
| @types/ws | 8.18.2 | build/test | MIT |
| dompurify | 3.5.1 | runtime | (MPL-2.0 OR Apache-2.0) |
| esbuild | 0.28.2 | build/test | MIT |
| fake-indexeddb | 6.2.8 | build/test | Apache-2.0 |
| idb | 8.0.4 | runtime | ISC |
| jsdom | 31.0.1 | build/test | MIT |
| jsqr | 1.4.0 | build/test | Apache-2.0 |
| marked | 18.4.0 | runtime | MIT |
| pdfjs-dist | 6.5.438 | runtime | Apache-2.0 |
| svelte | 5.60.0 | runtime | MIT |
| svelte-check | 4.7.9 | build/test | MIT |
| tailwindcss | 4.3.5 | build/test | MIT |
| tsx | 4.23.15 | build/test | MIT |
| typescript | 5.9.3 | build/test | Apache-2.0 |
| uqr | 0.1.3 | runtime | MIT |
| vite | 7.3.8 | build/test | MIT |
| vitest | 4.1.12 | build/test | MIT |
| ws | 8.23.1 | runtime | MIT |

## License families present

- (MPL-2.0 OR Apache-2.0)
- Apache-2.0
- BSD-2-Clause
- BSD-3-Clause
- BlueOak-1.0.0
- ISC
- MIT
- MPL-2.0

No copyleft (GPL/AGPL/LGPL) license appears in the inventory. Runtime payloads
are the bundled app (the runtime packages above, compiled into `app/dist`) and
the `ws` server dependency; all other direct dependencies are build/test
tooling. DOMPurify is dual-licensed (MPL-2.0 or Apache-2.0) and is used under
Apache-2.0.

## pdf.js data files

The PDF viewer ships pdf.js data files in `app/dist/pdfjs/`, each folder with
its license text:

- `cmaps/`: Adobe CMaps, BSD-3-Clause.
- `standard_fonts/`: Foxit fonts from PDFium, BSD-3-Clause. The Liberation
  fonts in pdfjs-dist (GPLv2 with a font exception) are not shipped; pdf.js
  uses the device's fonts instead.
- `iccs/`: ICC profile, CC0-1.0.
- `wasm/`: OpenJPEG (BSD-2-Clause), PDFium JBIG2 (BSD-3-Clause), qcms (MIT),
  with pdf.js wrappers under Apache-2.0. QuickJS (PDF scripting) is not shipped.
