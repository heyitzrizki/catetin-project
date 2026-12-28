import '../account/dom-setup.ts';
import { indexedDB as fakeIndexedDB, IDBKeyRange as fakeIDBKeyRange } from 'fake-indexeddb';
globalThis.indexedDB = fakeIndexedDB;
globalThis.IDBKeyRange = fakeIDBKeyRange;
import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { zipSync, strToU8 } from 'fflate';
import {
  cloudTranscriptToDialogSegments,
  downloadTranscript,
  formatSrtTranscript,
  formatWordHtmlTranscript,
  isTranscriptPreviewLocked,
  normalizeDialogSegment,
  transcriptText,
  type DialogSegment,
  type Recording,
} from '../../src/lib/transcript.ts';
import type { CloudTranscript } from '../../src/lib/cloud-transcript.ts';
import { ContinuousTranscriptEditor } from '../../src/components/workspace/ContinuousTranscriptEditor.tsx';
import { ContextualUtilityPanel } from '../../src/components/workspace/ContextualUtilityPanel.tsx';
import {
  computeSha256,
  exportArchive,
  importArchive,
  validateArchive,
  CATETIN_ARCHIVE_FORMAT,
  CURRENT_ARCHIVE_VERSION,
} from '../../src/features/workspace/catetin-archive.ts';
import {
  openWorkspaceDatabase,
  saveWorkspace,
  loadWorkspace,
} from '../../src/features/workspace/workspace-store.ts';
import { sanitizeDialogSegments, sanitizeTranscriptMetadata } from '../../worker/workspace/workspace-api.ts';
import { validateMutationTranscriptDocument } from '../../worker/workspace/workspace-mutation-schema.ts';
import { stripWordsIfOversized } from '../../worker/types/cloud-model.ts';

async function clearWorkspaceDb() {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('catetin-local');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

test('legacy DialogSegment remains readable, renders, and exports TXT/SRT/DOC cleanly', () => {
  const legacy: DialogSegment[] = [
    { id: 1, time: '00:05', seconds: 5, speaker: 'Nadia', text: 'Selamat pagi.' },
    { id: 2, time: '00:12', seconds: 12, speaker: 'Raka', text: 'Pagi juga.' },
  ];

  const normalized = legacy.map((s, i) => normalizeDialogSegment(s, i + 1));
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0]?.text, 'Selamat pagi.');
  assert.equal(normalized[0]?.endSeconds, undefined);

  const srt = formatSrtTranscript({ durationSec: 20 }, legacy, { Nadia: 'Host' });
  assert.ok(srt.includes('00:00:05,000 --> 00:00:12,000'));
  assert.ok(srt.includes('Host: Selamat pagi.'));
  assert.ok(srt.includes('00:00:12,000 --> 00:00:20,000'));

  const txt = transcriptText(legacy, { Nadia: 'Host' });
  assert.ok(txt.includes('[00:05] Host\nSelamat pagi.'));

  const doc = formatWordHtmlTranscript({ title: 'Rekaman Lama' }, legacy, { Nadia: 'Host' });
  assert.ok(doc.includes('Rekaman Lama'));
  assert.ok(doc.includes('Host'));
});

