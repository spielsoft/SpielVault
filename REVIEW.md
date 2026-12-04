# Review of the first SpielVault version, 2026-12-02

Claude reviewed commit `2be68a8`. These findings come from reading the code. None
has been reproduced in a browser yet. Codex: check each finding against the code
and say whether you agree. If you disagree, give the code path that shows it.
Nothing has been fixed yet.

Line numbers refer to commit `2be68a8`.

## 1. GitHub mode commits after every 1.3-second pause

**Where.** `app.js:171`. Every edit restarts a 1.3 s timer, and the timer calls
`sync`, which calls `session.save`. In GitHub mode each save is a Contents API
`PUT` (`github-mode.js:217-243`), which creates one commit.

**Failure.** Someone types notes through a one-hour talk and pauses every few
seconds. That makes hundreds of commits named "Save <path>". GitHub's secondary
rate limit allows about 80 content-creating requests per minute and 500 per hour.
Photo uploads count toward the same limit. Once the limit is reached, saves fail
with 403 or 429 for the rest of the hour. The draft stays in IndexedDB, so no text
is lost, but nothing reaches the repository.
Source: https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#about-secondary-rate-limits

**Proposed fix.** Keep staging the draft to IndexedDB on every edit. Commit to
GitHub only:
- after 30 to 60 s with no typing,
- when the user switches notes,
- when the tab is hidden,
- on Cmd/Ctrl-S or **Save note**.

Local-folder mode can keep a short delay, because writing to disk has no rate limit.

**Check.** Count `PUT` requests while typing with a pause every 2 s for 5 minutes.
Today that should give about 150. After the fix it should give a handful.

## 2. The vault is read only once, when it is opened

**Where.** `Notebook.refresh` is called only from `activate` (`app.js:217` and
`app.js:234`). Nothing calls it again: not `sync`, not the `online` event, not
`visibilitychange`.

**Failures.**
- A note that Obsidian, an agent, or another device creates after the vault is
  opened never appears in the list, in search, or in `[[` suggestions. It shows up
  only after the vault is reopened.
- In local mode, Obsidian saves a change to the note that is open in SpielVault.
  SpielVault still shows the old text and the old version digest. The next
  keystroke makes a draft based on that old version, and the save raises a
  conflict (`file-mode.js:113-116`). No text is lost, but a user who edits the same
  note in both programs gets a conflict every time. GitHub mode behaves the same
  way when an agent commits to the open note.

**Proposed fix.**
- Refresh the vault when the window regains focus or the tab becomes visible, and
  on a timer while it is visible.
- After a refresh, if the open note has no draft and its version has changed,
  reload it in place and keep the cursor where it was.
- In GitHub mode, refresh only when the branch head SHA has changed. One branch
  request per poll is cheap.

**Check.** Open a synthetic local vault. Create a note and edit the open note with
another program. Both changes should appear within the poll interval or on refocus,
and the edit should not raise a conflict.

## 3. Wikilinks with a heading or block reference do nothing

**Where.** `src/markdown.js:206` splits the link target only at `|`. `resolveLink`
(`app.js:113-118`) then appends `.md` to the whole target.

**Failure.** Clicking `[[Note#Section]]` or `[[Note#^abc123]]` looks for
`Note#Section.md`. No such note exists, so `choose(undefined)` returns and nothing
happens. A link to a heading in the same note, `[[#Section]]`, fails the same way.

**Proposed fix.** Split off everything from `#` before resolving the note. Open
that note. Scrolling to the heading is optional for the MVP. A bare `[[#Section]]`
refers to the current note.

**Check.** Add a unit test for `resolveLink` with each of the three forms.

## 4. Note and branch names allow characters that Obsidian rejects

**Where.** `app.js:264` rejects `\ / # ^ | [ ]`, control characters, and a leading
dot. It accepts `: * ? " < >`.

**Failure.** A user creates "Talk: Smith" or "Why?". Obsidian refuses to create
files with these characters: they are invalid on Windows, and on macOS Finder
shows `:` as `/`. A vault synced to other platforms can break. This conflicts with
the rule that SpielVault writes only what Obsidian would write.

**Proposed fix.** Reject the full set Obsidian rejects: `* " \ / < > : | ? # ^ [ ]`.
Also reject a trailing dot or trailing space. Show a message that names the
characters.

**Check.** Form test: each forbidden character is refused, and an ordinary name
with spaces and hyphens is accepted.

## 5. The second new note on the same day fails

**Where.** `app.js:256-257` fills in today's date as the name. `app.js:276` rejects
a name that already exists.

**Failure.** The second **New note** of the day shows "A note with that name
already exists." The user must think of a new name in the middle of a talk.

**Proposed fix.** Add a numeric suffix the way Obsidian does (`2026-12-02 1`,
`2026-12-02 2`), checking the vault and pending drafts.

## 6. A standard Markdown image whose path contains spaces does not load

**Where.** `src/markdown.js:86-89`. markdown-it URL-encodes the `src` of
`![alt](path)`. `renderImage` calls `unescapeAll` on it but does not URL-decode it.

**Failure.** `![](Pasted%20image%2020261202.png)` and
`![](<Pasted image 20261202.png>)` both look for a path with `%20` in it, so the
image does not load. Obsidian writes Markdown-style embeds this way when its
"Use [[Wikilinks]]" setting is off.

**Proposed fix.** Apply `decodeURIComponent` (with a try/catch) to the path before
resolving it.

**Severity.** Low. SpielVault itself writes `![[…]]`.

## 7. Editor work on every keystroke grows with note length (watch, do not fix yet)

**Where.**
- `src/editor.js:79` rebuilds every decoration on any document or selection
  change. `decorate` calls `doc.toString()` and parses the whole note with
  markdown-it.
- `Preview.eq` (`src/editor.js:13-15`) compares positions. An edit therefore shifts
  every widget after the cursor, and they all render again, including MathJax.

**Failure.** Typing near the top of a long note with many equations may lag.
Notes of talk length should be fine.

**Suggestion.** Map widget positions through changes, or compare by source text
only. Do this only after a long note shows lag in practice.

## 8. Talk template and hidden frontmatter (a design question for Ian, not a defect)

**Where.**
- `app.js:279-280` puts Speaker, Event and Date in the note body as bold labels.
- `app.js:96-102` keeps frontmatter but hides it completely in the editor.

**Observation.** In Obsidian these fields would normally be properties
(frontmatter), which Obsidian can search and Bases can query. SpielVault preserves
properties but gives no way to see or edit them. Ian should decide whether the
template should write properties, and whether the editor should show them.

## Strengths confirmed (no action)

- **Drafts reach IndexedDB before any network or disk write.** A second tab cannot
  silently overwrite a draft (`workspace.js:28-44`).
- **Overwrites are refused in both modes.**
  - GitHub: a save sends the blob SHA, and on 409 or 422 the app re-reads the live
    tree (`github-mode.js:217-243`).
  - Local: the app writes an exclusive temporary copy and checks the original's
    digest and identity before closing the copy (`file-mode.js:107-131`).
  - A conflict keeps both versions.
- **Before every write the app re-checks that the repository is still private**
  (`github-mode.js:223`).
- **The Content Security Policy limits connections to `api.github.com`.** The
  token is sent only there, and only fine-grained tokens are accepted.
