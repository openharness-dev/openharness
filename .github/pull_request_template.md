<!-- Thanks for contributing! Please read CONTRIBUTING.md first. Security fixes: report privately first (SECURITY.md). -->

## What and why

<!-- What does this change, and why? Link the issue: "Fixes #123". -->

## How it was tested

<!-- Commands you ran, screenshots for UI changes. -->

## Checklist

- [ ] Tests added or updated, and the local checks in CONTRIBUTING.md pass
- [ ] Docs updated (README, `docs/`) if behavior, configuration or deployment changed
- [ ] Database changes: a new migration (committed ones are never edited); new tenant tables have row-level security, tenant-role grants and composite `(id, org_id)` foreign keys
- [ ] Spec changes: `spec.generated.ts` regenerated; user-visible features have a QA case
- [ ] No secrets, API keys or personal data in code, specs, fixtures or logs
