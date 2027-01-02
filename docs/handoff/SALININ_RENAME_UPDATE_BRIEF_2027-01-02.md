# Salinin Rename Update Brief — 2027-01-02

For Rizki and Antigravity. Read this before renaming Catetin to Salinin in the product.

## Decision
- Product name: **Salinin** (Rizki's proposal, chosen 2027-01-02 after handle/domain checks on Salinin, Tuturin, AlihSuara).
- Tagline: **"Salinin rekamanmu jadi teks."** Always pair name + audio angle in bios, hero, and first posts; *salin* alone reads as copy-paste.
- Brand assets: `docs/brand/salinin/` (SVG masters + README with colors/type/usage).
- Handle/domain status at decision: salinin.id/.com/.app showed no registry record (appear unregistered, registrar checkout confirms price); X @salinin is taken by an inactive account, so X needs a qualifier handle; Instagram/Threads @salinin unverified behind login walls; LinkedIn company/salinin not found. No accounts created, no domains bought yet.

## Work for Antigravity (rename slice)
1. Replace user-facing "Catetin" with "Salinin" across web UI, landing, pricing, privacy, FAQ, account center, emails/templates, and ID/EN translations. Keep a grep report: remaining "Catetin" hits must be only historical docs, archive-format compatibility (`.catetin` import), or code identifiers deliberately kept.
2. Wire brand assets: favicon from `docs/brand/salinin/favicon.svg`, logo mark in header, OG image meta from `og-image-1200x630.svg` (export PNG at build time if the platform needs raster), PWA icons from `profile-avatar.svg`.
3. Update product config/metadata: app name, page titles, meta description (include tagline), manifest name/short_name.
4. Archive compatibility: existing `.catetin` exports must still import. New exports may use `.salinin` only if import accepts both; add a test.
5. Update docs: CURRENT_STATUS, handoff README reading order, provider decision doc title references, roadmap. Mark old Catetin naming as historical, do not rewrite history in dated briefs.
6. Tests: update string assertions for the new name; add a test that no user-facing page renders "Catetin" except the archive-compatibility note. Run typecheck + targeted suites and report results.

## Hard gates (unchanged)
- No production deploy, no production D1 migration, no R2/payment activation, no secret creation without Rizki's explicit approval.
- Cloud transcription stays feature-gated off and payments disabled until the Phase 1 fix brief blockers are fixed and re-reviewed (server-side duration probing + verified settlement, preview trimmed to 180s before provider upload, entitlement as single fail-closed spend source; then Scribe `scribe_v2` / AssemblyAI `speech_models: ['universal-2']` pinning).
- Privacy copy must name ElevenLabs Scribe and AssemblyAI Universal-2 where audio is uploaded, unless Rizki explicitly decides otherwise.
- Nothing posts publicly from brand accounts without Rizki approving exact copy, account, and timing. No personal-account promotion; founder anonymous until reveal.

## Work for Rizki (outside the repo)
- Check @salinin in the Instagram app (settles Threads too); fallbacks salinin.id / getsalinin, one identical handle across Instagram and X preferred.
- Create dedicated brand email, claim handles, create LinkedIn Company Page.
- Registrar checkout for salinin.id (confirm price before buying); salinin.com defensive second if cheap.
- Upload profile avatar/banner PNGs generated from the SVG masters.

## Definition of done for this slice
Rename merged with grep report, assets wired, archive import test passing, typecheck + targeted tests green, docs updated, and a short report back to Rizki/Ultron listing anything still saying Catetin and why. Stop there; Phase 1 fixes are the next engineering slice.