test('CloudTranscript converts to DialogSegment with speaker normalization, endSeconds, words, confidence, and provider', () => {
  const cloud: CloudTranscript = {
    provider: 'elevenlabs-scribe',
    language: 'id',
    durationSeconds: 18.4,
    segments: [
      {
        speaker: 'speaker_0',
        startSeconds: 1.25,
        endSeconds: 4.8,
        text: 'Kita mulai rapatnya.',
        words: [
          { text: 'Kita', startSeconds: 1.25, endSeconds: 1.9, confidence: 0.9 },
          { text: 'mulai', startSeconds: 1.9, endSeconds: 2.8, confidence: 0.95 },
          { text: 'rapatnya.', startSeconds: 2.8, endSeconds: 4.8, confidence: 0.85 },
        ],
      },
      {
        speaker: 'speaker_1',
        startSeconds: 6.0,
        endSeconds: 9.5,
        text: 'Setuju, langsung ke poin pertama.',
        confidence: 0.88,
      },
    ],
  };

  const segments = cloudTranscriptToDialogSegments(cloud);
  assert.equal(segments.length, 2);
  assert.equal(segments[0].speaker, 'Pembicara 1');
  assert.equal(segments[0].seconds, 1.25);
  assert.equal(segments[0].endSeconds, 4.8);
  assert.equal(segments[0].provider, 'elevenlabs-scribe');
  assert.equal(segments[0].words?.length, 3);
  assert.ok(Math.abs((segments[0].confidence ?? 0) - 0.9) < 0.001);
  assert.equal(segments[1].speaker, 'Pembicara 2');
  assert.equal(segments[1].confidence, 0.88);

  const srt = formatSrtTranscript({ durationSec: 18.4 }, segments, { 'Pembicara 1': 'Dina' });
  assert.ok(srt.includes('00:00:01,250 --> 00:00:04,800'));
  assert.ok(srt.includes('Dina: Kita mulai rapatnya.'));
  assert.ok(srt.includes('00:00:06,000 --> 00:00:09,500'));

  // Playback highlight follows endSeconds in waktu view
  const html = renderToString(
    React.createElement(ContinuousTranscriptEditor, {
      segments,
      speakerNames: { 'Pembicara 1': 'Dina' },
      currentTime: 5.2, // gap after endSeconds (4.8) before next start (6.0)
      onSeek: () => {},
      onRenameSpeaker: () => {},
      onUpdateText: () => {},
      searchQuery: '',
      activeSpeakerFilter: null,
      viewMode: 'waktu',
      onClearFilters: () => {},
      onAddSegment: () => {},
      isCustom: true,
    })
  );
  assert.equal(html.includes('segment-active'), false, 'Should not stay highlighted in silence gap after endSeconds');
  assert.ok(html.includes('00:01 - 00:04'));
  assert.ok(html.includes('Dina'));
});

test('locked preview segments render without contentEditable and disable exports', () => {
  const lockedSegments: DialogSegment[] = [
    { id: 1, time: '00:10', seconds: 10, endSeconds: 20, speaker: 'Pembicara 1', text: 'Menit pertama terbaca.', provider: 'assemblyai-universal-2' },
    { id: 2, time: '01:05', seconds: 65, endSeconds: 110, speaker: 'Pembicara 2', text: '', provider: 'assemblyai-universal-2', locked: true },
  ];

  const recording: Recording = {
    id: 'rec_preview',
    title: 'Pratinjau',
    category: 'Wawancara',
    filename: 'demo.mp3',
    durationSec: 180,
    segments: lockedSegments,
    transcriptMeta: { previewState: 'preview_locked', readableUntilSeconds: 60, previewDurationSeconds: 180, lockedSegmentCount: 1 },
  };

  assert.equal(isTranscriptPreviewLocked(lockedSegments, recording.transcriptMeta), true);
  assert.throws(() => downloadTranscript('txt', recording, lockedSegments, {}), /Ekspor terkunci/);

  const editorHtml = renderToString(
    React.createElement(ContinuousTranscriptEditor, {
      segments: lockedSegments,
      speakerNames: {},
      currentTime: 0,
      onSeek: () => {},
      onRenameSpeaker: () => {},
      onUpdateText: () => {},
      searchQuery: '',
      activeSpeakerFilter: null,
      viewMode: 'waktu',
      onClearFilters: () => {},
      onAddSegment: () => {},
      isCustom: true,
      isPreviewLocked: true,
      onUnlockPreview: () => {},
    })
  );
  assert.ok(editorHtml.includes('Bagian pratinjau terkunci'));
  assert.ok(editorHtml.includes('Pembicara 2'));
  assert.equal((editorHtml.match(/contentEditable="true"/g) ?? []).length, 1, 'Locked segment must not render contentEditable');

  const panelHtml = renderToString(
    React.createElement(ContextualUtilityPanel, {
      viewMode: 'naskah',
      onChangeViewMode: () => {},
      segments: lockedSegments,
      speakerNames: {},
      activeSpeakerFilter: null,
      onSelectSpeakerFilter: () => {},
      onOpenWhisperDrawer: () => {},
      selectedModel: 'tiny',
      exportLocked: true,
      onExportTxt: () => {},
      onExportWord: () => {},
      onExportSrt: () => {},
      onCopyAll: () => {},
    })
  );
  assert.ok(panelHtml.includes('Ekspor terkunci pada pratinjau gratis'));
  assert.ok(panelHtml.includes('disabled=""') || panelHtml.includes('disabled'));
});

