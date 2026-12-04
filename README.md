# SpielVault

SpielVault is a note editor for [Obsidian](https://obsidian.md) vaults that runs
in a web browser. It lets you take notes in your vault from any computer: in a
seminar, at a conference, or anywhere else away from the machine where Obsidian
lives. It writes plain Markdown notes and image files that Obsidian reads exactly
as if Obsidian had written them.

A vault can live in either of two places:

- **A local folder.** In desktop Chrome, SpielVault edits the vault folder on your
  disk directly. It needs no network, no account, and no Git.
- **A private GitHub repository.** On any computer, SpielVault reads and writes the
  vault through GitHub's API using a token that you create and control. Obsidian
  on your own machine picks up the changes when it pulls from the repository.

A companion camera page turns a phone into a slide camera. Photos go straight to
the vault's attachment folder, and the laptop editor offers each new photo for
insertion into the note you are writing.

SpielVault has no server of its own. The app is a set of static files. Your notes
and your token go only between your browser and `api.github.com`.

## What it does

- **Obsidian-style editing.** The editor is built on CodeMirror 6, the same editor
  Obsidian uses. Like Obsidian's Live Preview, it renders Markdown and LaTeX math
  (MathJax) in place and reveals the source where the cursor is.
- **Your vault's structure.** Folders appear as a tree, as in Obsidian's file
  explorer. A note created in a folder is saved there.
- **Search and links.**
  - Full-text search covers the whole vault and shows the line that matched.
  - Typing `[[` suggests notes, their aliases and, after `#`, their headings, and
    inserts an Obsidian internal link.
  - Links open their note, including links to a heading or a block. A link to a
    note that does not exist yet creates it, as in Obsidian.
  - **Back** and **Forward** return to notes you visited, with the cursor, scroll
    position and undo history where you left them.
- **Dated notes and templates.** A new note starts from one of your Obsidian
  templates, or else records today's date in a `date` property.
  Properties (frontmatter) can be viewed and edited in a panel above the note.
- **Images the Obsidian way.**
  - Pasting or attaching an image saves it with Obsidian's `Pasted image …` name,
    in the folder your Obsidian attachment setting names.
  - The image is embedded with `![[…]]` at once, and uploads in the background.
    If the vault is unreachable, the image waits on this device and uploads later.
  - Large photos are reduced to 1600 pixels on the long side, and iPhone HEIC
    photos are converted to JPEG.
- **Offline-safe.** Edits are stored in the browser within moments of typing, before
  they are sent to the vault. Stored edits survive a closed tab, a crash, or
  conference Wi-Fi. If a note changed elsewhere while you were editing, both
  versions are kept.

SpielVault does not rename, move, or delete notes. Obsidian updates links when it
does those things, and a web editor cannot do that safely. Use Obsidian for them.

## Getting started

Choose one of three ways to run SpielVault. All three run the same app.
The SpielVault magpie icon identifies the editor and camera browser tabs and
saved home-screen bookmarks.

### Use the hosted editor (no installation)

Open **<https://spielsoft.github.io/SpielVault/>** and bookmark it. The phone camera
is at **<https://spielsoft.github.io/SpielVault/capture.html>**.

Choose **Try the sample vault** to explore without connecting anything. To use
your own vault, see "Connect a private GitHub vault" below. Once the browser has
cached the app on a first visit, the hosted editor also opens without a network
connection. When a new version has downloaded, a notice at the top of the page
asks you to reload.

### Run a downloaded copy

1. Download this repository, either with **Code → Download ZIP** on GitHub or with
   `git clone https://github.com/spielsoft/SpielVault.git`.
2. Open `index.html` in your browser and bookmark it.

The app is already built, so there is nothing to install. To edit a local vault
folder, open `index.html` (or the hosted editor) in desktop Chrome, choose
**Open folder as vault**, and select your vault folder. To try this safely
first, use a copy of the synthetic [test-vault](test-vault/).

### Host your own copy on GitHub Pages

Publishing your own copy puts the editor at an address you control and lets you
choose when to update it.

1. Put [`.github/workflows/pages.yml`](.github/workflows/pages.yml) in the
   repository that will host the site. This repository already has it. To host
   from your vault repository instead, add just that one file on its default
   branch.
2. In that repository, open **Settings → Pages → Build and deployment**, and set
   **Source** to **GitHub Actions**.
3. Open **Actions → Publish SpielVault → Run workflow**. Choose the SpielVault
   revision to publish. A commit SHA pins a known version.
4. Open the address the workflow reports and bookmark it. Run the workflow again
   when you want to update.

The hosted editor at `spielsoft.github.io/SpielVault` republishes itself on every
push to `main`. A copy of the workflow in your own repository never runs on its
own, so your site changes only when you choose.

The workflow publishes only the app's files, never vault content, even when it
runs from a vault repository.

- **Plans.** GitHub Free can publish Pages only from a public repository. Hosting
  from a private repository requires a plan that supports it.
  [GitHub Pages availability](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)
- **Shared origin.** All project sites under the same `owner.github.io` share one
  browser origin, so they can read each other's stored data. Store a remembered
  token only on a hostname whose other sites you trust.

To host anywhere else, run `npm run package:web` and copy the contents of
`dist/SpielVault-web.zip` to any HTTPS site.

## Browser support

| Task | Browsers |
| --- | --- |
| Edit a local vault folder | Desktop Chrome and other Chromium browsers (Edge, Brave, Arc) |
| Edit a GitHub vault | Chrome, Safari, Firefox, Edge |
| Phone camera | Safari on iPhone, Chrome on Android |

Safari and Firefox cannot write to a folder on disk from a web page. They can open
the sample vault and GitHub vaults. So far the editor has been tried only in Chrome
and Safari on macOS. The other browsers listed are expected to work, because they
support the features SpielVault relies on, but have not been tested.

## Connect a private GitHub vault

Your vault must be in a private GitHub repository. SpielVault refuses public ones.
If your vault is not on GitHub yet, the community
[Obsidian Git](https://github.com/Vinzent03/obsidian-git) plugin or plain `git`
can put it there and keep your machine in sync.

1. In SpielVault, choose **Open vault**, or open the camera page, and enter the
   repository as `owner/repository`.
2. Follow **Create a token on GitHub**. On GitHub:
   - Choose **Only select repositories**, and select only the vault.
   - Set **Contents** to **Read and write**.
   - Choose an expiration, then generate the token.
3. Paste the token into SpielVault and connect.
   - To stay connected after closing the page, first tick **Remember token in this
     browser** in the editor, or **Remember access on this device** on the phone.
   - Give each device its own token, so you can revoke one device without
     affecting the others.
4. When a token expires, reconnect the same repository with a new one.
   **Disconnect** forgets the token in that browser. To revoke a token, delete it
   on GitHub under **Settings → Developer settings → Personal access tokens**.

The token is sent only to `api.github.com`. Without remembering, it lives only in
the open page. With remembering, the browser keeps it in its own storage for the
site you opened SpielVault from. The page's Content Security Policy blocks it from
contacting any other server.

## Writing notes

- **Folders.** Use the **+** beside a folder to add a note or a subfolder there.
- **New notes.** **+ New note** uses the folder selected in the tree, or else the
  folder Obsidian's "Default location for new notes" setting names (Settings →
  Files and links). As in Obsidian, the suggested name is `Untitled`, with a number
  added if that name is taken. Type the note's name in the dialog. Names Obsidian would refuse,
  such as ones containing `:` or `?`, are rejected with an explanation.
- **Templates.** SpielVault uses the folder set in Obsidian's core Templates plugin
  (Settings → Templates, stored in `.obsidian/templates.json`). Choose a template
  in the New note dialog; each new note starts with None selected. After a
  template is inserted, the cursor waits at its end. As in Obsidian, `{{title}}`, `{{date}}` and `{{time}}`
  are filled in, using the plugin's date and time formats, and `{{date:YYYY_MM_DD}}`
  picks a format of its own. Templater-plugin syntax is left as written.
- **Properties.** The **Properties** panel above the note shows its frontmatter as
  YAML. A note without properties shows **Add properties** instead. A new note without a template starts with `date: YYYY-MM-DD`. If you do not touch the
  properties, they are saved exactly as they were; once edited, they are written
  with the frontmatter's line ending. If edited properties are not valid YAML, the
  note is kept on this device, and not sent to the vault, until you fix them.
- **Lists.** Tab and Shift-Tab indent and outdent list items, with a tab as
  Obsidian does by default. Elsewhere Tab moves to the next control. Bullets and
  task boxes stay drawn while you edit a list; a marker shows as source only when
  the cursor is in it. As in Obsidian's Live Preview, lists are drawn line by
  line, indented by level, and blank lines between items stay visible.
- **Line breaks.** A single line break shows as a new line, unless the vault turns
  on Obsidian's "Strict line breaks" (Settings → Editor).
- **Shortcuts.** Cmd-B bold, Cmd-I italic, Cmd-K Markdown link, Cmd-L toggle a
  task, Cmd-E switch between editing and reading, Cmd-O find a note by name, Cmd-S
  save now. Use Ctrl on Windows.
- **Links.** Type `[[` for suggestions at the cursor: notes, their aliases (inserted
  as `[[Note|Alias]]`) and, after `[[Note#`, that note's headings. Use the arrow
  keys and Enter to insert one. Links to `[[Note#Heading]]` or `[[Note#^block]]`
  open at that place. A standard Markdown link such as `[text](Folder/My%20note.md)`
  opens the note it names, read first relative to the linking note.
  Following a link to a note that does not exist opens the New note dialog with
  that name, in the folder Obsidian's "Default location for new notes" setting
  names (Settings → Files and links).
- **Back and Forward.** The arrows above the note, Cmd-[ and Cmd-] (Ctrl on
  Windows) or a mouse's side buttons go back and forward through the notes you
  opened. Chrome keeps Obsidian's Cmd-Option-← and Cmd-Option-→ for switching tabs.
  The last 30 notes you visited keep their cursor, scroll position and undo
  history, and the keyboard returns to the editor so you can keep typing.
- **Search.** Notes whose names match come first. Each result shows the first
  line that matches. Arrow keys move through the results and Enter opens one;
  Escape clears the search. A note found by its name opens where you left it; one
  found by its text opens with the match selected.
- **Reading.** **Editing view** and **Reading view** switch between live editing
  and a rendered view of the supported Markdown and math.
- **Obsidian Markdown.** Both views draw:
  - callouts (`> [!note]`, with a custom title, folded with `-`, open with `+`);
  - embedded notes (`![[Note]]`, `![[Note#Heading]]`, `![[Note#^block]]`),
    read-only and one level deep;
  - tags as pills (click one to search the vault for it);
  - footnotes;
  - bare `https://` addresses as links;
  - links to notes that do not exist yet, dimmed;
  - tasks with any status character, such as `- [/]`.

  Reading view hides `%%comments%%` and `^block-ids`, which editing view
  shows dimmed.
- **HTML.** HTML in a note is rendered, as in Obsidian, after sanitizing that
  removes scripts, event handlers and forms. Anything that would load from another
  site (an outside image, an `iframe`, a video) is left out; an outside image shows
  its alt text. `<img src="Attachments/…">` shows the vault's image.
- **Not drawn.** Code blocks have no syntax colors, and Mermaid diagrams show their
  source.
- **Light and dark.** SpielVault follows the system's light or dark appearance.
- **Side panels.** The ☰ button above the note hides or shows the folder tree and
  the note list. On a narrow screen they start hidden and close again once you
  choose a note; Cmd-O shows them to search.
- **Changes from elsewhere.** The vault is checked for changes when the window
  regains focus and every minute while it is visible. Only notes that changed are
  read again. Notes added by Obsidian, an agent, or
  another device appear in the list. An open note that you have not edited updates
  in place. A note with your unsaved edits keeps your draft.

## Saving and recovery

SpielVault queues a browser-storage write as you type. Once that write completes,
the draft can be recovered after a reload. Saving to the vault happens separately:

- **A local folder** is saved about a second after an edit.
- **A GitHub vault** is saved a minute after the first unsaved edit, and whenever
  you switch notes, hide the tab, press Cmd-S (Ctrl-S), or choose **Save note**.
  This interval limits the number of GitHub API writes while you type. If GitHub asks SpielVault to wait, the
  open page retries once the time GitHub gives has passed.
- **Consecutive GitHub saves share a commit.** Saves made in a row by SpielVault become a single
  commit: each save replaces SpielVault's previous commit at the tip of the
  branch, and the commit message lists every file saved. A commit from anywhere
  else (Obsidian, git, the GitHub website) ends the run and is never changed, so
  the next save starts a new commit. A typical talk's notes and pasted images
  arrive as one commit.

Replacing a commit rewrites the branch's latest commit. A copy of the vault that
pulled the replaced commit, such as Obsidian Git on another computer, must pull
with rebase (Obsidian Git: Settings → "Sync method" → Rebase). A merge pull can
report a conflict between the replaced commit and its replacement.

The footer says whether a note is saved only on this device or also in the vault.
The header shows "saving not yet confirmed" for a GitHub vault until its first
save succeeds, because GitHub cannot confirm write access without writing.

- **Reopening.** The same address in the same browser restores the vault, the open
  note, and any unsaved edits. Cached notes stay readable and searchable offline.
  Unsaved work is retried when the connection returns, when you reopen the vault,
  or when you choose **Save note**.
- **Disconnecting.** Unsaved drafts stay on the device and return when you reopen
  the same folder or repository. If the browser could not store a draft and the
  vault does not have it yet, SpielVault refuses to disconnect or switch vaults
  until that note is saved.
- **Default branch renamed.** SpielVault always works on the repository's current
  default branch, so a rename needs no action.

If a note changed elsewhere while you were editing it, SpielVault shows the vault's
version beside your draft. **Save my draft as a new note** keeps both.

- **On GitHub,** a save succeeds only if the note is still the version you opened.
- **In a local folder,** the app checks the file just before replacing it. A
  program that writes at that exact instant can still slip past this check.

## Photos from a phone

Open the camera page on your phone and connect it to the same GitHub vault as the
laptop. Tap the shutter to take a photo.

- **Queued first.** Each photo is stored on the phone before any upload, and
  queued photos can be retried when the connection returns.
- **Into the note.** Photos uploaded while a note is open on the laptop appear in
  a tray under it. Clicking one inserts its embed at the cursor.
- **Never inserted?** A photo you don't insert stays in the attachment folder.
- **Folder.** Photos go to the attachment folder in Obsidian's settings. If that
  setting is relative to the current note, the camera page shows **Photos for**,
  set to the note saved most recently from any device. Tap it to pick another
  recent note, or **No note** to use `Attachments/`. Each photo keeps the note
  chosen when it was taken.

On the laptop, paste an image or choose **Attach image** to add one directly.

## Development

The bundled editor, MathJax, and HEIC decoder are committed in `vendor/`, so the
app runs without a build. To change the source or run the tests, use Node.js 24.

```sh
npm ci
npm test
npm run build
```

`npm run build` regenerates the bundles and the offline-shell list in `sw.js`.
After changing runtime files, commit the rebuilt files together with their
sources. `npm run package:web` creates `dist/SpielVault-web.zip`.

The tests use synthetic vaults, browser DOM models, the real editor bundle, and
IndexedDB fixtures. They start no server and need no network.

### Test vault

[test-vault](test-vault/) is a synthetic vault for checking SpielVault against
Obsidian by hand. It covers properties, every kind of wikilink and embed, lists
and tasks, callouts, tables, math, code, comments, footnotes, CRLF and
byte-order-mark files, a Unicode file name and a long note. Its `.obsidian`
folder sets attachments to `Attachments`, new notes to `Inbox` and templates to
`Templates`, so both apps follow the same settings.

Copy the folder before testing, then open the copy in Obsidian and in SpielVault
side by side. To test GitHub mode, push the copy to a throwaway private
repository. `.gitattributes` keeps the vault's files byte for byte, so the CRLF
and byte-order-mark notes stay intact. The vault is not part of the packaged
app.

The following were verified on real systems:

- Saving to a local folder from a file URL in Chrome on macOS.
- Writing notes and images to a throwaway private GitHub repository, reopening
  it, and conflict handling there.

Still to verify end to end: a newly created user token, a physical phone camera,
and the hosted GitHub Pages site.

## License

SpielVault is released under the [MIT License](LICENSE). Bundled dependencies keep
their own licenses, which are included in [vendor](vendor/).
