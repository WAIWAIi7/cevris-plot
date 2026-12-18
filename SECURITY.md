# Security and release status

This is a local desktop-browser application. The server binds to `127.0.0.1`, checks request origins, and requires its local session token for data APIs. Do not expose it as a public hosted service. Data and project bundles remain user-controlled files; bundles include source data.

## Dependency review — 2026-12-18

Version 0.9.0 pins ExcelJS transitive dependencies to unzipper 0.12.5 and glob 15.0.8. See the [unzipper advisory](https://github.com/advisories/GHSA-2756-j7rr-9464) and [glob advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g). The clean install and XLSX regression tests cover the application's in-memory workbook path, including formula results, dates and sheet selection. Both full and production-only npm audits returned zero reported vulnerabilities on this date. That result covers known package advisories at the time of the scan.

Previews use a bounded in-process cache. R still requires temporary local files during rendering. Normal completion and handled errors remove them. An interrupted process can leave files behind. Explicitly saved projects, downloaded files, browser drafts and old cache directories may contain sensitive data. Check reproduction bundles before sharing them.

## Dependency review — 2026-11-05

For 0.8.0, the production audit against https://registry.npmjs.org returned **0 reported vulnerabilities** during the local check. This is a dated registry response, not a security certification. The previous snapshot below is retained for context; no claim is made that moving frontend-only packages to devDependencies fixed the historical ExcelJS advisory. CI repeats the production audit against the committed lockfile.

## Previous snapshot — 2026-11-04

Version 0.6.2 updates `csv-parse` to 7.0.3 and overrides ExcelJS's UUID dependency with 11.1.1, validated with CSV/Excel fixtures and the complete local test suite. These address [csv-parse GHSA-8cw4-87c7-c6xx](https://github.com/advisories/GHSA-8cw4-87c7-c6xx) and [UUID GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq).

`npm audit --omit=dev` reported **8 moderate, 0 high and 0 critical package entries**. The remaining dependency chain is ExcelJS → archiver/archiver-utils/readdir-glob/zip-stream/glob/rimraf → minimatch. These are propagated dependency entries, not eight distinct demonstrated exploits in the application. The underlying advisory is [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249), involving pattern amplification. This app imports XLSX through the in-memory Workbook API and does not expose user-supplied filesystem glob patterns. That observation does not substitute for a complete security audit or dismiss the dependency finding.

The audit tool suggests downgrading ExcelJS or making incompatible transitive upgrades. Neither is applied blindly: Excel loading, formulas, dates and sheet selection need compatibility verification. Track an upstream compatible update or replace the XLSX adapter with equivalent tests before claiming a clean dependency audit. Source may be published as a development release with this finding disclosed; it is not certified secure or ready for public server deployment.

Source and Skill archives exclude `.data`, `.runtime`, installed dependencies, logs and verification files by allowlist. Packaging also scans common credential patterns and personal machine paths. Pattern scanning is not a complete secret-detection guarantee. Never attach private experimental data or tokens to public issues; use a minimal synthetic example.

Private vulnerability reporting availability is not verified here. Use repository issues only for non-sensitive synthetic reproductions; do not post credentials or private experimental data.