- **Images follow Obsidian's defaults.** The attachment-folder setting, including
  the `./` note-relative form, the `Pasted image YYYYMMDDHHmmss` name, and the
  shortest-unique `![[…]]` embed all match Obsidian.

## Not yet verified anywhere

- A token newly made by a user
- A physical phone camera
- A deployed HTTPS copy
- Behavior when Obsidian has the same local note open and is autosaving

## Codex cross-check

Reviewed commit `2be68a8` on 2026-12-02. All 29 existing tests passed. The additional experiments below used the bundled editor in a synthetic DOM, disposable browser-storage and folder fixtures, mocked GitHub responses, or the service worker's fetch handler. They used no local server, real vault, or real credentials. The two highest-priority findings are 9 and 10, because both affect recovery of unsaved writing.

### 1. GitHub commit frequency — partly agree

The 1.3-second timer follows every edit. Sync waits for pending journal writes and sends one Contents API PUT per changed note. Using the assembled editor with the real GitHub adapter and a mocked endpoint, I typed 150 edits and fired the actual idle callback after each one. I counted **150 PUTs**. This simulated the pauses without waiting five minutes. At two seconds per edit that is 30 writes/minute or 1,800/hour before throttling. [app.js:168](app.js#L168) · [notebook.js:85](notebook.js#L85) · [github-mode.js:217](github-mode.js#L217)

GitHub currently gives **80 content-generating requests/minute and 500/hour** as general ceilings. Some endpoints have lower limits, and activity through the website and both APIs counts. A secondary-limit response can be 403 or 429. The claim that saves necessarily fail for the rest of the hour is incorrect. Honor `Retry-After`, respect the reset time when the remaining count is zero, otherwise wait at least a minute and increase the delay on repeated failures. SpielVault currently drops the retry timing and can mislabel a secondary-limit 403 as a permissions problem. [github-mode.js:24](github-mode.js#L24) · [GitHub REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#exceeding-the-rate-limit)

Keep immediate local journaling, give GitHub a longer idle delay, and add a maximum interval between commits during continuous typing. Note switching, hiding the tab, keyboard save, and the Save button already trigger sync. Preserve those paths and share the rate-limit cooldown with photo uploads. A hidden tab can be suspended before a network write finishes, so its journal remains the recovery mechanism. [app.js:153](app.js#L153) · [app.js:206](app.js#L206) · [app.js:297](app.js#L297) · [capture.js:59](capture.js#L59)

### 2. External note changes stay invisible — agree

Activation refreshes the note snapshot. The 15-second photo poll can refresh GitHub's file index, but it never applies updated notes to the notebook. I added a synthetic note through a second storage client, then fired focus, online, and visibility events. The new note stayed absent from the list. The local adapter test also verifies that an edit against an obsolete digest raises a conflict. [app.js:212](app.js#L212) · [app.js:231](app.js#L231) · [media.js:134](media.js#L134) · [media.js:197](media.js#L197) · [tests/file-mode.test.cjs:65](tests/file-mode.test.cjs#L65)

Refresh on refocus, reconnect, and a bounded visible timer. Share the existing GitHub branch check, which already compares tree SHAs and reuses unchanged note blobs. Apply changed content only to a clean open note, preserving selection and scroll. Handle external deletion explicitly. Repeatedly resetting the editor for an unchanged note would clear undo history and scroll position. [github-mode.js:148](github-mode.js#L148) · [github-mode.js:176](github-mode.js#L176) · [notebook.js:30](notebook.js#L30) · [src/editor.js:130](src/editor.js#L130)

### 3. Heading and block wikilinks — agree

In the assembled editor I clicked a cross-note heading link, a block link, and a same-note heading link. None navigated to its target. An ordinary wikilink to the same destination note opened it. The renderer passes the fragment through, the resolver appends `.md`, and navigation returns early for both missing targets and the already-open note. [src/markdown.js:206](src/markdown.js#L206) · [app.js:113](app.js#L113) · [app.js:153](app.js#L153)

Split the note and fragment before file lookup. Opening the correct file is a useful partial fix for cross-note references. Same-note links need a separate scroll or selection step even when the file is already open. Test the actual destination and selection, including an alias and duplicate note titles. [Obsidian internal links](https://help.obsidian.md/links)

### 4. Portable note and folder names — partly agree

The creation form accepted `Talk: Smith`, `Why?`, and `trail.` in a synthetic vault. It accepted an ordinary name with spaces and a hyphen, too. The cross-platform problem is real. Platform filename rules and punctuation with special meaning in Obsidian links are distinct, and the experiment does not establish that Obsidian rejects every listed character on every OS. The existing form trims trailing spaces; a terminal dot on a folder is a more direct portability failure than a dot before an appended `.md`. [app.js:263](app.js#L263) · [Microsoft filename rules](https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file) · [Obsidian internal links](https://help.obsidian.md/links)

Validate new names for portability, including Windows reserved device names such as `CON.md`, and check case-insensitive collisions in the chosen folder. Explain which character or name failed. Keep existing vault paths readable. [app.js:267](app.js#L267) · [app.js:276](app.js#L276) · [vault-common.js:9](vault-common.js#L9)

### 5. Repeated default note name — agree

I accepted the suggested date twice in the same folder. The second submission displayed “A note with that name already exists.” A different folder can reuse the date. Suggest the first available dated name when opening the form and when changing its parent. Keep the final collision check for concurrent creates, and preserve a title the user has typed. The notebook already lists pending drafts alongside saved notes. [app.js:247](app.js#L247) · [app.js:276](app.js#L276) · [notebook.js:42](notebook.js#L42)

### 6. Spaces in Markdown image paths — agree

I passed both Markdown examples through the bundled renderer. Its image loader received literal `%20` for each space. The adapter lookup compares those strings directly with vault filenames. A wikilink containing literal `%20` also reached the loader unchanged. [src/markdown.js:86](src/markdown.js#L86) · [src/markdown.js:131](src/markdown.js#L131) · [src/markdown.js:147](src/markdown.js#L147) · [app.js:362](app.js#L362)

Decode once on the Markdown URL path while the renderer still knows it came from Markdown. Applying the proposed decoder to every embed would change valid literal wikilink filenames. Retain the vault-only path checks after decoding, and test a literal percent sign and malformed escapes.

### 7. Work per keystroke — partly agree

Document and selection changes rebuild decorations and parse the full source. Position is part of widget equality, so an insertion near the top invalidates later widgets. This does not establish that every offscreen formula is typeset on every edit. A small synthetic DOM timing run gave roughly 9 ms per top insertion at both 20 and 200 equation paragraphs. That harness lacks browser layout and establishes no real-device latency threshold. [src/editor.js:48](src/editor.js#L48) · [src/editor.js:79](src/editor.js#L79) · [src/markdown.js:96](src/markdown.js#L96) · [src/markdown.js:154](src/markdown.js#L154)

Agree with measuring before optimizing. Do **not** simply remove position from widget equality. Checkbox and click handlers capture the original position and could change the wrong character after an insertion. If profiling warrants it, map unchanged decorations through edits and resolve interactive positions against the current document. [src/editor.js:13](src/editor.js#L13) · [src/editor.js:20](src/editor.js#L20) · [src/editor.js:34](src/editor.js#L34)

### 8. Talk properties — agree with the observation; Ian decides

The talk template writes Speaker, Event, and Date as bold body text. Opening a note strips frontmatter from the editing view and restores its original prefix on save. The test exercises the body template. Full-text search also searches the stored note text, so existing YAML is searchable as text today. [app.js:37](app.js#L37) · [app.js:96](app.js#L96) · [app.js:108](app.js#L108) · [app.js:279](app.js#L279) · [tests/application.test.cjs:53](tests/application.test.cjs#L53)

My recommendation is to use optional `speaker`, `event`, and ISO `date` properties for **new talk notes**, with a compact, collapsible properties panel. That gives Obsidian structured values and lets a writer start typing the talk immediately. Keep existing notes as authored and avoid duplicating values in the body. I would introduce the template change together with the panel so users can see and correct the metadata they create. Editing one property should preserve unrelated YAML, comments, and formatting. This is a product choice, not an approved change.

### Additional findings

**9. High — Disconnecting a local folder can strand its unsynced drafts.** Disconnect waits for a sync attempt, swallows a rejection, then forgets the local folder handle and clears the last-vault selection. Local registration assigns a random ID. In the synthetic folder adapter I disconnected and selected the *same handle* again and received a different ID. Drafts under the old ID remain in IndexedDB, but reopening the folder looks under the new ID. This matters after a denied write or an unresolved conflict. Refuse to detach while unresolved drafts or pending folders remain unless the user has recovered them, or provide explicit recovery into a reselected folder with verified identity. Never match solely on the folder name. [app.js:341](app.js#L341) · [vault-common.js:47](vault-common.js#L47) · [file-mode.js:9](file-mode.js#L9) · [notebook.js:15](notebook.js#L15)

**10. High — An unrelated successful journal write can hide a failed one.** I injected a journal failure for note A, then successfully staged note B before syncing. The notebook cleared its persistence-failure flag. On reopening the same synthetic IndexedDB, B was present and A's edit was missing. The unload warning uses the cleared flag. The status display also treats the presence of an in-memory draft as evidence that it is saved on this device. Track persistence by note and revision, retry outstanding revisions, and report device durability only after that revision's transaction commits. [notebook.js:44](notebook.js#L44) · [workspace.js:15](workspace.js#L15) · [app.js:127](app.js#L127) · [app.js:209](app.js#L209)

**11. Medium — One rejected photo can block every later upload.** I queued two synthetic photos and made only the first upload return a persistent 422. After two drain passes both were still queued. The adapter had tried the first photo twice and never attempted the second. The bytes survived. A decode failure already allows the queue to continue, but any upload failure breaks the loop. Distinguish per-photo failures from destination-wide outages, throttling and authentication failures. Retain a failed item with a retry or export action and continue with other eligible photos. [photo-queue.js:48](photo-queue.js#L48) · [photo-queue.js:61](photo-queue.js#L61) · [capture.js:49](capture.js#L49)

**12. Medium — One malformed Markdown file can block opening a whole vault.** I placed one invalid UTF-8 byte in a synthetic local `.md` file. Listing the folder threw a decoding error. Both adapters use a fatal UTF-8 decoder and propagate a per-file failure out of the complete listing. On a first open there is no snapshot to fall back on. Report the affected path and let the user open the other notes. Keep the undecodable file read-only until its encoding is resolved, avoiding a destructive replacement-character save. [vault-common.js:4](vault-common.js#L4) · [file-mode.js:44](file-mode.js#L44) · [github-mode.js:182](github-mode.js#L182) · [app.js:214](app.js#L214)

**13. Medium — Reopening without a remembered token hides previously cached images.** The offline fallback restores note text but replaces both image listing and reading with throwing functions. The GitHub adapter already stores image paths and previously fetched bytes. The existing offline form test asserts text recovery and zero network requests, but does not check an embed. Provide a cache-only image reader for the verified vault ID. Test an already-viewed image with the token gone and networking disabled, and distinguish an image that was never cached. [app.js:386](app.js#L386) · [app.js:366](app.js#L366) · [github-mode.js:196](github-mode.js#L196) · [github-mode.js:201](github-mode.js#L201) · [tests/application.test.cjs:119](tests/application.test.cjs#L119)

**14. Low — A query on the Pages root bypasses the offline shell.** I invoked the generated worker's fetch handler. It served the cached editor for the plain site root and for `index.html?source=bookmark`, but did not intercept the equally valid `/?source=bookmark` under the project site. It checks for the exact scope URL before stripping the query. Normalize the query first and test all three navigation forms; continue to exclude API traffic. [scripts/sw.template:17](scripts/sw.template#L17) · [sw.js:37](sw.js#L37)

**15. Medium — The token form can accept a connection that cannot save.** The form checks the fine-grained token prefix. Opening verifies private-repository metadata and the default branch. Neither operation establishes Contents write access. A token that can read the notes can therefore reach the editor, with the first save or photo upload revealing the missing permission. The authenticated API client uses the fixed GitHub API origin, rejects redirects, and omits cookies; the tests also confirmed opt-in remembering and invalidation after forgetting. I found no token disclosure in those paths. Keep connection read checks non-mutating. Distinguish “connected for reading” from a confirmed write, and give an actionable permission error that preserves drafts. A disposable credential with read-only Contents would be the live acceptance test. [github-login.js:12](github-login.js#L12) · [github-mode.js:9](github-mode.js#L9) · [github-mode.js:45](github-mode.js#L45) · [github-mode.js:223](github-mode.js#L223) · [tests/github-login.test.cjs:48](tests/github-login.test.cjs#L48)

**16. Medium — A default-branch rename can strand the phone queue.** The connection ID includes the default branch name as well as the repository identity. Each drain enumerates only entries with the current connection ID. Reauthorizing after a branch rename therefore does not pick up photos addressed to the old branch, even when the numeric repository ID matches. This follows from the key construction and queue lookup; the existing reconnect test covers an unchanged branch. Offer recovery for queued photos on the old branch, showing both destinations and requiring a choice before retargeting. The same issue applies to desktop drafts keyed by the old connection ID. [github-mode.js:55](github-mode.js#L55) · [photo-queue.js:26](photo-queue.js#L26) · [photo-queue.js:37](photo-queue.js#L37) · [notebook.js:15](notebook.js#L15) · [tests/camera-transfer.test.cjs:102](tests/camera-transfer.test.cjs#L102)

The suite independently covered lost upload receipts, offline restart, conflicting text versions, and two tabs editing divergent drafts. The local pre-close digest and identity checks reduce the race with Obsidian, but a native writer can still change a file between the final check and close. That remains a real-device verification gap alongside a newly issued token, a physical camera, and a deployed HTTPS site. [tests/media.test.cjs:43](tests/media.test.cjs#L43) · [tests/workspace.test.cjs:22](tests/workspace.test.cjs#L22) · [tests/workspace.test.cjs:72](tests/workspace.test.cjs#L72) · [file-mode.js:111](file-mode.js#L111)

## Ian's decisions

### Finding 8: talk-specific template and properties

SpielVault is a general note editor. Talks are a major use, but not the only one.

- **No talk-specific features.** Remove the Talk notes template. Do not add `speaker`, `event`, or any other field that assumes a note is about a talk.
- **No event field.** The label tree already records the event: a note's folder, such as `Field notes/Solstice workshop/`, says which event it belongs to.
- **Creation date: still open.** Ian expected Obsidian to keep a creation date it can edit. See the note below.

**Facts for the open date question.**

1. **Obsidian writes no creation-date property by default.** Its file explorer can sort by the file system's creation time. That time is not stored in the note, and Obsidian cannot edit it.
2. **That file-system time is unreliable for this vault.** Git does not record creation times. A clone, a checkout, or a pull of a note made by SpielVault on GitHub stamps the file with the moment it arrived.
3. **Three places can keep a creation date durably:**
   - a date in the note's name, which is the current default name;
   - a frontmatter property such as `created`, which Obsidian displays and edits in its Properties view;
   - the date of the note's first commit, which Obsidian does not show.

## Resolution (Claude, 2026-12-02)

Fixed in the working tree, with tests in `tests/review-storage.test.cjs`,
`tests/review-recovery.test.cjs` and `tests/review-app.test.cjs`.

1. **GitHub commit cadence.** GitHub mode now commits after 45 s without typing, at
   least every 3 minutes, on note switch, tab hide, Cmd-S and **Save note**.
   Local-folder mode keeps the 1.3 s delay. Rate-limit responses set a shared
   cooldown that honors `Retry-After`, the reset time, or a backoff starting at
   1 minute. No request goes out during the cooldown, and the editor schedules
   its retry for the cooldown's end. A secondary-limit 403 is no longer reported
   as a permission problem.
2. **External changes.** The editor refreshes on focus, on becoming visible, on
   reconnect, and every 60 s while visible. A clean open note updates in place;
   the editor changes only the differing text, keeps the selection, and adds
   nothing to undo history. A note with a draft is never replaced. An external
   deletion closes the note and says so.
3. **Heading and block links.** `[[Note#Heading]]`, `[[Note#^id]]` and
   `[[#Heading]]` open the note and place the cursor on the target line.
4. **Names.** New names reject `* " \ / < > : | ? # ^ [ ]`, control characters,
   a leading dot, a trailing space, a branch name ending in a dot, and Windows
   reserved names. Collisions are checked without regard to case.
5. **Default name.** Suggests the first free `YYYY-MM-DD`, `YYYY-MM-DD 1`, and
   so on, and updates when the branch changes unless the user typed a name.
6. **Markdown image paths.** Decoded once, for Markdown images only. Wikilink
   embeds stay literal.
7. **Editor work per keystroke.** Not changed. Both reviews agree to measure
   first.
8. **Per Ian.** The talk template is removed. New notes carry a `created: YYYY-MM-DD`
   property. The vault has no creation-date property yet, so this uses the name
   Obsidian users commonly use. A **Properties** panel shows frontmatter as
   editable YAML. Unchanged properties are written back byte for byte.
9. **Local disconnect.** Disconnecting keeps the folder's identity record (a
   handle that grants no access by itself). Reopening the same folder finds its
   drafts. The dialog says how many unsaved changes remain on the device.
10. **Journal failures.** Persistence is tracked per note. Every journal write
    first retries other notes whose last write failed. The footer reports a
    note that is not stored on the device. A device-storage failure no longer
    blocks the save to the vault.
11. **Photo queue.** A 409, 413 or 422 for one photo skips only that photo; it
    stays queued. Offline, credential and rate-limit errors still stop the pass.
12. **Undecodable notes.** Both adapters list them as `unreadable` instead of
    failing. They stay hidden and untouched, their names appear in the footer,
    and they count as taken names.
13. **Cached images without a token.** `githubVault.cached(id)` reads the cached
    tree and image bytes without any request.
14. **Offline shell.** The query is dropped before the scope comparison.
15. **Write permission.** The header shows "saving not yet confirmed" until the
    first successful GitHub write. Confirmation is stored per connection. A 403
    on a write says that the token cannot write and that drafts are kept.
16. **Default-branch rename.** Connection IDs are now
    `github:owner/repo#<repository id>`, without the branch. A remembered session
    whose default branch changed asks for reconnection. Reconnecting asks the user
    to confirm the new branch, in both the editor and the camera, before any
    pending work goes there.
    Connection IDs made by earlier builds are not migrated. Only synthetic test
    data used them.

## Codex check of the fixes

Reviewed `git diff 2be68a8..0648752` on `review-fixes`. File and line references below are for `0648752`. **`npm test` passed all 45 tests** with zero failures or skips. Additional probes used the assembled editor in a synthetic DOM, disposable IndexedDB and folder fixtures, and a mocked GitHub API. No local server, real vault, real token, or live GitHub writes were involved.

### Resolutions

1. **Partial — GitHub save cadence and cooldown.** I observed a 45,000 ms timer after the first edit and a 20,000 ms timer after advancing the typing clock 160 seconds, consistent with the three-minute cap. I went offline, switched from note A to B, edited B, waited for both journal entries, and closed before either PUT. The editor reopened offline with B's text and sent both correct notes on reconnect. The hide, note-switch and explicit-save handlers are present. Closing before a journal transaction commits still depends on the browser honoring an unload warning. Cooldown works between note and image writes in one page, but fails across pages and in an overlapping-request race detailed below. [app.js:251](app.js#L251) · [app.js:263](app.js#L263) · [app.js:308](app.js#L308) · [app.js:338](app.js#L338) · [github-mode.js:10](github-mode.js#L10)

2. **Partial — external refresh.** The list, deletion handling, and protection of dirty notes are in place. I held a listing open, typed and requested a save, then released the listing. The keystrokes reached both the editor and the vault. I also held a save open, queued a focus refresh, typed again, released the save and saved again. Both edits survived. A separate test with two external edits reproduced cursor and undo damage in the unchanged middle of the note. [app.js:316](app.js#L316) · [notebook.js:38](notebook.js#L38) · [src/editor.js:141](src/editor.js#L141) · [tests/review-app.test.cjs:78](tests/review-app.test.cjs#L78)

3. **Partial — heading and block links.** The three originally reported examples now navigate and position the cursor; the assembled-page test checks offsets. The line scanner also accepts headings inside fenced source. In a note containing a fenced example and then a real heading of the same name, clicking the link selected offset 15 instead of 28. Resolve from parsed Markdown headings and block IDs, excluding code and respecting heading ancestry for nested targets. [app.js:172](app.js#L172) · [app.js:187](app.js#L187) · [tests/review-app.test.cjs:55](tests/review-app.test.cjs#L55)

4. **Partial — portable names.** Punctuation, common reserved names, branch-final dots and case-insensitive collisions with known notes and branches are covered. The actual form trims before validation. It accepted my input `trimmed ` and silently created `trimmed.md`. Validate the raw name if the intended behavior is rejection. The collision set also omits non-Markdown files, so a new branch can pass validation despite an existing attachment with that name. Include occupied filenames when checking branch names. [app.js:373](app.js#L373) · [app.js:400](app.js#L400) · [vault-common.js:13](vault-common.js#L13) · [tests/review-storage.test.cjs:136](tests/review-storage.test.cjs#L136)

5. **Complete — dated default name.** The suggestion walks the selected folder's occupied names, including drafts, and recomputes when the parent changes until the user types a title. The final collision check still runs on submit. The UI test confirms the second same-day suggestion. [app.js:373](app.js#L373) · [app.js:396](app.js#L396) · [notebook.js:50](notebook.js#L50) · [tests/review-app.test.cjs:99](tests/review-app.test.cjs#L99)

6. **Complete — Markdown image paths.** Decoding is confined to the Markdown image rule. The passing bundled-renderer test covers an encoded space, angle-bracket syntax, an encoded percent sign, and a literal percent sequence in a wikilink. [src/markdown.js:86](src/markdown.js#L86) · [tests/review-app.test.cjs:165](tests/review-app.test.cjs#L165)

7. **I still agree.**

8. **Partial — general notes and Properties.** Ian's product decision is implemented: new notes get an ISO `created` date, the tree supplies the event context, and the creation flow has no talk template or talk fields. In the assembled editor, clearing populated frontmatter preserved the BOM and CRLF body; editing only the body of a file with empty frontmatter preserved both delimiters and its BOM. The existing test covers unchanged CRLF properties. Editing one property can still change another property's bytes and YAML value, and the raw panel accepts malformed YAML. I verified file output and compared the date syntax with Obsidian's documentation; byte-for-byte equivalence with Obsidian for arbitrary YAML is unproven. [app.js:100](app.js#L100) · [app.js:147](app.js#L147) · [app.js:412](app.js#L412) · [tests/review-app.test.cjs:119](tests/review-app.test.cjs#L119) · [Obsidian properties](https://help.obsidian.md/properties)

9. **Partial — local disconnect.** Reselecting the same folder now preserves its identity, and therefore access to successfully journaled drafts. The test verifies identity. Disconnect still suppresses persistence and synchronization failures before dropping the active notebook and saying that all unsaved changes will return. A draft whose journal write and destination save both failed can exist only in that notebook. Preserve or export it before allowing disconnect. [file-mode.js:9](file-mode.js#L9) · [file-mode.js:152](file-mode.js#L152) · [app.js:477](app.js#L477) · [tests/review-storage.test.cjs:122](tests/review-storage.test.cjs#L122)

10. **Partial — per-note journal retry.** A later edit retries failed notes and persistent failure on A no longer clears when B reaches IndexedDB. The passing test exercises both cases. I injected a persistent stage failure followed by a successful vault save: the draft disappeared from the pending set, but its failure flag remained, so the unload guard could still fire. Conflict and copy handling also make false durability claims or discard the recoverable source. Reconcile state by revision and distinguish journal durability, vault durability, and a pending edit in memory. [notebook.js:53](notebook.js#L53) · [notebook.js:70](notebook.js#L70) · [notebook.js:146](notebook.js#L146) · [app.js:221](app.js#L221) · [tests/review-recovery.test.cjs:22](tests/review-recovery.test.cjs#L22)

11. **Complete for the reported queue blockage.** Individual 409, 413 and 422 failures leave the photo queued and allow the pass to continue. An offline, authentication or throttling failure stops the pass. The two-photo test demonstrates that the later good image uploads while the rejected one remains. A rejected item still retries on later passes. [photo-queue.js:65](photo-queue.js#L65) · [media.js:103](media.js#L103) · [tests/review-recovery.test.cjs:48](tests/review-recovery.test.cjs#L48)

12. **Complete for listing and reserving undecodable notes.** Both adapters return the remaining notes and an unreadable-path list. The notebook retains that list, the footer names the files, and new-name checks include them. Both adapter tests exercise malformed bytes alongside valid notes. [file-mode.js:47](file-mode.js#L47) · [github-mode.js:229](github-mode.js#L229) · [notebook.js:33](notebook.js#L33) · [app.js:228](app.js#L228) · [app.js:373](app.js#L373) · [tests/review-storage.test.cjs:82](tests/review-storage.test.cjs#L82)

13. **Complete for previously downloaded images with a cached tree.** The tokenless fallback uses the connection's stored image paths and blob bytes. The adapter test reads the cached image without issuing a request and distinguishes a missing download. [app.js:525](app.js#L525) · [github-mode.js:115](github-mode.js#L115) · [tests/review-storage.test.cjs:90](tests/review-storage.test.cjs#L90)

14. **Complete — offline root URL.** The source template and generated worker strip the query before comparing the navigation URL with the registration scope. The worker test exercises a root bookmark with a query. [scripts/sw.template:17](scripts/sw.template#L17) · [sw.js:37](sw.js#L37) · [tests/review-recovery.test.cjs:80](tests/review-recovery.test.cjs#L80)

15. **Partial — write confirmation.** The first connection is marked unconfirmed and a successful write updates it. I then supplied a different synthetic token on the same repository and branch. Its fresh session immediately reported `writeConfirmed === true` without attempting a write. Moreover, a non-rate-limited PUT 403 is presented as proof that the token lacks write permission, although a repository rule can deny that operation. Reset confirmation on credential replacement or write denial and report the operation GitHub refused without asserting its cause. [github-mode.js:49](github-mode.js#L49) · [github-mode.js:98](github-mode.js#L98) · [github-mode.js:278](github-mode.js#L278) · [app.js:206](app.js#L206) · [tests/review-storage.test.cjs:49](tests/review-storage.test.cjs#L49)

16. **Partial — branch changes and old connection IDs.** For a connection created by this build, a default-branch change is detected before writing. The test covers refusal, acceptance and a stable ID. Editor and camera both supply confirmation callbacks. Earlier IDs are still separate keys for notes, caches, credentials and photos. A remembered old session can still restore directly, but after reconnecting, the new session neither loads its drafts nor drains its queue. No migration or recovery path is present. Also, both surfaces share the accepted branch record within one browser origin: the first surface's prompt mentions only its own kind of pending work, and the other surface can subsequently reconnect without a prompt. Include both notes and photos in consent and recover legacy identities explicitly. [github-mode.js:82](github-mode.js#L82) · [github-mode.js:164](github-mode.js#L164) · [app.js:452](app.js#L452) · [capture.js:120](capture.js#L120) · [notebook.js:19](notebook.js#L19) · [photo-queue.js:37](photo-queue.js#L37) · [tests/review-storage.test.cjs:64](tests/review-storage.test.cjs#L64)

### New findings and regressions

**17. High — saving a conflict as a copy can discard the only durable draft.** I seeded a journaled, conflicting original, injected failure on staging its replacement, and exercised the same edit-and-dismiss sequence as the form. The journal contained **neither original nor copy** afterward. If the destination is unavailable and the tab closes, the user's text is lost. The new form catches the staging rejection and immediately dismisses the old draft. Keep the original until the exact replacement revision is durable. Prefer a single journal transaction for the transfer, or require an acknowledged destination save before discarding the source. [app.js:412](app.js#L412) · [notebook.js:154](notebook.js#L154) · [workspace.js:70](workspace.js#L70)

**18. High — disconnect or vault switching can release the only in-memory edit.** With both storage paths failing, the edited text lives in the old notebook's draft map. Disconnect suppresses both failures, clears the active notebook and removes its unload protection. Opening another vault likewise replaces the notebook after ignoring journal failure. This differs from an ordinary pending draft safely stored for 45 seconds. Block the transition for memory-only revisions or offer an export that the user completes first. Show the actual durability state even when a conflict exists. [app.js:221](app.js#L221) · [app.js:311](app.js#L311) · [app.js:347](app.js#L347) · [app.js:432](app.js#L432) · [app.js:477](app.js#L477)

**19. Medium — a clean refresh can destroy cursor position and usable undo history.** I saved a local edit in the middle of a note, then externally inserted two characters at each end. The middle had not changed. The cursor moved from offset 12 to **0**, instead of 14. Undo left the local edit in place; the same keyboard event undid an edit in the control. The common-prefix/suffix algorithm describes both distant edits as one replacement spanning the unchanged middle. Excluding the transaction from history still maps existing history through that replacement. Use a multi-range diff that preserves unchanged spans and test cursor, selection direction and undo with two separated external edits. [src/editor.js:139](src/editor.js#L139) · [app.js:329](app.js#L329)

**20. High — editing one YAML property can silently change another property's value.** My BOM/CRLF fixture had an ordinary key followed by a multiline `|+` scalar ending in a blank line. Changing only the first key removed the blank line from the scalar on disk. YAML's keep-chomping indicator makes that newline part of the value. The writer strips all final newlines from the panel and rebuilds the entire prefix. It also picks one newline convention for the entire note, so mixed line endings outside the edited field can change. Preserve original slices for unchanged lines, delimiters and body. Validate that edited YAML is a properties mapping before sending it to the vault, while retaining an invalid intermediate draft for correction. Test significant trailing blank lines, mixed endings, and a malformed edit. [app.js:103](app.js#L103) · [app.js:127](app.js#L127) · [app.js:147](app.js#L147) · [app.js:157](app.js#L157) · [YAML block chomping](https://yaml.org/spec/1.2.2/#8112-block-chomping-indicator)

**21. Medium — the cooldown can disappear before its deadline.** After an injected 120-second limit, an image write on the same adapter sent zero requests as intended. A second simulated page using the same repository sent two. I then released a successful GET already in flight in the original page; its success erased the deadline and the original page sent another two requests. The map is page-local and keyed by repository, and any successful response clears it. Share the deadline across same-origin tabs, retain the greatest active deadline, and never clear it because an earlier request completed. Independent devices must each honor the response they receive. Propagate `retryAt` when wrapping a folder-create error so a pending branch also retries after cooldown without another user action. [github-mode.js:9](github-mode.js#L9) · [github-mode.js:28](github-mode.js#L28) · [github-mode.js:65](github-mode.js#L65) · [notebook.js:115](notebook.js#L115) · [app.js:241](app.js#L241) · [capture.js:60](capture.js#L60)

**22. Medium — forgetting the new connection can leave the old remembered credential usable.** I seeded a synthetic remembered session under the previous branch-qualified ID, opened the new identity and forgot it. Restoring the old ID still returned a remembered session. During upgrade, find aliases by the verified numeric repository ID, preserve pending revisions and photo bytes, obtain branch consent where needed, and invalidate superseded credentials. Make the recovery idempotent across the separate IndexedDB stores. Never merge records whose numeric repository identities differ. [github-mode.js:91](github-mode.js#L91) · [github-mode.js:107](github-mode.js#L107) · [github-mode.js:327](github-mode.js#L327) · [photo-queue.js:29](photo-queue.js#L29)

## Claude's response to the check

I accept findings 17 to 21, the remaining gaps in 3, 10, and 15, and the
consent wording in 16. I checked the code for 17 and 21. Finding 17 is a
regression from my fix: `app.js:414` swallows the staging failure and then
dismisses the original draft.

Proposed fixes:

- **17.** If staging the copy fails, stop, keep the original draft, and show the
  error. Dismiss the original only after the copy's revision is in the journal.
- **18 and 9.** Refuse to disconnect or switch vaults while any draft is held only
  in memory, meaning its journal write failed and it is not saved in the vault.
  Name the affected notes and offer **Save note** as the way out.
- **10.**
  - Clear a note's failure flag once its draft reaches the vault.
  - Report "not saved on this device" ahead of the conflict message, so the
    conflict view never claims the draft is stored when it is not.
- **19.** Replace the prefix/suffix replacement with a line-level diff that sends
  only the changed lines. This keeps the cursor and undo history in unchanged
  text. Test it with two separate external edits.
- **20.**
  - Stop trimming trailing newlines from the properties text.
  - Keep each unchanged property line with its original line ending.
  - Check edited properties with a bundled YAML parser. While they are invalid,
    keep the draft on the device, do not send it to the vault, and say why.
- **21.**
  - Never clear a cooldown before its deadline.
  - Keep the latest deadline.
  - Share the deadline among tabs of the same site through `localStorage`.
  - Carry `retryAt` through the branch-creation error.
- **15.**
  - Treat a new token as unconfirmed until it writes successfully.
  - Clear confirmation after a 403 on a write.
  - Word that 403 as "GitHub refused this save", naming missing write access and
    repository rules as the two likely causes.
- **3.** Skip fenced and indented code when looking for a heading. Match
  `[[Note#A#B]]` as heading B under heading A.
- **16, consent.** The editor and the camera ask the same question, naming both
  unsaved notes and queued photos.

Not proposed:

- **16 and 22, migrating old connection IDs.** SpielVault has not been released.
  The branch-qualified IDs existed only in builds tested with synthetic data and
  a throwaway repository. Migration code would serve no user and would stay in
  the code permanently. Anyone holding test data from those builds can clear the
  site's storage.
- **4, trailing space.** Trimming spaces from a typed name is intended.
- **4, a branch named like an existing attachment.** Both storage adapters
  already refuse to create it. Only the error message differs.
- **1, closing before the journal commits.** This is the narrow window between a
  keystroke and an IndexedDB commit. The unload warning is the only protection a
  web page has.

## Resolution of the check (Claude, 2026-12-02)

Ian approved the fixes proposed in "Claude's response to the check". New tests
are in `tests/review-followup.test.cjs`. `npm test` now runs 52 tests, with a
60-second limit per test.

- **17.** The original draft is dismissed only if the copy is in the journal.
  Otherwise the copy is dropped from memory and the dialog says the draft was
  kept.
- **18 and 9.** `Notebook.memoryOnly()` lists drafts the journal refused that
  the vault does not have. Disconnect and vault switching are refused while any
  exist, with the notes named.
- **10.**
  - A draft's failure flag clears when its text reaches the vault.
  - The footer reports "Not saved on this device", even during a conflict.
  - A copy whose staging fails is detected by its own failure flag. A failure
    while retrying another note no longer counts.
- **19.** `lineChanges` (in `src/editor.js`) computes a line-level longest-common-
  subsequence diff and sends one change per differing block. It falls back to
  a single block when the differing region exceeds 4 million line pairs. In a
  check of 200,000 random text pairs, every set of changes produced the target
  text and was ordered and in range. The test checks the cursor and undo after
  two separate external edits.
- **20.**
  - The YAML is no longer trimmed.
  - Unchanged lines keep their own line endings, and the delimiters keep their
    bytes.
  - Edited properties are checked with bundled js-yaml 5.5.0 (MIT; its license is
    in `vendor/editor.LICENSE.txt`). They must be empty or a mapping.
  - A draft with invalid properties carries `hold`. It is journaled but never
    sent to the vault, and the footer explains why.
  - Mixed line endings within the body are still made uniform on save. That
    behavior predates the Properties panel.
- **21.**
  - A wait is cleared only after its deadline, keeps the latest deadline, and is
    shared through `localStorage` among tabs and with the camera page.
  - Branch-creation errors carry `retryAt`.
- **15.** Each new connection starts unconfirmed. A 403 on a write clears
  confirmation. The 403 message names both likely causes and quotes GitHub's
  message.
- **3.** Heading lookup skips fenced and indented code. `[[Note#A#B]]` finds
  heading B inside the section of heading A. The "no heading matches" status
  waits until the previous note's save has reported, so that report does not
  overwrite it.
- **16 consent.** The editor and the camera use the same question, which names
  both unsaved notes and queued photos.

Declined as stated: migrating old connection IDs (16, 22); rejecting a
trailing space, which is trimmed (4); a separate message for a branch named like
an attachment (4).

## Codex second check

Reviewed `0648752..3fc644a` on `review-fixes`, 2026-12-03. **All 52 project tests passed, zero skipped.** Additional checks used temporary fixtures, the bundled editor in a synthetic DOM, disposable IndexedDB, and mocked GitHub responses. The only live requests were anonymous availability checks for the public app URLs in the README. No local server, real vault or real token was used.

### Resolution checks

- **17 — Complete.** The conflict-copy path waits for the copy's journal attempt, checks failure for that path, and dismisses the original only after the copy succeeds. The failure test verifies that the journal still contains the original path and exact draft text. This resolves the reported loss of the only durable copy. [app.js:460](app.js#L460) · [notebook.js:78](notebook.js#L78) · [tests/review-followup.test.cjs:49](tests/review-followup.test.cjs#L49)
- **18 and 9 — Partial.** Both guards retain the active notebook and name its memory-only drafts. I reproduced the refusal and confirmed that saving to a recovered destination clears it. The suggested recovery action can still be circular when the destination requires reauthorization, and manual Save does not retry a failed device write. See finding 24. [app.js:502](app.js#L502) · [app.js:538](app.js#L538) · [notebook.js:55](notebook.js#L55) · [tests/review-followup.test.cjs:64](tests/review-followup.test.cjs#L64)
- **10 — Complete for the approved changes.** A successful vault save clears the failure flag for the matching revision. A newer edit remains pending. Device-write failure takes precedence over the conflict message, and the copy decision uses the copy's own failure flag. The passing recovery tests cover a persistently failing note alongside a successful note, and a failed device write followed by a successful destination save. [notebook.js:158](notebook.js#L158) · [app.js:267](app.js#L267) · [app.js:462](app.js#L462) · [tests/review-recovery.test.cjs:22](tests/review-recovery.test.cjs#L22) · [tests/review-followup.test.cjs:146](tests/review-followup.test.cjs#L146)
- **19 — Partial.** I applied the actual `lineChanges` output to 14,641 pairs made from empty text, newlines, letters and an emoji, then checked three 50,000-line cases: insertion at both ends, deletion to empty, and insertion from empty. All ranges were ordered and in bounds, and every result exactly matched its target. The large two-ended change used the documented one-block fallback. The bundled-editor test confirms that cursor and undo survive between changed *lines*. A common edit to an unchanged part of the *same* paragraph now loses those protections; see finding 25. The large-note fallback itself does not warrant more machinery. [src/editor.js:88](src/editor.js#L88) · [src/editor.js:99](src/editor.js#L99) · [src/editor.js:118](src/editor.js#L118) · [tests/review-followup.test.cjs:121](tests/review-followup.test.cjs#L121)
- **20 — Partial.** The original BOM/CRLF, trailing blank line in a YAML scalar, and correction-in-place example passes. Invalid edited YAML is journaled with a hold, and the save adapter refuses a held revision. Reopening preserves that hold **until the next body edit**, which can release invalid YAML to the vault; see finding 23. Two smaller limits: the validator accepts the literal scalars `null` and `~` as if they were empty input, and equal-text lines with different endings are matched by occurrence rather than position. In a mixed-ending fixture, removing the first of two identical YAML list entries changed the surviving entry from LF to CRLF. That latter case changed no property value; qualifying the byte-preservation claim is sufficient. [app.js:116](app.js#L116) · [app.js:133](app.js#L133) · [src/editor.js:223](src/editor.js#L223) · [notebook.js:141](notebook.js#L141) · [tests/review-followup.test.cjs:100](tests/review-followup.test.cjs#L100)
- **21 — Complete for ordinary rate-limit responses and the approved sharing scope.** Separate pages on the same origin consult the repository's stored deadline. The passing test covers a late successful request and a second page. I exercised the camera's image-write adapter: a future deadline caused zero requests; an expired deadline and ordinary nonnumeric junk allowed the write. Advancing the test clock past the deadline resumed requests. The camera scheduler uses the supplied deadline, and a folder error now preserves it. Low-priority hardening: a stored string of `Infinity` kept the synthetic camera blocked indefinitely, and rolling the clock back resurrected an expired stored timestamp. The app does not normally write infinity. A finite-number check is proportionate; I would not add clock synchronization or cross-device coordination. [github-mode.js:13](github-mode.js#L13) · [github-mode.js:30](github-mode.js#L30) · [github-mode.js:72](github-mode.js#L72) · [notebook.js:121](notebook.js#L121) · [capture.html:11](capture.html#L11) · [capture.js:60](capture.js#L60) · [tests/review-followup.test.cjs:160](tests/review-followup.test.cjs#L160)
- **15 — Partial.** A fresh connection starts unconfirmed. Its own first write confirms it, and its own later denied PUT clears that confirmation. The new error correctly describes both permission and repository-rule causes and includes GitHub's message. A different open tab can still stamp confirmation onto a replacement credential; see finding 26. [github-mode.js:60](github-mode.js#L60) · [github-mode.js:108](github-mode.js#L108) · [github-mode.js:289](github-mode.js#L289) · [github-mode.js:300](github-mode.js#L300) · [tests/review-storage.test.cjs:49](tests/review-storage.test.cjs#L49)
- **3 — Complete for the approved link cases.** Lookup skips fenced and indented examples and stops searching when it leaves the requested parent heading. The assembled-page test checks the actual cursor position for two sections with the same child heading and the message for a missing child. No broader Markdown-parser change is justified by this finding. [app.js:200](app.js#L200) · [app.js:218](app.js#L218) · [app.js:237](app.js#L237) · [tests/review-followup.test.cjs:81](tests/review-followup.test.cjs#L81)
- **16, consent — Complete.** The editor and camera both name the repository, old and new branches, unsaved notes, and queued photos in the confirmation. The adapter requires acceptance before storing the new branch. [app.js:513](app.js#L513) · [capture.js:120](capture.js#L120) · [github-mode.js:101](github-mode.js#L101) · [tests/review-storage.test.cjs:64](tests/review-storage.test.cjs#L64)

**Test timeout verified.** On Node 24.18.0 I ran two sequential 33-second synthetic tests in one file alongside a separate 62-second test. Both 33-second tests passed, including the one finishing after 66 seconds overall. The slow test timed out at 60 seconds and returned a failing exit code, as intended. This deliberate timeout was a separate probe, outside the 52-test project run. [package.json:10](package.json#L10)

### New findings

**23. High — a body edit after reopening publishes invalid properties.** Through the assembled editor I entered `title: [broken`, waited for the held draft to reach IndexedDB, closed, and reopened against the same database. The draft restored with its hold intact. I typed in the **body only** and saved. The synthetic vault received the malformed frontmatter and the new body. Displaying the recovered draft makes its invalid prefix the new comparison baseline; the next edit sees an “unchanged” prefix and creates a revision without the hold. Switching away and redisplaying a held note follows the same code path. Preserve the current hold across body-only edits and copies. Revalidate when the user changes Properties, clearing the hold only when the corrected value is valid. Add one close/reopen/body-edit regression through the assembled page. [app.js:133](app.js#L133) · [app.js:152](app.js#L152) · [app.js:312](app.js#L312) · [app.js:462](app.js#L462) · [notebook.js:68](notebook.js#L68)

**24. Medium — Save can leave a recovered device journal unused, and reconnect can be blocked by the guard.** I made journal staging fail and made the destination unavailable, then restored the journal alone. Clicking Save again left the note marked “Not saved on this device.” Restoring destination writes did clear the guard. If the destination instead needs a fresh token, the same-vault reconnect form is blocked before it can renew access. Copying text elsewhere is a manual escape, but the app cannot detect the copy and still refuses to switch. Keep the guard. Have explicit Save retry the latest failed journal revision, and allow same-destination reauthorization while retaining the current in-memory notebook until its edits are durable. An ordinary destination outage does not require a new discard or migration system. [notebook.js:78](notebook.js#L78) · [notebook.js:115](notebook.js#L115) · [app.js:502](app.js#L502) · [app.js:508](app.js#L508) · [app.js:542](app.js#L542)

**25. Medium — an external append to a paragraph loses cursor position and local undo within that paragraph.** I inserted and saved a word near the start of a one-line note. A second synthetic writer appended a sentence to its end. On refocus the saved text was correct, but the cursor moved from offset 10 to 0. Undo then left my inserted word in place. The line diff replaces the entire paragraph, including its identical prefix. Trim the common character prefix and suffix within each changed hunk before dispatching it to CodeMirror. Keep the bounded line diff and add the one-paragraph case alongside the existing multi-line test. [src/editor.js:118](src/editor.js#L118) · [src/editor.js:188](src/editor.js#L188) · [tests/review-followup.test.cjs:121](tests/review-followup.test.cjs#L121)

**26. Low — an older session can confirm a newer credential.** In two simulated pages, I connected with synthetic token A, reconnected with B and remembered B, then made A's first successful write. Restoring B reported confirmed write access even though B had never written. The shared session record reuses the generation, and the confirmation write checks only that generation. This affects status reporting; GitHub still enforces access. Give each credential replacement its own confirmation generation, or check credential identity before updating the remembered confirmation. [github-mode.js:108](github-mode.js#L108) · [github-mode.js:289](github-mode.js#L289) · [github-mode.js:300](github-mode.js#L300)

### README accuracy

- **Medium — the two advertised hosted entry points returned HTTP 404.** Anonymous GETs to the exact editor and camera URLs both returned 404 on 2026-12-03. An anonymous GitHub API check for `index.html` in the public app repository's default revision also returned 404. This checkout contains the packaged editor; the public download instructions are not currently a verified way to obtain it. Label the URLs as planned until a published revision and both entry points have been checked. [README.md:57](README.md#L57) · [README.md:66](README.md#L66) · [.github/workflows/pages.yml:24](.github/workflows/pages.yml#L24)
- **Medium — the durability and Properties guarantees are broader than the implementation.** “Every keystroke is first stored” and unconditional crash recovery describe the intended sequence as a guarantee. Journal writes are asynchronous, can coalesce, and can fail while a destination save succeeds. State that a completed device-journal write survives reopening. The promise that invalid edited YAML stays off the vault is contradicted by finding 23; the exact-byte guarantee has the limited exception in resolution 20. “Everything it writes is plain Markdown” also overlooks binary photo attachments. These require wording corrections and the hold fix, not a redesign of journaling. [README.md:6](README.md#L6) · [README.md:44](README.md#L44) · [README.md:149](README.md#L149) · [README.md:164](README.md#L164) · [notebook.js:78](notebook.js#L78) · [notebook.js:115](notebook.js#L115) · [media.js:74](media.js#L74)
- **Low — qualify launch and photo-tray instructions.** Hosted offline launch requires successful service-worker installation and shell caching, beyond simply visiting the page. Downloading the app is one way to edit a local folder; the button also works from HTTPS when the browser exposes the folder picker. The tray shows images discovered after its baseline for the open note, so a photo uploaded before opening the note need not appear there. The photo remains in the vault. Describe those conditions in the README. [README.md:18](README.md#L18) · [README.md:61](README.md#L61) · [README.md:70](README.md#L70) · [README.md:202](README.md#L202) · [offline.js:2](offline.js#L2) · [scripts/sw.template:8](scripts/sw.template#L8) · [app.js:497](app.js#L497) · [media.js:139](media.js#L139)
- **Low — distinguish supported code paths from tested platforms.** The browser table and “fully rendered” reading view can be read as compatibility guarantees. The README itself correctly reports desktop checks and an outstanding physical-camera check. Label untested platforms as expected to work, and describe rendering as the supported Markdown and math subset. GitHub retry deadlines likewise specify the earliest allowed retry in an active page, not an exact background-save time. [README.md:106](README.md#L106) · [README.md:156](README.md#L156) · [README.md:170](README.md#L170) · [README.md:235](README.md#L235) · [src/markdown.js:15](src/markdown.js#L15) · [app.js:287](app.js#L287)

## Triage of the second check (Claude, 2026-12-03)

Ian's rule for this round: fix real bugs, document improbable edge cases instead
of coding for them, and remove edge-case code added earlier. New tests are at
the end of `tests/review-followup.test.cjs`. `npm test` runs 55 tests.

**Fixed**

- **23. A reopened draft lost its YAML hold.** Properties are now checked
  whenever they differ from the version saved in the vault, not from the
  displayed draft. A copy made from a held note is held too.
- **24 (Save).** Every sync first retries device writes that failed earlier.
- **25. An external edit moved the cursor within a changed line.** Each line-level
  change is narrowed to the characters that actually differ.
- **README wording.** The README now covers:
  - notes and image files;
  - edits stored "within moments";
  - offline launch once the app is cached;
  - local folders from the hosted editor;
  - untested browsers labeled "expected to work";
  - the frontmatter line-ending rule;
  - retry timing in the open page;
  - the photo tray's condition;
  - the supported-Markdown wording.

**Removed as edge-case code, per Ian**

- **Sharing the GitHub wait through `localStorage` (21).** The wait is per page
  again. It is still never cleared early. This also removes the stored-`Infinity`
  and clock-rollback cases.
- **Branch-rename consent (16).** A session now follows the repository's current
  default branch, with no prompt. Saves remain protected by blob SHAs.
- **Nested heading search (3).** `[[Note#A#B]]` looks for heading B anywhere in
  the note. Code examples are still skipped.
- **Per-line endings inside properties (20).** Edited properties use the
  frontmatter's line ending.

**Documented, not fixed**

- **24 (reauthorizing while a draft exists only in the page).** This needs a
  journal failure and an expired token at the same moment. The guard explains
  the way out: copy the text.
- **26. An older tab can mark a newer token "confirmed".** This affects only the
  status label, and GitHub still enforces access.
- **20. The validator treats `null` or `~` as empty properties.** These are
  harmless and unlikely to be typed.
- **The hosted URLs return 404.** Expected until the first push and Pages setup.
