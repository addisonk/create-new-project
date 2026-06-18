# Infra And Service Identities

This file records non-secret service metadata detected from committed docs,
config, and package scripts. Do not add API keys, tokens, passwords, local
`.env` contents, or machine-specific plugin install paths beyond documented
examples.

## Repository

- GitHub: `addisonk/create-new-project`
- App type: Claude Code and Codex plugin/skill repository

## GitHub Actions

- Workflow: `.github/workflows/auto-bump.yml`
- Purpose: auto-bump plugin version on pushes to `main`
- Uses `GITHUB_TOKEN` through the workflow runtime, not committed credentials.

## Plugin Manifests

- Claude plugin manifest: `.claude-plugin/plugin.json`
- Claude marketplace catalog: `.claude-plugin/marketplace.json`
- Codex plugin manifest: `.codex-plugin/plugin.json`
- Codex marketplace catalog: `.agents/plugins/marketplace.json`

## External Services

- No runtime Vercel, Convex, Supabase, Clerk, Expo/EAS, Cloudflare,
  Trigger.dev, Sentry, or PostHog service identity was detected for this repo
  itself.
