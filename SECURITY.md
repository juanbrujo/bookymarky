# Security policy

## Reporting a vulnerability

Please **do not open a public issue** or describe the problem in a pull request.

Report it privately through GitHub: **[Report a vulnerability](https://github.com/juanbrujo/bookymarky/security/advisories/new)**.

Include what the problem is, how to reproduce it and its possible impact. Test only against your own installation, and keep the finding private until a fix is available.

This is a personal project, so there is no guaranteed response time.

## Supported versions

Only the latest release gets security fixes.

## Automated checks

- **gitleaks** (secrets) and **semgrep** (static analysis) run on every pull request, on every push to `main` and weekly.
- **npm audit** runs in CI and fails on high severity problems.
- **Dependabot** proposes updates for dependencies and for the GitHub Actions, which are pinned by commit.
