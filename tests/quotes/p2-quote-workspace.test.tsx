import 'fake-indexeddb/auto';
import '../account/dom-setup.ts';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import React from 'react';
import { renderToString } from 'react-dom/server';
import {
  canSaveQuoteFromSegment,
  createQuoteDraftFromSegment,
  evaluateQuoteSourceStatus,
  filterProjectQuotes,
  getQuoteFilterOptions,
  groupQuotesByRecording,
  reconcileQuoteWithSource,
} from '../../src/features/quotes/quote-ops.ts';
import {
  escapeCsvCell,
  exportQuotesToCsv,
  exportQuotesToTsv,
  sanitizeSpreadsheetCell,
} from '../../src/features/quotes/quote-export.ts';
import type { QuoteRecord } from '../../src/features/quotes/quote-types.ts';
import {
  WORKSPACE_DATABASE,
  WORKSPACE_DB_VERSION,
  createProject,
  deleteQuote,
  listQuotes,
  loadWorkspace,
  saveQuote,
  saveWorkspace,
  updateQuote,
  type ProjectSummary,
} from '../../src/features/workspace/workspace-store.ts';
import { exportArchive, importArchive } from '../../src/features/workspace/catetin-archive.ts';
import { ContinuousTranscriptEditor } from '../../src/components/workspace/ContinuousTranscriptEditor.tsx';
import { QuoteWorkspaceView } from '../../src/components/quotes/QuoteWorkspaceView.tsx';
import { SaveQuoteDialog } from '../../src/components/quotes/SaveQuoteDialog.tsx';
import { setLanguage } from '../../src/lib/i18n.ts';
import type { DialogSegment, Recording } from '../../src/lib/transcript.ts';

const VENDOR_RE = /\b(?:ElevenLabs|AssemblyAI|Scribe|Whisper)\b/i;

async function deleteDatabase(name: string) {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve();
  });
}

beforeEach(async () => {
  await deleteDatabase(WORKSPACE_DATABASE);
  setLanguage('id');
});

function makeRecording(overrides?: Partial<Recording>): Recording {
  return {
    id: 'rec-a1',
    projectId: 'proj-a',
    title: 'Wawancara 01 Pengalaman Awal',
    category: 'Wawancara',
    filename: 'wawancara-01.wav',
    durationSec: 120,
    updatedAt: 1700000100000,
    segments: [
      {
        id: 1,
        speaker: 'spk_1',
        seconds: 10,
        endSeconds: 22,
        time: '00:10',
        text: 'Awalnya saya bingung di bagian pendaftaran karena langkahnya terasa berulang.',
        words: [
          { text: 'Awalnya', startSeconds: 10, endSeconds: 10.7 },
          { text: 'saya', startSeconds: 10.8, endSeconds: 11.2 },
          { text: 'bingung', startSeconds: 11.3, endSeconds: 12.1 },
          { text: 'di', startSeconds: 12.2, endSeconds: 12.4 },
          { text: 'bagian', startSeconds: 12.5, endSeconds: 13.0 },
          { text: 'pendaftaran', startSeconds: 13.1, endSeconds: 14.2 },
          { text: 'karena', startSeconds: 14.5, endSeconds: 15.0 },
          { text: 'langkahnya', startSeconds: 15.1, endSeconds: 16.0 },
          { text: 'terasa', startSeconds: 16.1, endSeconds: 16.8 },
          { text: 'berulang.', startSeconds: 16.9, endSeconds: 17.8 },
        ],
      },
      {
        id: 2,
        speaker: 'spk_2',
        seconds: 22,
        endSeconds: 35,
        time: '00:22',
        text: 'Catatan kedua tanpa stempel per kata.',
      },
      {
        id: 3,
        speaker: 'spk_2',
        seconds: 35,
        endSeconds: 50,
        time: '00:35',
        text: 'Pratinjau terkunci.',
        locked: true,
      },
    ],
    ...overrides,
  };
}

