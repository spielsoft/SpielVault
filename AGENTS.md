# SpielVault

A static, backend-free web editor for Ian Spielman's Research Vault, an Obsidian vault
kept in a private GitHub repository. A SpielSoft project. `SPECIFICATION.md` is the source
of truth for what to build; read it before any design or code change.

## Who Ian is

How Ian wants agents to work with him is in his Profile,
`/Users/ispielma/Documents/CV and profile information/Profile/`. Read its `README.md` and
`preferences.md` before substantial work. Explain consequential design choices plainly;
he is a physicist, not a software engineer.

## Keeping the specification current

- When a design decision is made or changed, edit `SPECIFICATION.md` so it states the
  design as it now stands. Do not append changelogs or amendment sections; git carries
  the history.
- Resolve an open question by moving its answer into the body of the specification and
  deleting the question.
- MVP scope is what the specification lists under "MVP requirements." Items under
  "Beyond MVP" wait until Ian asks for them.

## Boundary with the vault

- This repository holds app code and documentation only. The vault itself lives at
  `~/Documents/Research Vault` and is maintained from Claude Code sessions under the
  vault's own `AGENTS.md`.
- Do not read notes from, write to, or change the conventions of the vault from this
  project. Where SpielVault needs a vault-side change (see "Changes needed in the vault's
  own rules" in the specification), record the need in the specification and tell Ian.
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

## Security

- The app talks only to `api.github.com`. No third-party scripts at runtime; bundle every
  dependency, including MathJax. Keep a Content Security Policy that enforces this.
- The GitHub token lives only in the user's browser. Never log it, commit it, or send it
  anywhere but `api.github.com`.

## Writing

Plain, active voice. No hedging, padding, or grand claims. Avoid frequent em dashes, and
never use "delve," "foster," or "leverage."
