# Changelog

## 2.0.0 (2026-11-28)

First installable version, packaged as a Claude Code plugin.

- Installs from GitHub with `/plugin marketplace add` and `/plugin install`; `/caretaker setup` does the rest.
- Your data moved out of the code folder into a per-user data folder, so updates never touch it. `migrate` copies an older install.
- Before/after screenshots of each change (desktop and mobile, change outlined), shown at your approval and inline in the client's preview email.
- Local dashboard: requests, screenshots, clients, usage, reports, settings. It cannot approve, edit, publish or email.
- Site checks on demand, with a PDF report and a comparison with the previous check.
- Weekly reports per client (one-page summary plus full report), optionally on a schedule on your computer.
- Stricter publish guard: if the site has other unpublished changes, your approval must explicitly accept that they go out too.
- 116 offline checks (73 ledger, 43 app).

## 1.0.0 (2026-11-16)

Personal version: job ledger with two approval gates, `/caretaker` skill, hourly Gmail-only inbox watcher, tested end to end on a test site.
