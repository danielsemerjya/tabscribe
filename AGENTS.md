# AGENTS.md

Instructions for AI agents working in this repository.

## Maintain a release log

Append an entry to `CHANGELOG.md` (repo root) for every change you make. Do this on the same turn as the code change — not later, not only when asked. If `CHANGELOG.md` does not exist, create it.

Cover:
- **Functional changes** — new features, behavior changes, UI additions or removals, prompt or pricing-table updates.
- **Bug fixes** — what was broken, what now works.

Keep entries terse and chronological, newest at the top. Suggested format:

```
## YYYY-MM-DD
- Fixed: <short description> (<paths or symbols touched>)
- Added: <short description>
- Changed: <short description>
- Removed: <short description>
```

One bullet per change. Reference the file or function when it helps a future reader locate the work. Skip purely internal refactors that have no user-visible effect.
