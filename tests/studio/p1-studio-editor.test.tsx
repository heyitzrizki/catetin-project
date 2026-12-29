import '../account/dom-setup.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToString } from 'react-dom/server';
import {
  canMergeAdjacentSegments,
  computeSplitSuggestion,
  createEmptyEditorHistory,
  findTranscriptMatches,
  mergeWithNextSegment,
  pushEditorHistory,
  reassignSegmentSpeaker,
  redoEditorHistory,
  replaceTranscriptMatch,
  splitSegment,
  undoEditorHistory,
} from '../../src/features/studio/transcript-editor-ops.ts';
import { extractRealAudioWaveformPeaks } from '../../src/features/studio/audio-waveform.ts';
import { resolveStudioShortcut } from '../../src/features/studio/studio-shortcuts.ts';
import { WorkspaceHeader } from '../../src/components/workspace/WorkspaceHeader.tsx';
import { ContinuousTranscriptEditor } from '../../src/components/workspace/ContinuousTranscriptEditor.tsx';
import { AudioDock } from '../../src/components/workspace/AudioDock.tsx';
import { setLanguage } from '../../src/lib/i18n.ts';
import type { DialogSegment, Recording } from '../../src/lib/transcript.ts';

const VENDOR_RE = /\b(?:ElevenLabs|AssemblyAI|Scribe|Whisper)\b/i;

function makeSegments(): DialogSegment[] {
  return [
    {
      id: 1,
      speaker: 'Pembicara 1',
      seconds: 0,
      endSeconds: 10,
      time: '00:00',
      text: 'Halo semua, selamat datang di sesi diskusi produk Catetin hari ini.',
      words: [
        { text: 'Halo', startSeconds: 0, endSeconds: 0.6 },
        { text: 'semua,', startSeconds: 0.7, endSeconds: 1.4 },
        { text: 'selamat', startSeconds: 2.0, endSeconds: 2.6 },
        { text: 'datang', startSeconds: 2.7, endSeconds: 3.3 },
        { text: 'di', startSeconds: 3.5, endSeconds: 3.7 },
        { text: 'sesi', startSeconds: 4.0, endSeconds: 4.6 },
        { text: 'diskusi', startSeconds: 4.8, endSeconds: 5.5 },
        { text: 'produk', startSeconds: 6.0, endSeconds: 6.8 },
        { text: 'Catetin', startSeconds: 7.0, endSeconds: 7.9 },
        { text: 'hari', startSeconds: 8.1, endSeconds: 8.6 },
        { text: 'ini.', startSeconds: 8.7, endSeconds: 9.5 },
      ],
    },
    {
      id: 2,
      speaker: 'Pembicara 1',
      seconds: 10,
      endSeconds: 20,
      time: '00:10',
      text: 'Produk Catetin membantu tim mencatat wawancara panjang dengan rapi.',
    },
    {
      id: 3,
      speaker: 'Pembicara 2',
      seconds: 20,
      endSeconds: 30,
      time: '00:20',
      text: 'Betul, dan hasil produk ini bisa langsung diekspor.',
    },
    {
      id: 4,
      speaker: 'Pembicara 2',
      seconds: 30,
      endSeconds: 40,
      time: '00:30',
      text: 'Bagian terkunci tentang produk Catetin.',
      locked: true,
    },
  ];
}

function buildSynthesizedPcm16Wav(sampleCount: number, sampleRate = 8000): Blob {
  const bytesPerSample = 2;
  const dataSize = sampleCount * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < sampleCount; i++) {
    const progress = i / sampleCount;
    const envelope = progress < 0.5 ? 0.25 : 0.95;
    const sample = Math.round(Math.sin((i / sampleRate) * Math.PI * 2 * 440) * envelope * 32000);
    view.setInt16(44 + i * 2, sample, true);
  }

  return new File([buffer], 'sample.wav', { type: 'audio/wav' });
}

test('reassignSegmentSpeaker changes only target unlocked segment', () => {
  const base = makeSegments();
  const changed = reassignSegmentSpeaker(base, 2, 'Pembicara 3');
  assert.equal(changed.changed, true);
  assert.equal(changed.segments[0].speaker, 'Pembicara 1');
  assert.equal(changed.segments[1].speaker, 'Pembicara 3');
  assert.equal(changed.segments[2].speaker, 'Pembicara 2');

  const lockedAttempt = reassignSegmentSpeaker(base, 4, 'Pembicara 3');
  assert.equal(lockedAttempt.changed, false);
  assert.equal(lockedAttempt.segments[3].speaker, 'Pembicara 2');
});