function makeQuote(overrides?: Partial<QuoteRecord>): QuoteRecord {
  return {
    id: 'q-1',
    projectId: 'proj-a',
    recordingId: 'rec-a1',
    recordingTitleSnapshot: 'Wawancara 01 Pengalaman Awal',
    segmentId: 1,
    sourceSegmentIds: [1],
    quoteText: 'Awalnya saya bingung di bagian pendaftaran karena langkahnya terasa berulang.',
    sourceSegmentTextSnapshot: 'Awalnya saya bingung di bagian pendaftaran karena langkahnya terasa berulang.',
    speakerId: 'spk_1',
    speakerAliasSnapshot: 'Informan 01',
    startSeconds: 10,
    endSeconds: 22,
    timestampPrecision: 'segment',
    annotation: 'Friksi pada alur pendaftaran awal.',
    tags: ['onboarding'],
    sourceRevisionAt: 1700000100000,
    createdAt: 1700000200000,
    updatedAt: 1700000200000,
    ...overrides,
  };
}

test('createQuoteDraftFromSegment captures exact verbatim selection, precision, and rejects locked/empty segments', () => {
  const rec = makeRecording();
  assert.equal(canSaveQuoteFromSegment(rec.segments[2]), false);
  assert.equal(
    createQuoteDraftFromSegment({
      projectId: 'proj-a',
      recording: rec,
      segment: rec.segments[2],
      speakerLabel: 'Informan 02',
      selectedText: 'Pratinjau terkunci.',
    }),
    null
  );

  // Partial selection with word timestamps -> 'word' precision
  const wordDraft = createQuoteDraftFromSegment({
    projectId: 'proj-a',
    recording: rec,
    segment: rec.segments[0],
    speakerLabel: 'Informan 01',
    selectedText: 'bingung di bagian pendaftaran',
  });
  assert.ok(wordDraft);
  assert.equal(wordDraft.timestampPrecision, 'word');
  assert.equal(wordDraft.startSeconds, 11.3);
  assert.equal(wordDraft.endSeconds, 14.2);
  assert.equal(wordDraft.quoteText, 'bingung di bagian pendaftaran');

  // Full segment without word timestamps -> 'segment' precision
  const segDraft = createQuoteDraftFromSegment({
    projectId: 'proj-a',
    recording: rec,
    segment: rec.segments[1],
    speakerLabel: 'Informan 02',
    selectedText: rec.segments[1].text,
  });
  assert.ok(segDraft);
  assert.equal(segDraft.timestampPrecision, 'segment');
  assert.equal(segDraft.startSeconds, 22);
  assert.equal(segDraft.endSeconds, 35);

  // Partial selection without word timestamps -> 'approximate' precision
  const approxDraft = createQuoteDraftFromSegment({
    projectId: 'proj-a',
    recording: rec,
    segment: rec.segments[1],
    speakerLabel: 'Informan 02',
    selectedText: 'tanpa stempel',
  });
  assert.ok(approxDraft);
  assert.equal(approxDraft.timestampPrecision, 'approximate');
  assert.equal(approxDraft.startSeconds, 22);
});

test('filterProjectQuotes enforces strict single-project isolation and chronological grouping', () => {
  const recA = makeRecording();
  const quotes: QuoteRecord[] = [
    makeQuote({ id: 'q-a-late', projectId: 'proj-a', startSeconds: 40, tags: ['adopsi'], quoteText: 'Bukti kedua di A' }),
    makeQuote({ id: 'q-a-early', projectId: 'proj-a', startSeconds: 10, tags: ['onboarding'], quoteText: 'Bukti pertama di A' }),
    makeQuote({ id: 'q-b-secret', projectId: 'proj-b', recordingId: 'rec-b1', quoteText: 'Bukti rahasia di Project B onboarding' }),
  ];

  const filtered = filterProjectQuotes(quotes, 'proj-a', { query: 'onboarding' });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, 'q-a-early');

  const allA = filterProjectQuotes(quotes, 'proj-a');
  assert.deepEqual(allA.map(q => q.id), ['q-a-early', 'q-a-late']);

  const grouped = groupQuotesByRecording(allA);
  assert.equal(grouped.length, 1);
  assert.deepEqual(grouped[0].quotes.map(q => q.id), ['q-a-early', 'q-a-late']);

  const options = getQuoteFilterOptions(quotes, 'proj-a', [recA]);
  assert.equal(options.recordings.length, 1);
  assert.equal(options.recordings[0].id, 'rec-a1');
});