test('.catetin archive round-trip preserves cloud transcript fields and imports legacy v1 archives', async () => {
  await clearWorkspaceDb();

  // 1. Save cloud-shaped transcript and export/re-import
  const cloudRec: Recording = {
    id: 'rec-cloud-1',
    title: 'Wawancara Cloud',
    category: 'Wawancara',
    filename: 'wawancara.m4a',
    durationSec: 45,
    projectId: 'proj-cloud',
    tags: ['riset'],
    transcriptMeta: { provider: 'elevenlabs-scribe', language: 'id', durationSeconds: 45 },
    segments: [
      {
        id: 1,
        time: '00:02',
        seconds: 2,
        endSeconds: 8.5,
        speaker: 'Pembicara 1',
        text: 'Halo riset.',
        confidence: 0.94,
        provider: 'elevenlabs-scribe',
        words: [{ text: 'Halo', startSeconds: 2, endSeconds: 3, confidence: 0.94 }],
      },
    ],
  };

  await saveWorkspace({
    projects: [{ id: 'proj-cloud', title: 'Riset', folderId: null, tags: [], createdAt: 1000, updatedAt: 1000 }],
    recordings: [cloudRec],
    drafts: { 'rec-cloud-1': cloudRec.segments },
    speakerNames: { 'rec-cloud-1': { 'Pembicara 1': 'Budi' } },
    audioFiles: {},
  });

  const exported = await exportArchive({ scope: 'workspace', includeAudio: false });
  const archiveBytes = new Uint8Array(await exported.blob.arrayBuffer());
  const validation = await validateArchive(archiveBytes);
  assert.equal(validation.valid, true);
  assert.equal(validation.data?.transcripts[0]?.metadata?.provider, 'elevenlabs-scribe');
  assert.equal(validation.data?.transcripts[0]?.segments[0]?.endSeconds, 8.5);
  assert.equal(validation.data?.transcripts[0]?.segments[0]?.words?.length, 1);

  await clearWorkspaceDb();
  const imported = await importArchive(archiveBytes);
  assert.equal(imported.success, true);

  const loaded = await loadWorkspace();
  assert.ok(loaded);
  assert.equal(loaded.recordings.length, 1);
  assert.equal(loaded.recordings[0].transcriptMeta?.provider, 'elevenlabs-scribe');
  assert.equal(loaded.recordings[0].segments[0].endSeconds, 8.5);
  assert.equal(loaded.recordings[0].segments[0].confidence, 0.94);

  // 2. Legacy v1 archive without metadata/endSeconds/words/provider
  await clearWorkspaceDb();
  const legacyData = {
    projects: [{ id: 'p-old', title: 'Lama', folderId: null, tags: [], createdAt: 1, updatedAt: 1 }],
    folders: [],
    recordings: [{ id: 'r-old', projectId: 'p-old', folderId: null, tags: [], title: 'Lama', category: 'Rapat', filename: 'lama.wav', durationSec: 10, sortIndex: 0, createdAt: 1, updatedAt: 1 }],
    transcripts: [{ recordingId: 'r-old', segments: [{ id: 1, time: '00:01', seconds: 1, speaker: 'A', text: 'Teks lama' }], speakerNames: {}, updatedAt: 1 }],
  };
  const legacyDataStr = JSON.stringify(legacyData);
  const checksum = await computeSha256(legacyDataStr);
  const legacyManifest = {
    format: CATETIN_ARCHIVE_FORMAT,
    version: CURRENT_ARCHIVE_VERSION,
    appVersion: '1.0.0',
    exportedAt: 1,
    scope: 'workspace',
    includeAudio: false,
    counts: { projects: 1, folders: 0, recordings: 1, transcripts: 1, audio: 0 },
    checksum,
  };
  const legacyZip = zipSync({
    'manifest.json': strToU8(JSON.stringify(legacyManifest)),
    'data.json': strToU8(legacyDataStr),
  });
  const legacyImport = await importArchive(legacyZip);
  assert.equal(legacyImport.success, true);

  const db = await openWorkspaceDatabase();
  db.close();
  const loadedLegacy = await loadWorkspace();
  assert.equal(loadedLegacy?.recordings[0].segments[0].text, 'Teks lama');
  assert.equal(loadedLegacy?.recordings[0].segments[0].endSeconds, undefined);
});