test('computeSplitSuggestion and splitSegment respect word timestamps and approximate fallback', () => {
  const base = makeSegments();
  const withWords = computeSplitSuggestion(base[0], 18, {
    nextSegmentStartSec: base[1].seconds,
    recordingDurationSec: 40,
  });
  assert.equal(withWords.canUseWordTimestamps, true);
  assert.ok(withWords.suggestedTimestampSec !== null);

  const exactSplit = splitSegment(base, {
    segmentId: 1,
    leftText: withWords.leftText,
    rightText: withWords.rightText,
    splitSeconds: withWords.suggestedTimestampSec!,
    recordingDurationSec: 40,
    leftWords: withWords.leftWords,
    rightWords: withWords.rightWords,
    timestampApproximate: false,
  });
  assert.equal(exactSplit.ok, true);
  if (exactSplit.ok) {
    assert.equal(exactSplit.segments.length, base.length + 1);
    assert.deepEqual(exactSplit.segments[0].sourceSegmentIds, [1]);
    assert.deepEqual(exactSplit.segments[1].sourceSegmentIds, [1]);
    assert.equal(exactSplit.segments[1].timestampApproximate, undefined);
  }

  const noWords = computeSplitSuggestion(base[1], 22, {
    nextSegmentStartSec: base[2].seconds,
    recordingDurationSec: 40,
  });
  assert.equal(noWords.canUseWordTimestamps, false);
  assert.equal(noWords.suggestedTimestampSec, null);

  const approxSplit = splitSegment(base, {
    segmentId: 2,
    leftText: noWords.leftText,
    rightText: noWords.rightText,
    splitSeconds: 15,
    recordingDurationSec: 40,
    timestampApproximate: true,
  });
  assert.equal(approxSplit.ok, true);
  if (approxSplit.ok) {
    assert.equal(approxSplit.segments[2].timestampApproximate, true);
    assert.equal(approxSplit.segments[2].seconds, 15);
  }

  const invalidTime = splitSegment(base, {
    segmentId: 2,
    leftText: 'Produk',
    rightText: 'Catetin',
    splitSeconds: 99,
    recordingDurationSec: 40,
  });
  assert.deepEqual(invalidTime, { ok: false, error: 'INVALID_SPLIT_TIME' });

  const lockedSplit = splitSegment(base, {
    segmentId: 4,
    leftText: 'Bagian',
    rightText: 'terkunci',
    splitSeconds: 35,
    recordingDurationSec: 40,
  });
  assert.deepEqual(lockedSplit, { ok: false, error: 'LOCKED_SEGMENT' });
});

test('mergeWithNextSegment handles same speaker, different speaker confirmation, and locked neighbors', () => {
  const base = makeSegments();

  const sameCap = canMergeAdjacentSegments(base, 1);
  assert.equal(sameCap.canMerge, true);
  if (sameCap.canMerge) assert.equal(sameCap.sameSpeaker, true);

  const mergedSame = mergeWithNextSegment(base, 1);
  assert.equal(mergedSame.ok, true);
  if (mergedSame.ok) {
    assert.equal(mergedSame.segments.length, base.length - 1);
    assert.deepEqual(mergedSame.segments[0].sourceSegmentIds, [1, 2]);
    assert.ok(mergedSame.segments[0].text.includes('Halo semua'));
    assert.ok(mergedSame.segments[0].text.includes('mencatat wawancara'));
  }

  const diffNeedsSpeaker = mergeWithNextSegment(base, 2);
  assert.deepEqual(diffNeedsSpeaker, { ok: false, error: 'SPEAKER_CONFIRMATION_REQUIRED' });

  const diffConfirmed = mergeWithNextSegment(base, 2, 'Pembicara 2');
  assert.equal(diffConfirmed.ok, true);
  if (diffConfirmed.ok) {
    assert.equal(diffConfirmed.segments[1].speaker, 'Pembicara 2');
    assert.deepEqual(diffConfirmed.segments[1].sourceSegmentIds, [2, 3]);
  }

  const lockedNeighbor = mergeWithNextSegment(base, 3, 'Pembicara 2');
  assert.deepEqual(lockedNeighbor, { ok: false, error: 'LOCKED_SEGMENT' });
});

