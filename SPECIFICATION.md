# SpielVault preliminary specification

Status: preliminary, 2026-12-02. Nothing is built, and the vault has no GitHub remote yet.

## Purpose

Ian's Research Vault (`~/Documents/Research Vault`) is an Obsidian vault of plain
Markdown under git. It is reachable only from this Mac. Notes taken elsewhere, especially
during talks, go into Google Docs today so they are reachable away from the desk. SpielVault
makes the vault itself the place to take those notes, so the Google Docs collections can
be emptied into the vault and retired.

## Architecture

- **Storage.** A private GitHub repository holding the vault is the single source. The
  Mac, agents, and SpielVault all read and write it.
- **App.** A single static page with no backend, hosted on GitHub Pages from a separate
  public repository that holds only the app code, never notes.
- **Network.** The page talks only to `api.github.com`, which allows browser requests
  (CORS verified 2026-12-01: preflight returns `access-control-allow-origin: *`).
- **Auth.** A fine-grained personal access token limited to the vault repository, with
  Contents read and write and an expiry date, stored in each of Ian's browsers. This
  avoids the server that GitHub OAuth would need. A lost device means revoking one token.

## Devices

- **Laptop is the primary device.** Notes during a talk are typed on a laptop, so the
  editor is designed for a keyboard and a wide screen first.
- **Phone is a rare photo companion, not a vault front end.** Its only job is to get a
  photo of a slide quickly to where the laptop's note can show it. No reading, search, or
  editing on the phone.

## MVP requirements

### Editing, matched to Obsidian's defaults

- Editor on CodeMirror 6, the component Obsidian itself is built on.
- Modest inline Markdown: headings, bold, italic, `==highlight==`, bulleted, numbered,
  and task lists, quotes, inline and fenced code, links, simple tables.
- LaTeX math: `$...$` inline and `$$...$$` display, rendered with MathJax, which is what
  Obsidian uses. KaTeX differs at the edges, so it is ruled out. MathJax is bundled with
  the app, not loaded from a CDN.
- Links: `[[wikilinks]]` render as clickable in preview, resolved by file name. No link
  autocomplete, graph, or link-target editing.
- Frontmatter is preserved untouched on every save.

### Images

- On the laptop: paste (including screenshots) and file upload.
- Saved the way Obsidian saves pasted images: named `Pasted image YYYYMMDDHHmmss.<ext>`,
  embedded as `![[...]]`, placed in the attachment folder named in
  `.obsidian/app.json` (`attachmentFolderPath`).
- Compressed before upload: downscaled to about 1600 px on the long side and re-encoded;
  HEIC from iPhones converted to JPEG.
- Stored in git in `Attachments/`. See "Image storage" below.

### Phone photo companion

- The phone opens straight to the camera: one tap to open, one to shoot. Nothing else is
  on the page.
- Uploads queue in the browser and retry until they succeed, so a weak signal never
  costs a photo or holds up the next shot.
- The phone uploads the compressed photo to `Attachments/` and never writes to a note.
  This avoids a conflict with the unsaved text being typed on the laptop at the same time.
- The laptop editor shows a tray of photos uploaded since the current note was opened,
  found by polling `Attachments/`. Clicking a photo inserts its `![[...]]` embed at the
  cursor, and the laptop's normal save commits it.
- A photo never inserted stays in `Attachments/` and is listed for the agent that sweeps
  `Inbox/`.

### Capture

- A "new note" action creates a dated note in `Inbox/`.
- A talk template: title, speaker, event, date, then free notes and images.
- Agents later file inbox notes into the vault proper (Ideas, Techniques, People links,
  References) under the vault's rules.

### Reliability

- Drafts save continuously in the browser (IndexedDB) and survive closing the tab or
  losing the network. Conference Wi-Fi is the expected failure.
- Commits are debounced: one commit when editing pauses or the note is left, not per
  keystroke.
