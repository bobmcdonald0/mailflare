# Repository agent instructions

All agent guidance for this repository lives in [`CLAUDE.md`](CLAUDE.md). Read it before changing code; in particular:

- **Schema changes** need a migration for SQLite, PostgreSQL and MySQL in the same change, a refreshed migration bundle, and passing tests. See "Schema and migrations" in `CLAUDE.md`.
- **New, renamed or removed tables** need the backup and restore table lists updated. See "Backups" in `CLAUDE.md`.

Validation commands (lint, type check, tests) are listed under "Commands" in `CLAUDE.md`. Run them before handing work back.