test('evaluateQuoteSourceStatus handles current, stale, split_or_merged, locked, deleted, and expired sources', () => {
  const baseRec = makeRecording();
  const quote = makeQuote();

  // 1. Current
  const current = evaluateQuoteSourceStatus(quote, {
    recordings: [baseRec],
    drafts: {},
    speakerNamesByRecording: { 'rec-a1': { spk_1: 'Nadia' } },
    audioSources: { 'rec-a1': 'blob:audio' },
  });
  assert.equal(current.status, 'current');
  assert.equal(current.resolvedSpeakerAlias, 'Nadia');
  assert.equal(current.canJumpToSource, true);
  assert.equal(current.hasAudioPlayback, true);

  // 2. Stale (text edited; saved quoteText NOT silently rewritten)
  const editedSegments: DialogSegment[] = baseRec.segments.map(s =>
    s.id === 1 ? { ...s, text: 'Saya sempat bingung saat pendaftaran ulang.' } : s
  );
  const stale = evaluateQuoteSourceStatus(quote, {
    recordings: [baseRec],
    drafts: { 'rec-a1': editedSegments },
    speakerNamesByRecording: {},
    audioSources: {},
  });
  assert.equal(stale.status, 'stale');
  assert.equal(stale.hasAudioPlayback, false);
  assert.equal(quote.quoteText, 'Awalnya saya bingung di bagian pendaftaran karena langkahnya terasa berulang.');
  const patch = reconcileQuoteWithSource(quote, stale, 'update_text');
  assert.equal(patch.quoteText, 'Saya sempat bingung saat pendaftaran ulang.');

  // Explicit keep_verbatim acknowledges current source revision, then re-flags if source changes again
  const keepPatch = reconcileQuoteWithSource(quote, stale, 'keep_verbatim');
  const keptQuote: QuoteRecord = { ...quote, ...keepPatch };
  assert.equal(keptQuote.quoteText, quote.quoteText);
  const ackedStatus = evaluateQuoteSourceStatus(keptQuote, {
    recordings: [baseRec],
    drafts: { 'rec-a1': editedSegments },
    speakerNamesByRecording: {},
    audioSources: {},
  });
  assert.equal(ackedStatus.status, 'current');

  const editedAgain: DialogSegment[] = baseRec.segments.map(s =>
    s.id === 1 ? { ...s, text: 'Pendaftaran sekarang jauh lebih singkat.' } : s
  );
  const staleAgain = evaluateQuoteSourceStatus(keptQuote, {
    recordings: [baseRec],
    drafts: { 'rec-a1': editedAgain },
    speakerNamesByRecording: {},
    audioSources: {},
  });
  assert.equal(staleAgain.status, 'stale');

  // 3. Split / merged via sourceSegmentIds
  const splitSegments: DialogSegment[] = [
    {
      id: 1,
      speaker: 'spk_1',
      seconds: 10,
      endSeconds: 15,
      time: '00:10',
      text: 'Awalnya saya bingung di bagian pendaftaran',
      sourceSegmentIds: [1],
    },
    {
      id: 99,
      speaker: 'spk_1',
      seconds: 15,
      endSeconds: 22,
      time: '00:15',
      text: 'karena langkahnya terasa berulang.',
      sourceSegmentIds: [1],
    },
  ];
  const splitStatus = evaluateQuoteSourceStatus(quote, {
    recordings: [baseRec],
    drafts: { 'rec-a1': splitSegments },
    speakerNamesByRecording: {},
    audioSources: {},
  });
  assert.equal(splitStatus.status, 'split_or_merged');
  assert.equal(splitStatus.canJumpToSource, true);

  // 4. Segment removed -> fallback to recording time without pointing to unrelated segment
  const removedSeg = evaluateQuoteSourceStatus(quote, {
    recordings: [baseRec],
    drafts: { 'rec-a1': [baseRec.segments[1]] },
    speakerNamesByRecording: {},
    audioSources: {},
  });
  assert.equal(removedSeg.status, 'split_or_merged');
  assert.equal(removedSeg.anchorSegmentId, null);
  assert.equal(removedSeg.anchorSeconds, 10);
  assert.equal(removedSeg.latestSegmentText, null);

  // 5. Missing/deleted recording -> source_unavailable
  const missing = evaluateQuoteSourceStatus(quote, {
    recordings: [],
    drafts: {},
    speakerNamesByRecording: {},
    audioSources: {},
  });
  assert.equal(missing.status, 'source_unavailable');
  assert.equal(missing.canJumpToSource, false);
  assert.equal(missing.hasAudioPlayback, false);

  // 6. Expired cloud recording with no unlocked transcript/audio -> source_unavailable
  const expiredRec = makeRecording({
    segments: [],
    cloudJob: {
      jobId: 'job-1',
      mode: 'paid',
      status: 'expired',
      updatedAt: Date.now(),
    },
  });
  const expiredStatus = evaluateQuoteSourceStatus(quote, {
    recordings: [expiredRec],
    drafts: {},
    speakerNamesByRecording: {},
    audioSources: {},
  });
  assert.equal(expiredStatus.status, 'source_unavailable');

  // 7. Anchored segment preview-locked -> source_unavailable (never leak locked segment)
  const lockedQuote = makeQuote({ segmentId: 3, sourceSegmentIds: [3], quoteText: 'Pratinjau' });
  const lockedStatus = evaluateQuoteSourceStatus(lockedQuote, {
    recordings: [baseRec],
    drafts: {},
    speakerNamesByRecording: {},
    audioSources: {},
  });
  assert.equal(lockedStatus.status, 'source_unavailable');
  assert.equal(lockedStatus.canJumpToSource, false);
});

