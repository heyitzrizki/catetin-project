# Salinin Plan Amendment: Cloud Transcription Providers

Date: 2026-12-26 (Originally authored under historical working brand Catetin; renamed to Salinin on 2027-01-02.)
Status: Approved by Rizki
Supersedes: the earlier Deepgram provider decision in `docs/handoff/DECISIONS_AND_CONSTRAINTS.md`

## Decision

Salinin cloud transcription will use two providers behind one internal interface:

1. **ElevenLabs Scribe** as the primary provider for paid transcription.
2. **AssemblyAI Universal-2** for the free preview and as automatic fallback when Scribe errors, times out, or rate-limits.

Deepgram Nova-3 Multilingual is no longer the planned provider. The reason is Indonesian accuracy: available benchmarks and independent Indonesian meeting tests placed Deepgram materially behind Scribe for Indonesian and Indonesian/English code-switching, while Scribe and AssemblyAI both include usable speaker diarization at a small cost difference.

Providers are not run in parallel on every file. Parallel execution is limited to a short shadow evaluation on real beta recordings, with consent, to measure word error rate, diarization errors, punctuation, names and terms, latency, and editing time.

## Routing

- Paid jobs: Scribe first.
- Free 3-minute preview: AssemblyAI, diarization visible, export locked, text beyond the first minute blurred until payment.
- Scribe failure before a usable result: retry once on AssemblyAI under the same job and quota reservation.
- A future paid "re-transcribe with the other model" action may be offered for credits; it is not part of the first release.
- Provider keys stay server-side in Worker secrets. The browser never receives provider credentials.

## Normalized result

Both adapters return the same internal shape before anything reaches the editor:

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

The current editor segment schema (`seconds`, `speaker`, `text`) must be extended for end time and optional word timestamps before cloud results are stored.

## Quota and pricing direction

- No permanent free cloud tier and no full free trial.
- Free preview: first 3 minutes of one file on AssemblyAI, diarization visible, export locked, text beyond the first minute blurred. Preview cost is about Rp157 per user. One preview per account, one concurrent job, lower queue priority.
- Paid-first unlock: Rp10.000 "Coba" top-up (about 100 minutes at Rp99/minute) unlocks the full transcript and export. Payment is the qualification filter; every real user is a paying user.
- Diarization is included in the headline minute price; do not carry over the old 1.5x diarization quota multiplier, because both selected providers bundle diarization into the quoted per-hour cost used in the model.
- Competitive pricing scenario to validate (Updated 2026-12-28 per Rizki decision: Plus below Pro): pay-as-you-go Rp99/minute with Rp10.000 minimum top-up; Plus Rp59.000/month for 10 hours; Pro Rp119.000/month for 25 hours. The existing Rp39.000/month pricing page predates cloud ASR costs and must be revised before Pro opens.
- First-purchase direction remains low-friction (around Rp10.000), now as a top-up rather than a fixed 30-minute pack.

## Abuse and cost controls (launch blockers)

- Authenticated cloud jobs only; no public unauthenticated transcription endpoint.
- Atomic quota reservation in D1 before provider submission; settle against probed/actual duration; refund reservation on provider failure.
- Server-side duration and format probing; file-size and duration caps by plan.
- Turnstile/CAPTCHA on signup and trial; disposable-email blocking; IP/device velocity limits with shared-NAT caution.
- One concurrent job for trial users; paid queue priority.
- Duplicate-file hashing and idempotency keys so retries never double-charge quota or provider spend.
- Global daily preview budget kill switch and provider spend alerts/caps, separate from paid capacity.
- No free URL import.
- Terms prohibit reselling transcription capacity; anomalous accounts can be suspended.

## Privacy

- Privacy copy must disclose that cloud audio is processed by ElevenLabs and/or AssemblyAI, what is retained, and for how long.
- Default cloud audio retention remains 30 days with user deletion, per the existing locked decisions.
- Local-first mode remains available and must keep working without an account.

## Validation before launch

Test both providers on 5-10 real Indonesian recordings: formal interview, noisy cafe, code-switched meeting, regional-accented speaker, and phone recording. Commit to Scribe-primary only if it wins on editing time, not just benchmark WER.

## Repo changes

1. Done in the same commit: `docs/handoff/DECISIONS_AND_CONSTRAINTS.md` and `docs/handoff/CURRENT_STATUS.md` updated.
2. Still to do: revise pricing page copy/prices before opening Pro.
3. Still to do: add `worker/transcription/` provider adapters, job state, and quota ledger migration when implementation starts.