test('findTranscriptMatches and replaceTranscriptMatch ignore locked segments', () => {
  const base = makeSegments();
  const insensitive = findTranscriptMatches(base, 'produk', { caseSensitive: false });
  assert.equal(insensitive.totalMatches, 3);
  assert.equal(insensitive.matches.some(m => m.segmentId === 4), false);

  const sensitive = findTranscriptMatches(base, 'Produk', { caseSensitive: true });
  assert.equal(sensitive.totalMatches, 1);
  assert.equal(sensitive.matches[0].segmentId, 2);

  const one = replaceTranscriptMatch(base, {
    query: 'produk',
    replacement: 'aplikasi',
    caseSensitive: false,
    target: { segmentId: 1, matchIndex: 0 },
  });
  assert.equal(one.replacedCount, 1);
  assert.ok(one.segments[0].text.includes('aplikasi Catetin'));
  assert.ok(one.segments[3].text.includes('produk Catetin'));

  const all = replaceTranscriptMatch(base, {
    query: 'produk',
    replacement: 'fitur',
    caseSensitive: false,
    target: 'all',
  });
  assert.equal(all.replacedCount, 3);
  assert.ok(all.segments[0].text.includes('fitur'));
  assert.ok(all.segments[1].text.includes('fitur'));
  assert.ok(all.segments[2].text.includes('fitur'));
  assert.ok(all.segments[3].text.includes('produk Catetin'));
});

test('editor history isolates recordings and supports multi-step undo/redo including replace-all and split/merge', () => {
  const baseA = makeSegments();
  const baseB: DialogSegment[] = [
    { id: 10, speaker: 'Host', seconds: 0, time: '00:00', text: 'Rekaman B awal.' },
  ];

  let histA = createEmptyEditorHistory();
  const histB = createEmptyEditorHistory();

  // Step 1: replace-all on A
  histA = pushEditorHistory(histA, { segments: baseA, speakerNames: {} });
  const replaced = replaceTranscriptMatch(baseA, {
    query: 'produk',
    replacement: 'layanan',
    target: 'all',
  });
  assert.equal(replaced.replacedCount, 3);

  // Step 2: split segment 2 on A
  histA = pushEditorHistory(histA, { segments: replaced.segments, speakerNames: {} });
  const splitted = splitSegment(replaced.segments, {
    segmentId: 2,
    leftText: 'Layanan Catetin',
    rightText: 'membantu tim mencatat wawancara panjang dengan rapi.',
    splitSeconds: 14,
    recordingDurationSec: 40,
    timestampApproximate: true,
  });
  assert.equal(splitted.ok, true);
  if (!splitted.ok) return;

  // B remains empty
  assert.equal(undoEditorHistory(histB, { segments: baseB, speakerNames: {} }), null);

  // Undo split -> back to replace-all result
  const undone1 = undoEditorHistory(histA, { segments: splitted.segments, speakerNames: {} });
  assert.ok(undone1);
  assert.equal(undone1.snapshot.segments.length, baseA.length);
  assert.ok(undone1.snapshot.segments[0].text.includes('layanan Catetin'));

  // Undo replace-all -> back to original A
  const undone2 = undoEditorHistory(undone1.history, undone1.snapshot);
  assert.ok(undone2);
  assert.ok(undone2.snapshot.segments[0].text.includes('produk Catetin'));

  // Redo replace-all and split
  const redone1 = redoEditorHistory(undone2.history, undone2.snapshot);
  assert.ok(redone1);
  assert.ok(redone1.snapshot.segments[0].text.includes('layanan Catetin'));

  const redone2 = redoEditorHistory(redone1.history, redone1.snapshot);
  assert.ok(redone2);
  assert.equal(redone2.snapshot.segments.length, baseA.length + 1);
});

