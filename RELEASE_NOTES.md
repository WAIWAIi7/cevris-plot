# Cevris Plot 0.9.0 — Start from a table

2026-12-18 · [开发者日志与验收记录](docs/RELEASE_CHECKS_090.md) · [Release downloads](https://github.com/WAIWAIi7/cevris-plot/releases/tag/v0.9.0) · [Release CI](https://github.com/WAIWAIi7/cevris-plot/actions/runs/50313043840)

- Import or paste a table on the home page. Preview actual rows, add study context and choose from offline suggestions or all 105 templates.
- Keep measurements when switching charts, retain compatible field selections, undo changes and recover the previous imported workspace during the current page session.
- Fix automatic mappings on 16 template round trips, formula results in Excel and duplicate numeric coordinates. Volcano plots prefer adjusted P values. Manhattan plots prefer raw P values.
- Keep single and composite previews in bounded memory. Remove temporary R inputs after rendering, verify cached exports before reuse and preserve attachments for reproduction bundles. Existing files remain in place.
- Recover pinned GitHub downloads through the official asset API. Reuse complete local Node installations when an agent supplies a bare executable. The launcher checks version and installation identity before reusing a server.
- Preserve Chinese paths when an agent supplies a Unix locale to Windows R. Report long installation steps every 30 seconds and bound npm network retries.
- Windows x64 preview. Use a separate installation folder and migrate saved projects explicitly. Doubao client import and store approval remain unverified.

### Post-release verification

All 113 local tests passed. All 105 templates rendered in R and all 105 standalone R scripts ran independently. The three GitHub checks passed on the tagged commit. All seven public downloads matched the local files. A fresh installation using the published CMD and an existing Node and R environment passed SVG, PDF, PNG and TIFF checks.

One installation encountered an npm idle timeout. Running the installer again in the same folder reused the cache and completed successfully. See the [installation guide](docs/INSTALLATION.md) for offline preparation and log locations.

# Cevris Plot 0.8.2 — bootstrap environment forwarding

- The standalone CMD/PowerShell entrypoints now forward FIGURE_RSCRIPT and FIGURE_R_LIBS when explicit R parameters are omitted. Explicit parameters continue to take precedence.
- Regression coverage executes the real bootstrap flow with both environment-only and explicit R configuration.
- Add a double-click DeepSeek Harness registration entrypoint and a dedicated Doubao desktop resource ZIP with documented size limits, host-specific instructions and store-review boundaries.

# Cevris Plot 0.8.1 — first-launch fixes

- When an agent supplies a standalone Node executable without npm, retain it for HTTPS downloads and install a complete app-local Node runtime automatically.
- Retain an empty, writable temporary directory after installation cleanup, so the first automatically launched R process does not inherit a deleted TEMP/TMP path.
- Includes all file-only deployment improvements from 0.8.0 below; published 0.8.0 assets remain unchanged.

# Cevris Plot 0.8.0 — file-only Windows deployment

- Unpack the pinned official R EXE with innoextract; never execute Inno Setup or fall back to registry-writing installation.
- Reuse external Node/R and explicitly selected R libraries; save app-local configuration for later CLI/web launches.
- Prefer Node/OpenSSL for archives and CRAN packages; support preloaded Node/R/extractor archives and offline retries. Pin runtime SHA-256 independently of mirror checksum-page availability.
- Use the supplied frontend; disable npm lifecycle scripts, reuse matching dependencies, and retain a complete frontend if an explicitly requested rebuild fails.
- Configurable installation directory; optional shortcuts; transcript logs, bounded child processes, staging validation, cache cleanup and serialized repeat installation. No default pause or modal installer.
- Remove the fixed 2 GB disk-space gate; show an estimate based on missing components. See [installation guide](docs/INSTALLATION.md).
- Add a local DSH/agent Skill registration helper and a configurable directory for tool-enabled Doubao hosts. Client-specific end-to-end certification remains pending; see [host guide](docs/AGENT_HOSTS.md).

# Cevris Plot 0.7.2 — download recovery

- Retry interrupted transfers, including TLS disconnections, up to three times; then try the Windows download client with normal certificate validation.
- Every runtime and release archive remains checksum-verified before installation. Failed downloads return a nonzero exit status and can be retried.
- Windows installation and launcher wrappers preserve failures instead of reporting success after a pause.
- The installer checks for 2 GB of free space and supports an alternate destination.

# Cevris Plot 0.7.1 — preview

- Unified the project, Skill and archive name as Cevris Plot / `cevris-plot`; preserved existing project schemas and browser drafts.
- Owner-curated homepage: 011, 035, 054, 058, 071, 073, 077, 102. Legacy empty preferences now use these defaults; personal saved choices remain intact.
- Manhattan demo: 24,000 synthetic variants across 12 chromosomes, local association clusters and smaller points. Imported measurements are never padded or duplicated.
- Standalone R export handles large embedded tables efficiently and preserves Unicode under Windows source locales.
- Agent-created projects now inherit the selected template's visual defaults, matching the browser's starting point.
- Added compressed-XLSX expansion checks; increased the bounded project request allowance to accommodate original data plus editable copies.
- Windows invokes the actual R interpreter, so a render timeout or shutdown does not leave a wrapper's computation running.
- Added Skill metadata, repository CI, contribution templates and release package checks.
- Added a checksum-verified standalone Windows installer, automatic browser launch and a current-user Start Menu shortcut. Runtime downloads retry interrupted transfers and fall back across official CRAN mirrors.
- CSV export also neutralizes negative formula-like text while preserving negative numeric measurements.

## Scope

105 R templates (including visual variants), 28 palettes, Chinese/English interface, local data input, style reuse, compositions up to 12 panels, SVG/PDF/PNG/TIFF, editable JSON, and standalone R source. The manual workflow works offline after dependencies have been installed.

Windows x64 is the supported installation target. macOS/Linux installation, arbitrary free-position layouts, a web-embedded AI chat, full transcriptomics preprocessing, and universal consumer-chat Skill installation are not promised. Prism export has been removed.

See SECURITY.md for the current dependency findings. GitHub Actions is supplied but must run in the actual remote repository before hosted CI can be described as passing.

Local verification evidence and its limits are recorded in [release checks](docs/RELEASE_CHECKS.md).