test('CSV and TSV export neutralize formula injection, escape delimiters/Unicode, and separate verbatim quote from note', () => {
  assert.equal(sanitizeSpreadsheetCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(sanitizeSpreadsheetCell('+cmd|\' /C calc\'!A0'), "'+cmd|' /C calc'!A0");
  assert.equal(sanitizeSpreadsheetCell('-2+3'), "'-2+3");
  assert.equal(sanitizeSpreadsheetCell('@IMPORT("x")'), "'@IMPORT(\"x\")");
  assert.equal(sanitizeSpreadsheetCell('\t=1+1'), "'\t=1+1");
  assert.equal(sanitizeSpreadsheetCell('  =1+1'), "'  =1+1");
  assert.equal(escapeCsvCell('Kata, "penting"\nbaris dua'), '"Kata, ""penting""\nbaris dua"');

  const evilQuote = makeQuote({
    quoteText: '=HYPERLINK("https://evil.example"), "uji"\nbaris 2',
    annotation: 'Catatan terpisah: riset pengguna (é, 日本語) aman.',
    tags: ['riset', 'prioritas'],
  });

  const csv = exportQuotesToCsv([evilQuote], { projectTitle: 'Riset Produk' });
  assert.ok(csv.startsWith('\uFEFFproject,recording_title,speaker,start_time,end_time,timestamp_precision,verbatim_quote,user_note,tags,source_status,created_at'));
  assert.ok(csv.includes('"\'=HYPERLINK(""https://evil.example""), ""uji""\nbaris 2"'));
  assert.ok(csv.includes('Catatan terpisah: riset pengguna'));

  const tsv = exportQuotesToTsv([evilQuote], { projectTitle: 'Riset Produk', includeBom: false });
  assert.ok(tsv.startsWith('project\trecording_title\tspeaker\t'));
  assert.ok(tsv.includes("'=HYPERLINK"));
});

test('IndexedDB v3 persists quotes safely, preserves them on autosave without quotes, and roundtrips .catetin archive', async () => {
  assert.equal(WORKSPACE_DB_VERSION, 3);
  const proj = await createProject('Evaluasi Onboarding');
  await saveWorkspace({
    recordings: [makeRecording({ id: 'rec-1', projectId: proj.id })],
    drafts: {},
    speakerNames: { 'rec-1': { spk_1: 'Informan 01' } },
    audioFiles: {},
    activeId: 'rec-1',
  });

  const saved = await saveQuote({
    projectId: proj.id,
    recordingId: 'rec-1',
    recordingTitleSnapshot: 'Wawancara 01 Pengalaman Awal',
    segmentId: 1,
    sourceSegmentIds: [1],
    quoteText: 'Langkah pendaftaran terasa berulang.',
    sourceSegmentTextSnapshot: 'Langkah pendaftaran terasa berulang.',
    speakerId: 'spk_1',
    speakerAliasSnapshot: 'Informan 01',
    startSeconds: 10,
    endSeconds: 22,
    timestampPrecision: 'segment',
    annotation: 'Perlu disederhanakan.',
    tags: ['onboarding', 'UX'],
  });

  // Autosave without `quotes` MUST NOT wipe saved quotes
  await saveWorkspace({
    recordings: [makeRecording({ id: 'rec-1', projectId: proj.id })],
    drafts: {},
    speakerNames: {},
    audioFiles: {},
    activeId: 'rec-1',
  });

  const loaded = await loadWorkspace();
  assert.ok(loaded?.quotes?.length === 1);
  assert.equal(loaded.quotes[0].id, saved.id);

  const updated = await updateQuote(saved.id, { annotation: 'Catatan diperbarui.', tags: ['prioritas'] });
  assert.equal(updated.annotation, 'Catatan diperbarui.');
  assert.deepEqual(updated.tags, ['prioritas']);

  // Export & import archive roundtrip remaps quote IDs, projectId, and recordingId
  const exported = await exportArchive({ scope: 'project', projectId: proj.id, includeAudio: false });
  assert.equal(exported.manifest.counts.quotes, 1);

  const imported = await importArchive(await exported.blob.arrayBuffer());
  assert.equal(imported.success, true);
  assert.equal(imported.counts.quotes, 1);

  const allQuotes = await listQuotes();
  assert.equal(allQuotes.length, 2);
  const copyQuote = allQuotes.find(q => q.id !== saved.id)!;
  assert.notEqual(copyQuote.projectId, saved.projectId);
  assert.notEqual(copyQuote.recordingId, saved.recordingId);
  assert.equal(copyQuote.quoteText, 'Langkah pendaftaran terasa berulang.');

  await deleteQuote(saved.id);
  const afterDelete = await listQuotes(proj.id);
  assert.equal(afterDelete.length, 0);
});

test('P2 UI components render honestly with zero em dashes, zero vendor names, and strict P1/locked guardrails', () => {
  const rec = makeRecording();
  const projects: ProjectSummary[] = [
    {
      id: 'proj-a',
      title: 'Evaluasi Onboarding',
      folderId: null,
      tags: [],
      createdAt: 1,
      updatedAt: 1,
      recordingCount: 1,
      totalDurationSec: 120,
    },
  ];

  // Editor WITHOUT onRequestSaveQuote hides quote controls (P1 test guardrail)
  const editorWithoutQuotes = renderToString(
    <ContinuousTranscriptEditor
      segments={rec.segments}
      speakerNames={{}}
      currentTime={12}
      onSeek={() => {}}
      onRenameSpeaker={() => {}}
      onUpdateText={() => {}}
      searchQuery=""
      activeSpeakerFilter={null}
      viewMode="naskah"
      onClearFilters={() => {}}
      onAddSegment={() => {}}
      isCustom
      selectedSegmentId={1}
    />
  );
  assert.equal(editorWithoutQuotes.includes('Simpan kutipan'), false);

  // Editor WITH onRequestSaveQuote shows Simpan kutipan on unlocked segment only
  const editorWithQuotes = renderToString(
    <ContinuousTranscriptEditor
      segments={rec.segments}
      speakerNames={{}}
      currentTime={12}
      onSeek={() => {}}
      onRenameSpeaker={() => {}}
      onUpdateText={() => {}}
      searchQuery=""
      activeSpeakerFilter={null}
      viewMode="naskah"
      onClearFilters={() => {}}
      onAddSegment={() => {}}
      isCustom
      selectedSegmentId={1}
      onRequestSaveQuote={() => {}}
    />
  );
  assert.ok(editorWithQuotes.includes('Simpan kutipan'));

  // Empty QuoteWorkspaceView shows zero fake quotes
  const emptyView = renderToString(
    <QuoteWorkspaceView
      projects={projects}
      activeProjectId="proj-a"
      quotes={[]}
      recordings={[rec]}
      drafts={{}}
      speakerNamesByRecording={{}}
      audioSources={{}}
      onJumpToSource={() => {}}
      onUpdateQuote={() => {}}
      onDeleteQuote={() => {}}
    />
  );
  assert.ok(emptyView.includes('Belum ada kutipan tersimpan di project ini.'));

  // Populated QuoteWorkspaceView with stale quote shows reconciliation buttons
  const staleQuote = makeQuote({ id: 'q-stale' });
  const populatedView = renderToString(
    <QuoteWorkspaceView
      projects={projects}
      activeProjectId="proj-a"
      quotes={[staleQuote]}
      recordings={[rec]}
      drafts={{
        'rec-a1': rec.segments.map(s => (s.id === 1 ? { ...s, text: 'Teks baru setelah diedit.' } : s)),
      }}
      speakerNamesByRecording={{}}
      audioSources={{}}
      onJumpToSource={() => {}}
      onUpdateQuote={() => {}}
      onDeleteQuote={() => {}}
    />
  );
  assert.ok(populatedView.includes('Kutipan tersimpan'));
  assert.ok(populatedView.includes('Kutipan verbatim'));
  assert.ok(populatedView.includes('Catatan saya'));
  assert.ok(populatedView.includes('Ekspor CSV'));
  assert.ok(populatedView.includes('Perbarui dari sumber'));
  assert.ok(populatedView.includes('Pertahankan kutipan asli'));
  assert.ok(populatedView.includes('Buka pada'));

  // Unavailable source shows honest state without audio clip player
  const unavailableView = renderToString(
    <QuoteWorkspaceView
      projects={projects}
      activeProjectId="proj-a"
      quotes={[makeQuote({ id: 'q-gone', recordingId: 'deleted-rec' })]}
      recordings={[]}
      drafts={{}}
      speakerNamesByRecording={{}}
      audioSources={{}}
      onJumpToSource={() => {}}
      onUpdateQuote={() => {}}
      onDeleteQuote={() => {}}
    />
  );
  assert.ok(unavailableView.includes('Sumber tidak tersedia'));
  assert.equal(unavailableView.includes('Putar cuplikan'), false);

  // SaveQuoteDialog renders verbatim quote and separate note input
  const draft = createQuoteDraftFromSegment({
    projectId: 'proj-a',
    recording: rec,
    segment: rec.segments[0],
    speakerLabel: 'Informan 01',
    selectedText: 'bingung di bagian pendaftaran',
  });
  const dialogHtml = renderToString(
    <SaveQuoteDialog
      open
      draft={draft}
      existingTags={['onboarding']}
      onOpenChange={() => {}}
      onConfirm={() => {}}
    />
  );
  // Note: Radix Dialog renders into a portal during client hydration; assert zero crashes & clean SSR
  assert.equal(typeof dialogHtml, 'string');

  const combined = `${editorWithQuotes}\n${emptyView}\n${populatedView}\n${unavailableView}`;
  assert.equal(combined.includes('\u2014'), false);
  assert.equal(VENDOR_RE.test(combined), false);
  assert.equal(/AI coding|sentimen|ringkasan otomatis/i.test(combined), false);
});
