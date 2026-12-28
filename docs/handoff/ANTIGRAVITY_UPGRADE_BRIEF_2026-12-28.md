# Catetin Upgrade Brief for Antigravity

Date: 2026-12-28
Owner: Rizki
Status: Approved product direction, implementation not yet built
Repository: `heyitzrizki/catetin-project`

## Read this first

Before changing code, read in this order:

1. `AGENTS.md`
2. `docs/handoff/README.md` and its reading order
3. `docs/product/cloud-transcription-provider-decision.md`
4. `docs/handoff/DECISIONS_AND_CONSTRAINTS.md`
5. `docs/handoff/CURRENT_STATUS.md`
6. `docs/product/r3-cloud-audio-upload-design.md`

This brief summarizes the product and business decisions made on 2026-12-26 and 2026-12-27 so implementation does not drift back to the older local-GPU, Deepgram, free-trial, or Rp39.000 pricing assumptions.

If this brief conflicts with `docs/product/cloud-transcription-provider-decision.md`, stop and ask Rizki instead of guessing.

## Product goal

Catetin is an Indonesian transcription product for interviews, thesis research, focus group discussions, lectures, journalism, and meetings. Speaker diarization is a required feature, not an optional add-on.

The commercial workflow is cloud-first. Do not rely on the user's GPU for the paid product because quality and speed will be inconsistent on ordinary laptops. Local-first mode may remain available, but it is not the main commercial path.

Positioning:

- Indonesian and Indonesian/English code-switching quality
- Speaker labels that are visible immediately in the preview
- Transcript editor synchronized with audio
- Projects, folders, tags, speaker renaming, and research-friendly export
- Rupiah pricing and QRIS-friendly checkout
- No credit-card requirement for the first purchase

Do not position Catetin as the cheapest transcription tool. Indonesian competitors already anchor prices as low as about Rp50/minute, and global tools offer generous free tiers. Catetin must win on Indonesian accuracy, diarization, editing workflow, and trust.

## Locked commercial model

### Free preview

- No permanent free cloud tier.
- No full free trial.
- One free preview per account.
- Preview uses the first 3 minutes of one uploaded file.
- Preview provider: AssemblyAI Universal-2.
- Speaker diarization is visible.
- Export is locked.
- Only the first minute of transcript text may be sent to the browser in readable form.
- Minutes 2 and 3 may show speaker labels, timestamps, and blurred or placeholder text.
- Unlocking requires the paid Coba top-up.

Critical security requirement: preview locking must be enforced server-side. The Worker must not send the full readable transcript to the browser and rely on CSS blur. If the full text is in the network response, DOM, local storage, or client state, the preview is broken.

### Paid unlock and pricing direction

- Coba top-up: Rp10.000.
- Pay-as-you-go direction: Rp99/minute, so Rp10.000 buys about 100 minutes.
- Plus direction (Updated 2026-12-28 per Rizki decision: Plus below Pro): Rp59.000/month for 10 hours.
- Pro direction (Updated 2026-12-28 per Rizki decision: Plus below Pro): Rp119.000/month for 25 hours.
- Diarization is included in the headline minute price.
- Do not restore the old 1.5x diarization quota multiplier.
- The existing Rp39.000/month and Rp349.000/year pricing page predates cloud ASR costs and must be revised before Pro opens.
- Do not offer unlimited transcription.
- Prices and quotas must live in product configuration, not hard-coded schema constants.

Payment integration is not authorized by this brief alone. Midtrans was previously postponed until the product is operationally ready. Build payment interfaces and entitlement logic behind clear boundaries, but do not activate live payments, create production credentials, or spend money without Rizki's explicit approval.

## Provider decision

Use two providers behind one internal interface:

1. ElevenLabs Scribe: primary provider for paid transcription.
2. AssemblyAI Universal-2: free preview provider and automatic fallback.

Deepgram Nova-3 Multilingual is no longer the planned provider because Indonesian and code-switching accuracy were judged materially weaker for this use case.

Routing rules:

- Paid job: Scribe first.
- Free preview: AssemblyAI.
- If Scribe fails before producing a usable result, retry once on AssemblyAI under the same job and quota reservation.
- Do not run both providers on every file.
- Parallel runs are only for a short shadow evaluation on real beta recordings with consent.
- Provider API keys stay server-side in Worker secrets. The browser must never receive provider credentials.
- Do not commit API keys, `.env`, `.dev.vars`, OAuth secrets, R2 keys, or payment keys.

Validation gate:

