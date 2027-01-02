# Salinin — Antigravity Fix Brief (Phase 1 first)
Prepared 2026-12-29 from deep review; committed to repo 2027-01-02 at Rizki's request after the Salinin rename landed (head checked `c1bbbe7`).
Status re-verified 2027-01-02: blockers unchanged — Scribe still `scribe_v1`, AssemblyAI still legacy `speech_model: 'universal'`, compressed duration still client-declared, preview still capped by `audio_end_at` not trimmed.
API keys: Rizki is creating ElevenLabs + AssemblyAI accounts (brand email) and will wire `ELEVENLABS_API_KEY` / `ASSEMBLYAI_API_KEY` via `.dev.vars` / Worker secrets with Antigravity. Keys existing does NOT open the cloud gate.
Suggested repo path: `docs/handoff/ANTIGRAVITY_FIX_BRIEF_2026-12-29.md`


## Hard gates — do not cross without Rizki's explicit approval
- No production deploy, no production D1 migration, no R2/payment activation, no secret creation.
- Cloud transcription stays feature-gated off; payments stay disabled.
- Do not enable public preview or paid cloud. These fixes are pre-launch.
- Work in small, separately testable slices. Report after Phase 1 before starting Phase 2.

## Phase 1 — money + preview privacy (run this first)
Goal: a user cannot steal quota, and a preview cannot leak the full recording.

### 1A. Real duration probing + verified settlement
- Stop trusting client-declared duration for MP3/MP4/M4A/WebM (`worker/transcription/media-probe.ts:166-178`).
- Probe duration server-side from the actual bytes/container; reject or fail closed when duration cannot be verified. WAV header fields alone are not proof; video containers must not pass as audio.
- Reserve on probed duration. Settle on provider-reported duration, not capped silently at a spoofed reservation. If provider duration exceeds reservation beyond a small tolerance, handle it explicitly (top-up reservation / fail / refund per policy) — never settle 1s for a 2-hour file.
- Acceptance tests: 2-hour file declared as 1s reserves/settles ~2 hours or is rejected; malformed/truncated headers fail closed; settlement mismatch is surfaced, not swallowed.

### 1B. Trim preview before it leaves Catetin
- Preview is 3 minutes. Trim/cut to 180 seconds **before** upload to AssemblyAI — today the full file (up to 100 MiB / 4h) is uploaded and only transcription is capped with `audio_end_at`.
- Truncate the stored preview transcript to the preview range as well; transcript duration must not disagree with the transcribed range.
- Acceptance tests: provider receives ≤180s of audio for a long preview file (assert uploaded byte/duration bound in a mocked provider test); stored preview contains nothing past 180s; locked text stays absent from payloads/exports (keep the existing redactor strengths).

### 1C. Entitlement = spend authorization (one source of truth)
- Job creation/export must authorize through the fail-closed entitlement resolver, not quota-account tier/balance alone.
- Paid tier must expire; chargeback/revocation/expiry must remove caps, retention, balance spend, and preview unlock.
- Acceptance tests: expired/revoked entitlement cannot create a paid job or export unlocked preview, even with leftover balance; active entitlement still works.

Phase 1 done when: the three test sets above pass, typecheck is clean, and Antigravity reports file-by-file changes + test output. Idris re-reviews before Phase 2.

## Phase 2 — provider models + reliability
- Scribe: `scribe_v1` → `scribe_v2` behind config (`worker/transcription/elevenlabs-scribe-adapter.ts:235`); request-shape tests.
- AssemblyAI: legacy `speech_model: 'universal'` → `speech_models: ['universal-2']`; capture actual model used; fix the test that enshrines the legacy field.
- Honest settle/refund: DB errors are not idempotent success. Move long transcripts out of the job row (D1 string limits). Reservation lease + sweeper cron; delete-active-job guard; analytics best-effort, never blocking settlement.
- Fallback only on provably-unprocessed errors (no double-spend after timeout/malformed response); honor `retryable`. Dedup unique index + replay mapping for hash races.
- Provider jobs async/resumable — 120s timeouts cannot serve 2–4h jobs.

## Phase 3 — deletion, retention, abuse, uploads
- Deletion-surviving tombstones (e.g. HMAC(email) preview claims + suspension) so delete-and-re-register cannot reset preview/suspension locks.
- Explicit account-deletion job: provider artifacts → R2 → workspace → D1 → analytics → auth rows; provider-deletion retry outbox.
- Retention cron actually scheduled + read-time expiry; one consistent retention sentence across pricing/landing/deletion copy.
- Turnstile fail-closed with client token + signup CAPTCHA; IP/device locks fail closed; refund policy must not reset preview eligibility/budget/abuse counters after likely provider billing; paid concurrency + daily spend caps wired (not dead code).
- Uploads: Content-Length/size prechecks before buffering, streaming or direct-to-R2 multipart — or lower advertised caps (currently up to 2 GiB) to tested Worker-safe limits. Copy must match what the path can actually carry.

## Phase 4 — honesty pass + test hardening
- Privacy copy names the processors (ElevenLabs, AssemblyAI) where the brief requires disclosure; scope "never read/sold/train" claims to Catetin's own conduct and verified controls; invert tests that assert processor names must not appear. Note: repo docs attribute vendor-neutral marketing copy to a Rizki decision on 2026-12-28 — flag the conflict for Rizki instead of silently overriding either way; legal/privacy disclosure and marketing copy may legitimately differ.
- Preview availability honesty while cloud is closed; local-Whisper entry point restored or explicitly retired in docs/copy; remove Virtual Account copy (QRIS/e-wallet direction); fix feature-catalog tiering; 32 missing translation keys + hardcoded strings; translation-completeness test.
- Update stale handoff docs (Deepgram/old status) so a future agent does not resurrect them.
- Concurrency/race/IDOR/deletion/duration-spoofing tests against Miniflare D1, not only the shared-connection adapter.

## Paste-ready prompt for Antigravity (Phase 1 only)
> Read `docs/handoff/ANTIGRAVITY_FIX_BRIEF_2026-12-29.md`. Execute Phase 1 only (1A duration probing + verified settlement, 1B trim preview to 180s before provider upload + truncate stored preview, 1C entitlement as the single fail-closed source for spend authorization). Respect the hard gates: no deploy, no production migration, no R2/payment activation, no secrets, cloud stays gated off. Add the acceptance tests named in the brief, run them plus typecheck, and report file-by-file changes with test output. Stop after Phase 1 and wait for review.
