# SpielVault

SpielVault is a SpielSoft note editor for local Obsidian folders and private
GitHub vaults. Read [README.md](README.md) for the current editing, recovery,
testing and hosting workflows. Update it when user-facing behavior changes.

## Who Ian is

How Ian wants agents to work with him is in his Profile,
`/Users/ispielma/Documents/CV and profile information/Profile/`. Read its `README.md` and
`preferences.md` before substantial work. Explain consequential design choices plainly;
he is a physicist, not a software engineer.

## Maintaining the app

- Keep one editor for both storage modes. Use Obsidian's default Live Preview
  as the reference for supported Markdown. Preserve existing frontmatter and
  both versions of a note when a save conflicts.
- A note should look right in SpielVault and look right in Obsidian. "Right"
  may differ slightly between the two. Treat Obsidian as a guide to what
  correct looks like, not a design to copy: a rendering issue matters when the
  note looks wrong in SpielVault, not merely because it differs from Obsidian.
- Keep local launch working directly from `index.html`. Development and tests
  must also run without a local server. GitHub access uses the vault owner's
  resources and credentials.
- After changing runtime assets, run `npm run build` and `npm test`. Commit
  updated bundles and the generated offline shell with their sources. GitHub
  Pages packages those committed assets.

## Boundary with the vault

- Ian's vault lives at `~/Documents/Research Vault` and has its own
  `AGENTS.md`. Do not read its notes, write to it or change its conventions
  from this project. Tell Ian if a change needs to be made in that workspace.
- Obsidian compatibility is a requirement, not a nicety. Anything SpielVault writes
  (note text, frontmatter, image names, embeds, attachment locations) must read and render
  in Obsidian with default settings exactly as if Obsidian had written it.

## Public repository

The remote, `spielsoft/SpielVault`, is public.

- Never commit vault content, notes, images from talks, tokens, or anything copied from
  the real vault. Tests and examples use synthetic notes.
- Develop and test against a throwaway test repository, never the real vault repository,
  unless Ian says otherwise.
- Pushing publishes. Push only when Ian asks.
- Whether Pages runs from the app repository or a vault repository, deploy
  only the packaged public app. Keep vault files out of the Pages artifact.

## Security

- The app talks only to `api.github.com`. No third-party scripts at runtime; bundle every
  dependency, including MathJax. Keep a Content Security Policy that enforces this.
- The GitHub token lives only in the user's browser. Never log it, commit it, or send it
  anywhere but `api.github.com`.

## Writing

Plain, active voice. No hedging, padding, or grand claims. Avoid frequent em dashes, and
never use "delve," "foster," or "leverage."
