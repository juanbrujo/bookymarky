# Contributing

Thanks for helping. For anything larger than a fix, open an issue first so we can agree on the approach.

## Scope

bookymarky is a small library for one person. Changes that keep it simple are welcome: no framework, no build step, and as few dependencies as possible.

## Language

Everything is in English: interface, documentation, comments, identifiers, commits, issues and pull requests.

## Code standards

- **Intention-revealing names** and small functions that do one thing.
- **No magic values.** Name the constant.
- **JSDoc on modules and functions.** The description says what it is for; tags cover parameters, results and errors. Browser code also carries types, which `npm run typecheck` verifies.
- **Other comments explain why, not what.**
- **Tests for behavior.** New behavior comes with tests, and a bug fix with a regression test.
- **Security by default.** Pages, files and model output are untrusted: validate them on the server and insert them as text. No secrets in the repository.

Biome takes care of the format: `npm run format`.

## Pull requests

1. Branch from `main`: `feat/<description>`, `fix/<description>` or `chore/<description>`.
2. One topic per pull request.
3. Run `npm run check` and `npm run test:e2e`.
4. Add your change under `Unreleased` in [CHANGELOG.md](CHANGELOG.md) if people will notice it.
5. Wait for CI and Security to pass. Pull requests are squashed into one commit.

Commits follow [Conventional Commits](https://www.conventionalcommits.org/): `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `ci` or `perf`. Breaking changes add `!` after the type.

## Versions

The project follows [Semantic Versioning](https://semver.org/). For someone who runs bookymarky:

| Part      | When it changes                                                                         |
| --------- | --------------------------------------------------------------------------------------- |
| **Major** | Updating needs manual steps, such as new required settings, or old backups stop working |
| **Minor** | New features. Migrations that `npm run deploy` applies on its own belong here           |
| **Patch** | Fixes                                                                                   |

The app and the extension share one version.

To publish one, move the `Unreleased` notes to a new version in `CHANGELOG.md`, commit, and then:

```bash
npm version minor        # or patch, or major: updates both versions and creates the tag
git push --follow-tags
```

The Release workflow runs every check, then publishes the release with those notes and the packaged extension.