- Before committing to Scribe as the paid default in production, test Scribe and AssemblyAI on 5 to 10 real Indonesian recordings.
- Required cases: quiet interview, noisy cafe, 4 to 5 speaker FGD, Indonesian/English code-switching, regional accent or fast speaker, Zoom audio, lecture, and names-heavy audio.
- Judge editing time, speaker errors, and meaning errors, not benchmark WER alone.
- Scribe keeps the paid slot only if editing time is at least 20% lower on hard recordings. Otherwise, reconsider using the cheaper provider for paid jobs too.
- Implementation of adapters, schema, quota, preview locking, and tests may proceed with mocks and feature flags before validation. Live provider spend and production routing require Rizki's approval and secure key setup.

## Normalized transcript contract

Both provider adapters must return one internal shape before data reaches the editor:

```ts
type CloudTranscript = {
  provider: 'elevenlabs-scribe' | 'assemblyai-universal-2';
  language: string;
  durationSeconds: number;
  segments: Array<{
    speaker: string;
    startSeconds: number;
    endSeconds: number;
    text: string;
    words?: Array<{
      text: string;
      startSeconds: number;
      endSeconds: number;
      confidence?: number;
    }>;
  }>;
};
```

The current editor segment schema is too thin. Extend it for end time, optional word timestamps, provider metadata, and confidence where available. Preserve backward compatibility for existing local projects and `.catetin` archives. Add migration and import tests before changing stored formats.

## Implementation sequence

Work in small, verifiable phases. Do not attempt the whole upgrade in one uncontrolled change.

### Phase 0: Audit and plan

- Inspect current transcription, editor segment schema, entitlement resolver, cloud workspace sync, Worker routes, D1 migrations, tests, and pricing page.
- Report exact files to change, risks, and non-goals.
- Preserve unrelated dirty worktree changes.
- Do not deploy, migrate production, activate R2, activate payments, or create secrets without explicit approval.

### Phase 1: Transcript schema and editor compatibility

- Extend segment types for `endSeconds`, optional words, provider, and confidence.
- Keep old local transcripts readable.
- Update editor rendering, speaker rename/filter, playback synchronization, TXT/SRT/Word export, archive export/import, and tests.
- Acceptance: existing projects still open; cloud-shaped segments render with correct speaker, start, end, and text; exports remain valid.

### Phase 2: Provider adapter boundary

- Add a provider interface and adapters for ElevenLabs Scribe and AssemblyAI Universal-2.
- Normalize provider responses into `CloudTranscript`.
- Add timeout, retry-once fallback, structured content-free errors, and provider latency/cost metadata without logging transcript text or audio content.
- Use mocked provider responses in tests. Do not require real API keys for the test suite.
- Acceptance: adapter tests cover diarized segments, word timestamps, missing confidence, provider errors, timeout fallback, and malformed responses.

### Phase 3: Quota ledger and job state

- Add D1-backed quota reservation and settlement.
- Reserve quota atomically before provider submission.
- Settle against probed or actual audio duration.
- Refund or release reservation on provider failure.
- Use idempotency keys so retries never double-charge quota or provider spend.
- Track job state transitions explicitly, for example queued, uploading, transcribing, ready, failed, expired, deleted.
- Fail closed on malformed entitlement or quota rows. A malformed row must resolve to no paid access, never accidental Pro.
- Acceptance: concurrent requests cannot overspend quota; duplicate requests return the same job or a safe conflict; failed jobs release reservations.

### Phase 4: Preview locking

- Implement one preview per account.
- Transcribe only the first 3 minutes for preview, or enforce an equivalent server-side limit before provider submission.
- Return readable text only for the first minute.
- Return speaker and timestamp metadata plus placeholders for minutes 2 and 3.
- Lock export until payment entitlement exists.
- Add tests proving locked text is absent from API responses and client state.
- Acceptance: a user cannot recover minutes 2 and 3 text from network payloads, DOM, local storage, or export endpoints before paying.

### Phase 5: Abuse and cost controls

Launch blockers:

- Authenticated cloud jobs only. No public unauthenticated transcription endpoint.
- Turnstile or CAPTCHA on signup and preview creation.
- Disposable-email blocking.
- Per-user, per-IP, and per-device velocity limits, with shared-NAT caution.
- One concurrent job for preview users; paid queue priority.
- Server-side file format and duration probing.
- File-size and duration caps by plan.
- Duplicate-file hashing.
- Global daily preview budget kill switch.
- Provider spend alerts and caps, separate for preview and paid capacity.
- No free URL import.
- Terms must prohibit reselling transcription capacity.
- Anomalous accounts must be suspendable.

Acceptance: abuse controls have tests or explicit manual verification steps, and the preview kill switch can stop new preview spend without breaking paid jobs.

### Phase 6: Pricing and landing copy