- Never overwrite. A save sends the blob SHA the note was opened at; if the note changed
  upstream since (an agent's commit or an edit from the Mac), the save stops and shows
  both versions.

### Reading and search

- The app caches a snapshot of the vault (Git trees and blobs API) in the browser, so
  notes are readable offline and full-text search runs locally. The vault is about 500
  small text files, so this is cheap.
- The archive download host (`codeload.github.com`) is not CORS-enabled, so the snapshot
  is built from the trees and blobs API rather than a tarball.

### Scope limits for the MVP

- Create and edit only. Rename, move, and delete stay in Obsidian or with agents, because
  Obsidian rewrites links on rename and a web editor cannot do that safely.
- Not in the MVP: callouts, footnotes, embeds other than images, Bases views, graph.

### Security

- No third-party scripts at runtime; all dependencies bundled. A strict Content Security
  Policy limiting network access to `api.github.com`.
- The token never leaves the browser except in requests to `api.github.com`.

## Image storage

| Option | For | Against | Decision |
|---|---|---|---|
| A. Git-tracked in `Attachments/`, compressed | Obsidian-native; works through `api.github.com`; one source | History grows permanently: about 90 to 180 MB a year at 20 slide photos a talk and 30 talks a year | MVP |
| B. GitHub Release assets | Up to 2 GiB per file; repository stays text-only | Uploads go to `uploads.github.com`, whose preflight returned 400 with no CORS headers (tested 2026-12-02), so a browser cannot upload. Asset bytes are served from `release-assets.githubusercontent.com` with no CORS headers, and private-repo assets need auth, so the page cannot display them. Obsidian cannot render them. | Only with a relay (for example a Cloudflare Worker) plus a local mirror for Obsidian; beyond MVP |
| C. Separate private attachments repository | Keeps the vault repository small | Obsidian resolves it only if cloned inside the vault folder | Migration path if A grows too large |

## Beyond MVP

- **iOS capture.** An iOS Shortcut on the home screen or Action button that takes the
  photo, resizes it, and uploads it straight to `api.github.com`, using the native camera.
  The MVP's phone capture is the web page, which works on any phone.
- **Release-asset image storage** through a relay, if git-tracked images grow too large
  (option B above).
- Callouts, footnotes, non-image embeds, Bases views, graph.

## Changes needed in the vault's own rules

- Allow `Inbox/` for raw, unfiled captures, as the one exception to "state current fact."
- Allow images in `Attachments/` and set Obsidian's attachment folder to match. The vault
  holds no attachments today; PDFs are linked by `file://`.
- Name the private GitHub repository as an approved home in the rule that nothing leaves
  the machine without Ian's say.
- Agents pull before writing and push after committing.

## Open questions


- Which workspace owns sweeping `Inbox/`: the Research Manager or the Personal Assistant?
- Does the Mac's Obsidian sync through the Obsidian Git plugin, or only through agents?
- Custom domain for the GitHub Pages site, or the default `*.github.io`?
- "SpielSoft" as a project family (SpielGantt, SpielVault) is not yet recorded in the
  Profile's `conventions.md`.

## Prior art, checked 2026-12-01

None meets all four needs: private GitHub repository as the only storage, usable from a
phone browser, no server to run, simple note-taking.

- [Obsidita](https://github.com/loft17/Obsidita): wikilinks and phone use, but needs an
  always-on server holding its own vault copy synced to GitHub.
- [Pages CMS](https://pagescms.org/): edits the repository directly with a free hosted
  version, but is a schema-driven website CMS without wikilinks, and a third party gets
  access to the repository.
- [coisas](https://github.com/fiatjaf/coisas): a static client-side GitHub Markdown
  editor, the closest in shape; old, with phone support and auth unverified.
- github.dev: works today, but is clunky on a phone and links do not navigate.
- Self-hosted wrappers of a local folder: [ObsiDeck](https://github.com/OPS-NC/ObsiDeck),
  [obsidian-web-vault](https://github.com/KallerTobias/obsidian-web-vault).

## References

- [GitHub REST API: release assets](https://docs.github.com/en/rest/releases/assets)
- [octokit/rest.js issue 3: uploads and archives blocked by CORS](https://github.com/octokit/rest.js/issues/3)
