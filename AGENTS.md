# AGENTS.md

Read the shared machine setup checklist first:

`/Users/addisonkowalski/Dropbox/.agents/docs/agent-machine-setup.md`

## Project

`addisonk/create-new-project` is an agent plugin that scaffolds a full
cross-platform product from deterministic templates and scripts. It supports
Claude Code and Codex plugin/skill workflows.

## Common Commands

```sh
pnpm install
pnpm dev
pnpm build
```

The repo is mostly templates, scripts, plugin manifests, and skill
instructions. Keep generated-project behavior in the scripts/templates rather
than hand-recreating scaffold output in prose.

## Services And Env

Non-secret service identity notes live in `.agent-context/infra.md`.

Do not commit local plugin install symlinks, generated project output, API keys,
or machine-specific runtime artifacts.

## Release Notes

The GitHub Actions workflow auto-bumps plugin versions on pushes to `main`.
Follow the existing README release/update flow rather than manually editing
marketplace metadata unless the change requires it.