test('Worker transcript sanitizer and mutation validator accept cloud fields, strip secrets, and guard 1MB payload', () => {
  const rawDoc = JSON.stringify({
    metadata: { provider: 'assemblyai-universal-2', language: 'id', durationSeconds: 120.5, extraKey: 'ignored' },
    segments: [
      {
        id: 'seg_1',
        speaker: 'Pembicara 1',
        seconds: 1.5,
        endSeconds: 4.2,
        time: '00:01',
        text: 'Halo semuanya',
        confidence: 0.91,
        provider: 'assemblyai-universal-2',
        words: [{ text: 'Halo', startSeconds: 1.5, endSeconds: 2.2, confidence: 0.9 }],
        internalSecret: 'NO_LEAK',
        rawProviderPayload: { key: 'val' },
      },
    ],
  });

  const sanitized = sanitizeDialogSegments(rawDoc);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].endSeconds, 4.2);
  assert.equal(sanitized[0].confidence, 0.91);
  assert.equal(sanitized[0].provider, 'assemblyai-universal-2');
  assert.equal(sanitized[0].words?.length, 1);
  assert.equal('internalSecret' in sanitized[0], false);
  assert.equal('rawProviderPayload' in sanitized[0], false);

  const meta = sanitizeTranscriptMetadata(rawDoc);
  assert.deepEqual(meta, { provider: 'assemblyai-universal-2', language: 'id', durationSeconds: 120.5 });

  // Strict mutation validator accepts valid cloud fields and rejects invalid endSeconds / confidence
  const validMutation = validateMutationTranscriptDocument({
    metadata: { provider: 'elevenlabs-scribe', language: 'id', durationSeconds: 10 },
    segments: [
      {
        id: 'seg_1',
        speaker: 'Pembicara 1',
        seconds: 2,
        endSeconds: 5,
        time: '00:02',
        text: 'Valid',
        confidence: 0.85,
        provider: 'elevenlabs-scribe',
        words: [{ text: 'Valid', startSeconds: 2, endSeconds: 5, confidence: 0.85 }],
        secretToken: 'STRIP_ME',
      },
    ],
  });
  assert.equal(validMutation.segments[0].endSeconds, 5);
  assert.equal(validMutation.metadata?.provider, 'elevenlabs-scribe');
  assert.equal(validMutation.canonicalDocJson.includes('STRIP_ME'), false);

  assert.throws(() => validateMutationTranscriptDocument({
    segments: [{ id: 's1', speaker: 'A', seconds: 5, endSeconds: 2, time: '00:05', text: 'Mundur' }],
  }));
  assert.throws(() => validateMutationTranscriptDocument({
    segments: [{ id: 's1', speaker: 'A', seconds: 1, endSeconds: 2, confidence: 1.5, time: '00:01', text: 'Invalid' }],
  }));
  assert.throws(() => validateMutationTranscriptDocument({
    segments: [{ id: 's1', speaker: 'A', seconds: 1, provider: 'deepgram', time: '00:01', text: 'Invalid' }],
  }));

  // 1MB word-stripper helper
  const hugeSegments = Array.from({ length: 120 }, (_, i) => ({
    id: `seg_${i}`,
    speaker: 'Pembicara 1',
    seconds: i,
    endSeconds: i + 1,
    time: '00:00',
    text: 'Kata panjang',
    words: Array.from({ length: 200 }, (_, w) => ({
      text: 'kata',
      startSeconds: i + w * 0.001,
      endSeconds: i + w * 0.001 + 0.0005,
      confidence: 0.9,
    })),
  }));
  const stripped = stripWordsIfOversized(hugeSegments, 1024 * 1024);
  assert.equal(stripped.wordsStripped, true);
  assert.equal(stripped.segments[0].words, undefined);
  assert.equal(stripped.segments[0].endSeconds, 1);
});
