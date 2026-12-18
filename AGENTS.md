# swlc (Yacht Race Game) Workspace Rules

- **Version Policy**: Game version starts at `0.0.1`. On every update/commit, run `npm run bump` (Base-10 carry rule: increments patch by 1; when >= 10, carries +1 to minor, and >= 10 carries +1 to major).
- **Static Tailwind CSS**: Whenever Tailwind classes change in `public/`, run `npm run build:css` so `public/vendor/tailwind/tailwind.min.css` stays up to date (zero CDN dependencies).
- **Pre-Commit Verification**: Always run `npm test` and confirm 100% PASS before committing.
- **Security**: Keep localhost-only admin checks (`isLocalAdminRequest`) + optional `ADMIN_KEY` timing-safe remote operator auth (`isAdminRequest`) on start/stop/reset/course/wind/trail-mode/mark-edit/demo routes, and never commit `.env`, `node_modules/`, or `bin/*.exe`.
- **CP949 Batch Launchers**: `서버실행.bat` must use Windows CP949 CRLF encoding.