- Replace Rp39.000/month pricing assumptions.
- Show Coba Rp10.000, pay-as-you-go Rp99/minute, Pro Rp59.000/month for 10 hours, and Plus Rp119.000/month for 25 hours as the current direction, clearly marked if not yet open.
- Explain the 3-minute preview honestly: speaker labels visible, first minute readable, full transcript and export unlocked after Coba.
- Do not invent users, testimonials, accuracy percentages, uptime, or certifications.
- Follow `AGENTS.md` anti-slop, accessibility, responsive, and honest-copy rules.
- Acceptance: no dummy buttons, no ghost links, mobile layout works, keyboard access works, and every CTA leads to a real flow or an honest not-yet-open state.

### Phase 7: Analytics without private content

Track funnel events needed to judge the business:

- preview_started
- preview_completed
- preview_failed
- unlock_clicked
- checkout_started
- payment_completed
- transcript_exported
- repeat_purchase
- subscription_started
- subscription_cancelled

Never store audio, transcript text, filenames, project titles, speaker names, tags, or search queries in analytics or server logs.

Business kill criterion already agreed: after 300 previews, if preview-to-paid conversion is still under 1%, pause and interview users before spending another month building. If conversion is 3% or higher but preview volume is low, distribution is the problem, not the product.

### Phase 8: Privacy, retention, and deletion

- Privacy copy must disclose processing by ElevenLabs and/or AssemblyAI.
- State what audio and transcripts are retained, where, and for how long.
- Default cloud audio retention direction: 30 days, with user deletion.
- Longer retention depends on paid entitlement and includes a 30-day grace period after entitlement loss.
- Cloud audio must be private, access-controlled, and deletable.
- Local-first mode must keep working without an account.
- Acceptance: deletion removes or schedules removal of audio, transcript, derived metadata, and provider-side copies where the provider API supports deletion. Document any provider deletion limitation honestly.

## R2 and upload constraints

Follow `docs/product/r3-cloud-audio-upload-design.md` unless Rizki approves a change.

Known direction:

- Private Cloudflare R2 bucket.
- Browser uploads directly to presigned multipart URLs.
- Worker is the control plane.
- 8 MiB chunks, maximum 3 concurrent uploads.
- Planned ceiling: 2 GiB or 4 hours, subject to verified metadata and product policy.
- Accepted formats direction: WAV, MP3, M4A, WebM.
- Upload session lifetime: 24 hours.
- Incomplete multipart cleanup: 7 days.
- D1 is canonical for completion; client acknowledgements are untrusted hints.
- R2 has not been proven in production yet. Do not claim remote interoperability from local unit tests.
- Do not create production buckets, tokens, or secrets without explicit approval.

## Brand and distribution constraints

These affect copy and product surfaces, even if marketing is handled outside the repo:

- Catetin promotion uses separate brand accounts on Threads, X, and LinkedIn.
- Do not use Rizki's personal account to promote Catetin.
- Rizki will reveal himself as founder only if Catetin succeeds.
- The name may change later. An unrelated Indonesian finance app already exists at `catetin.ai`, so avoid hard-coding brand assumptions deeper than necessary and keep rename paths clean.
- Do not publish or schedule social posts from implementation work.
- Marketing proof should come from real demos, real accuracy comparisons, and real user permission. No fake testimonials or fabricated metrics.

## Definition of done for the first upgrade slice

The first useful slice is done when:

1. Cloud-shaped diarized transcripts can be stored, edited, played back, renamed by speaker, and exported.
2. Provider adapters are isolated behind one interface and covered by mocked tests.
3. Quota reservation, settlement, refund, and idempotency are tested under concurrency and duplicate requests.
4. Preview locking is enforced server-side and locked text is absent from client payloads.
5. Pricing copy no longer promises the old Rp39.000 cloud plan.
6. Abuse controls and preview budget kill switch are implemented or explicitly gated before public preview launch.
7. Privacy and retention copy names the actual processors and deletion behavior.
8. Full test, lint, build, and diff checks pass.
9. The report clearly separates designed, locally tested, committed, pushed, deployed, and manually verified.
10. No production deploy, migration, payment activation, R2 provisioning, or secret creation happened without Rizki's explicit approval.

## Suggested first prompt for Antigravity

```text
Read AGENTS.md, docs/handoff/README.md, docs/handoff/ANTIGRAVITY_UPGRADE_BRIEF_2026-12-28.md, docs/product/cloud-transcription-provider-decision.md, docs/handoff/DECISIONS_AND_CONSTRAINTS.md, docs/handoff/CURRENT_STATUS.md, and docs/product/r3-cloud-audio-upload-design.md.

Do not change code yet. Audit the current repo against the upgrade brief. Report: current state, exact files involved, risks, proposed phase order, and the smallest first implementation slice with tests and acceptance criteria. Do not deploy, migrate production, activate R2 or payments, create secrets, or read secret values.
```