test('extractRealAudioWaveformPeaks decodes real PCM WAV peaks and returns null for non-WAV without AudioContext', async () => {
  const wav = buildSynthesizedPcm16Wav(4000, 8000);
  const peaks = await extractRealAudioWaveformPeaks(wav, 16);
  assert.ok(peaks);
  assert.equal(peaks.length, 16);
  assert.ok(peaks.every(p => p >= 0.08 && p <= 1));
  // First half amplitude (~0.25) must be strictly lower than second half (~0.95)
  const firstHalfAvg = peaks.slice(0, 8).reduce((a, b) => a + b, 0) / 8;
  const secondHalfAvg = peaks.slice(8).reduce((a, b) => a + b, 0) / 8;
  assert.ok(secondHalfAvg > firstHalfAvg * 2, `Expected real envelope contrast: ${firstHalfAvg} vs ${secondHalfAvg}`);

  const mp3Blob = new File([new Uint8Array([0x49, 0x44, 0x33, 0x03])], 'clip.mp3', { type: 'audio/mpeg' });
  const prevAudioContext = (globalThis as { AudioContext?: unknown }).AudioContext;
  const prevWebkit = (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext;
  try {
    delete (globalThis as { AudioContext?: unknown }).AudioContext;
    delete (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext;
    const unsupported = await extractRealAudioWaveformPeaks(mp3Blob, 16);
    assert.equal(unsupported, null);
  } finally {
    if (prevAudioContext !== undefined) (globalThis as { AudioContext?: unknown }).AudioContext = prevAudioContext;
    if (prevWebkit !== undefined) (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext = prevWebkit;
  }
});

test('resolveStudioShortcut avoids hijacking editable targets and open modals', () => {
  const baseEv = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };

  assert.equal(
    resolveStudioShortcut({ ...baseEv, key: ' ', code: 'Space' }, { isEditableTarget: true, hasOpenModal: false }),
    null
  );
  assert.equal(
    resolveStudioShortcut({ ...baseEv, key: ' ', code: 'Space' }, { isEditableTarget: false, hasOpenModal: true }),
    null
  );
  assert.equal(
    resolveStudioShortcut({ ...baseEv, key: ' ', code: 'Space' }, { isEditableTarget: false, hasOpenModal: false }),
    'toggle-play'
  );
  assert.equal(
    resolveStudioShortcut({ ...baseEv, key: ' ', code: 'Space', altKey: true }, { isEditableTarget: true, hasOpenModal: false }),
    'toggle-play'
  );
  assert.equal(
    resolveStudioShortcut({ ...baseEv, key: 'ArrowLeft', altKey: true }, { isEditableTarget: false, hasOpenModal: false }),
    'skip-back'
  );
  assert.equal(
    resolveStudioShortcut({ ...baseEv, key: 'ArrowRight', altKey: true }, { isEditableTarget: false, hasOpenModal: false }),
    'skip-forward'
  );
  assert.equal(
    resolveStudioShortcut({ ...baseEv, key: 'ArrowUp', altKey: true }, { isEditableTarget: false, hasOpenModal: false }),
    'prev-segment'
  );
  assert.equal(
    resolveStudioShortcut({ ...baseEv, key: 'ArrowDown', altKey: true }, { isEditableTarget: false, hasOpenModal: false }),
    'next-segment'
  );
  assert.equal(
    resolveStudioShortcut({ ...baseEv, key: 'z', ctrlKey: true }, { isEditableTarget: false, hasOpenModal: false }),
    'undo'
  );
  assert.equal(
    resolveStudioShortcut({ ...baseEv, key: 'z', ctrlKey: true, shiftKey: true }, { isEditableTarget: false, hasOpenModal: false }),
    'redo'
  );
  assert.equal(
    resolveStudioShortcut({ ...baseEv, key: 'f', metaKey: true }, { isEditableTarget: true, hasOpenModal: false }),
    'open-find'
  );
  assert.equal(
    resolveStudioShortcut({ ...baseEv, key: 'h', ctrlKey: true }, { isEditableTarget: true, hasOpenModal: false }),
    'open-replace'
  );
});

test('P1 Studio UI renders controls cleanly without P2 quote controls, em dashes, or vendor names', () => {
  setLanguage('id');
  const segments = makeSegments();
  const recording: Recording = {
    id: 'rec-1',
    title: 'Wawancara Tim',
    category: 'Wawancara',
    filename: 'wawancara-tim.wav',
    durationSec: 40,
    segments,
  };

  const headerHtml = renderToString(
    <WorkspaceHeader
      activeSample={recording}
      availableRecordings={[recording]}
      onSelectSample={() => {}}
      onUploadClick={() => {}}
      searchQuery=""
      onSearchChange={() => {}}
      onOpenTools={() => {}}
      isCustom
      canExport
      durationSec={40}
      speakerCount={2}
      saveStatus="saved"
      canUndo
      canRedo={false}
      onUndo={() => {}}
      onRedo={() => {}}
      onOpenShortcutsHelp={() => {}}
      onExportTxt={() => {}}
      onExportWord={() => {}}
      onExportSrt={() => {}}
      onCopyAll={() => {}}
    />
  );

  const editorHtml = renderToString(
    <ContinuousTranscriptEditor
      segments={segments}
      speakerNames={{}}
      currentTime={1}
      onSeek={() => {}}
      onRenameSpeaker={() => {}}
      onUpdateText={() => {}}
      searchQuery="produk"
      onSearchQueryChange={() => {}}
      activeSpeakerFilter={null}
      viewMode="naskah"
      onClearFilters={() => {}}
      onAddSegment={() => {}}
      isCustom
      recordingDurationSec={40}
      selectedSegmentId={1}
      onSelectSegment={() => {}}
      onReassignSegmentSpeaker={() => {}}
      onSplitSegment={() => {}}
      onMergeWithNext={() => {}}
      findReplaceOpen
      onToggleFindReplace={() => {}}
      onReplaceOne={() => {}}
      onReplaceAll={() => {}}
      followPlayback
      followPausedByUser
      onResumeFollowPlayback={() => {}}
      onSuspendFollowPlayback={() => {}}
    />
  );

  const dockWithWaveformHtml = renderToString(
    <AudioDock
      currentTime={5}
      durationSec={40}
      isPlaying={false}
      playbackSpeed={1}
      onTogglePlay={() => {}}
      onSeek={() => {}}
      onSkip={() => {}}
      onReset={() => {}}
      onChangeSpeed={() => {}}
      isDemo={false}
      isLoading={false}
      followPlayback
      onToggleFollowPlayback={() => {}}
      waveformPeaks={[0.2, 0.5, 0.9, 0.4]}
    />
  );

  const dockFallbackHtml = renderToString(
    <AudioDock
      currentTime={5}
      durationSec={40}
      isPlaying={false}
      playbackSpeed={1}
      onTogglePlay={() => {}}
      onSeek={() => {}}
      onSkip={() => {}}
      onReset={() => {}}
      onChangeSpeed={() => {}}
      isDemo={false}
      isLoading={false}
      followPlayback={false}
      onToggleFollowPlayback={() => {}}
      waveformPeaks={null}
    />
  );

  assert.ok(headerHtml.includes('Tersimpan'));
  assert.ok(headerHtml.includes('Urungkan'));
  assert.ok(headerHtml.includes('Ulangi'));
  assert.ok(headerHtml.includes('Pintasan keyboard'));

  assert.ok(editorHtml.includes('Bagi'));
  assert.ok(editorHtml.includes('Gabung'));
  assert.ok(editorHtml.includes('Ubah pembicara'));
  assert.ok(editorHtml.includes('Cari &amp; ganti') || editorHtml.includes('Cari & ganti'));
  assert.ok(editorHtml.includes('Lanjutkan ikuti'));

  assert.ok(dockWithWaveformHtml.includes('data-testid="real-audio-waveform"'));
  assert.ok(dockWithWaveformHtml.includes('Mundur 5 detik'));
  assert.ok(dockWithWaveformHtml.includes('Maju 5 detik'));
  assert.ok(dockWithWaveformHtml.includes('0.75'));
  assert.ok(dockWithWaveformHtml.includes('Audio siap'));
  assert.equal(dockWithWaveformHtml.includes('Rekaman lokal'), false);
  assert.equal(dockFallbackHtml.includes('data-testid="real-audio-waveform"'), false);

  const combined = `${headerHtml}\n${editorHtml}\n${dockWithWaveformHtml}\n${dockFallbackHtml}`;
  assert.equal(combined.includes('Jadikan kutipan'), false);
  assert.equal(combined.includes('Kutipan'), false);
  assert.equal(combined.includes('\u2014'), false);
  assert.equal(VENDOR_RE.test(combined), false);
});
