import type {
  CloudTranscript,
  TranscriptMetadata,
  TranscriptSourceProvider,
  TranscriptWord,
} from './cloud-transcript';
import {
  isAllowedTranscriptProvider,
  normalizeSpeakerLabel,
  sanitizeTranscriptWords,
} from './cloud-transcript';

export interface DialogSegment {
  id: number;
  time: string;
  seconds: number;
  speaker: string;
  text: string;
  endSeconds?: number;
  confidence?: number;
  words?: TranscriptWord[];
  provider?: TranscriptSourceProvider;
  locked?: boolean;
  sourceSegmentIds?: number[];
  timestampApproximate?: boolean;
}

export type RecordingCloudJobStatus =
  | 'preparing'
  | 'uploading'
  | 'queued'
  | 'transcribing'
  | 'ready'
  | 'failed'
  | 'expired'
  | 'deleted';

export interface RecordingCloudJob {
  jobId: string;
  mode: 'preview' | 'paid';
  status: RecordingCloudJobStatus;
  uploadPercent?: number;
  previewUnlocked?: boolean;
  errorCode?: string | null;
  errorMessage?: string | null;
  probedDurationSeconds?: number;
  settledSeconds?: number;
  updatedAt: number;
  lastAppliedJobId?: string;
}

export interface Recording {
  id: string;
  title: string;
  category: string;
  filename: string;
  durationSec: number;
  segments: DialogSegment[];
  projectId?: string;
  folderId?: string | null;
  tags?: string[];
  createdAt?: number;
  updatedAt?: number;
  transcriptMeta?: TranscriptMetadata;
  cloudJob?: RecordingCloudJob;
}

// Written examples, not transcripts or testimonials from real people.
export const recordings: Recording[] = [
  {
    id: 'wawancara', title: 'Wawancara komunitas', category: 'Wawancara',
    filename: 'Wawancara_komunitas.mp3', durationSec: 222,
    segments: [
      { id: 1, time: '00:12', seconds: 12, speaker: 'Nadia', text: 'Apa yang paling membantu warga saling mengenal?' },
      { id: 2, time: '00:24', seconds: 24, speaker: 'Raka', text: 'Mulainya sederhana. Kami bertemu tiap Sabtu, berbagi cerita, lalu menyusun kegiatan bersama.' },
      { id: 3, time: '00:36', seconds: 36, speaker: 'Nadia', text: 'Jadi, kebiasaan kecil yang membuat hubungan itu tumbuh?' },
      { id: 4, time: '00:58', seconds: 58, speaker: 'Raka', text: 'Betul. Tidak harus acara besar. Kadang cukup duduk bersama dan mendengarkan kabar satu sama lain.' },
      { id: 5, time: '01:22', seconds: 82, speaker: 'Nadia', text: 'Menarik. Dari percakapan itu, kegiatan apa yang akhirnya kalian mulai?' },
    ],
  },
  {
    id: 'rapat', title: 'Rapat redaksi', category: 'Rapat',
    filename: 'Rapat_redaksi.m4a', durationSec: 135,
    segments: [
      { id: 1, time: '00:02', seconds: 2, speaker: 'Dina', text: 'Untuk liputan minggu ini, kita mulai dari cerita warga tentang ruang terbuka di lingkungan mereka.' },
      { id: 2, time: '00:14', seconds: 14, speaker: 'Arif', text: 'Saya akan menghubungi pengelola taman dan menyiapkan daftar pertanyaan. Kita juga perlu mendengar pengalaman pengunjung.' },
      { id: 3, time: '00:35', seconds: 35, speaker: 'Dina', text: 'Baik. Kita kumpulkan catatan awal sebelum menentukan sudut pandang tulisannya.' },
    ],
  },
  {
    id: 'kuliah', title: 'Catatan kelas', category: 'Belajar',
    filename: 'Kelas_metode_riset.wav', durationSec: 190,
    segments: [
      { id: 1, time: '00:04', seconds: 4, speaker: 'Pengajar', text: 'Wawancara yang baik dimulai dengan rasa ingin tahu. Pertanyaan terbuka memberi ruang bagi narasumber untuk bercerita.' },
      { id: 2, time: '00:22', seconds: 22, speaker: 'Mahasiswa', text: 'Bagaimana jika jawaban narasumber berbeda dari dugaan awal kita?' },
      { id: 3, time: '00:41', seconds: 41, speaker: 'Pengajar', text: 'Itulah bagian penting dari riset. Catat konteksnya, dengarkan sampai selesai, lalu ajukan pertanyaan lanjutan.' },
    ],
  },
];

export function formatSeconds(value: number) {
  const seconds = Math.max(0, Math.floor(value || 0));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export function getSegmentEndSeconds(
  segments: DialogSegment[],
  index: number,
  recordingDurationSec?: number
): number {
  const current = segments[index];
  if (!current) return 0;
  if (
    typeof current.endSeconds === 'number' &&
    Number.isFinite(current.endSeconds) &&
    current.endSeconds >= current.seconds
  ) {
    return current.endSeconds;
  }
  const nextStart = segments[index + 1]?.seconds;
  if (typeof nextStart === 'number' && Number.isFinite(nextStart) && nextStart > current.seconds) {
    return nextStart;
  }
  return Math.max(current.seconds + 1, recordingDurationSec ?? 0);
}

export function isTranscriptPreviewLocked(
  segments: DialogSegment[],
  transcriptMeta?: TranscriptMetadata
): boolean {
  if (transcriptMeta?.previewState === 'preview_locked') return true;
  return segments.some(segment => segment.locked === true);
}

export function normalizeDialogSegment(raw: unknown, fallbackId: number): DialogSegment | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawSeconds = typeof obj.seconds === 'number' && Number.isFinite(obj.seconds) && obj.seconds >= 0
    ? obj.seconds
    : typeof obj.startSeconds === 'number' && Number.isFinite(obj.startSeconds) && obj.startSeconds >= 0
      ? obj.startSeconds
      : 0;
  const rawId = typeof obj.id === 'number' && Number.isFinite(obj.id) ? obj.id : fallbackId;
  const speaker = typeof obj.speaker === 'string' && obj.speaker.trim() ? obj.speaker.trim() : 'Pembicara 1';
  const time = typeof obj.time === 'string' && obj.time.trim() ? obj.time.trim() : formatSeconds(rawSeconds);
  const text = typeof obj.text === 'string' ? obj.text : '';

  const segment: DialogSegment = {
    id: rawId,
    time,
    seconds: rawSeconds,
    speaker,
    text,
  };

  if (
    typeof obj.endSeconds === 'number' &&
    Number.isFinite(obj.endSeconds) &&
    obj.endSeconds >= rawSeconds
  ) {
    segment.endSeconds = obj.endSeconds;
  }

  if (
    typeof obj.confidence === 'number' &&
    Number.isFinite(obj.confidence) &&
    obj.confidence >= 0 &&
    obj.confidence <= 1
  ) {
    segment.confidence = obj.confidence;
  }

  if (isAllowedTranscriptProvider(obj.provider)) {
    segment.provider = obj.provider;
  }

  const words = sanitizeTranscriptWords(obj.words);
  if (words) {
    segment.words = words;
  }

  if (Array.isArray(obj.sourceSegmentIds)) {
    const validIds = [...new Set(obj.sourceSegmentIds.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0))];
    if (validIds.length > 0) segment.sourceSegmentIds = validIds;
  }

  if (obj.timestampApproximate === true) {
    segment.timestampApproximate = true;
  }

  if (obj.locked === true) {
    segment.locked = true;
    segment.text = '';
    delete segment.words;
  }

  return segment;
}

export function cloudTranscriptToDialogSegments(transcript: CloudTranscript): DialogSegment[] {
  const speakerMap = new Map<string, string>();
  return transcript.segments.map((seg, index) => {
    const start = Math.max(0, Number.isFinite(seg.startSeconds) ? seg.startSeconds : 0);
    const end = Math.max(start, Number.isFinite(seg.endSeconds) ? seg.endSeconds : start);
    const dialog: DialogSegment = {
      id: index + 1,
      time: formatSeconds(start),
      seconds: start,
      endSeconds: end,
      speaker: normalizeSpeakerLabel(seg.speaker, speakerMap),
      text: seg.text,
      provider: transcript.provider,
    };
    const words = sanitizeTranscriptWords(seg.words);
    if (words) {
      dialog.words = words;
    }
    if (
      typeof seg.confidence === 'number' &&
      Number.isFinite(seg.confidence) &&
      seg.confidence >= 0 &&
      seg.confidence <= 1
    ) {
      dialog.confidence = seg.confidence;
    } else if (words?.length) {
      const scored = words.filter(w => typeof w.confidence === 'number' && Number.isFinite(w.confidence));
      if (scored.length > 0) {
        const avg = scored.reduce((sum, w) => sum + (w.confidence ?? 0), 0) / scored.length;
        dialog.confidence = Math.max(0, Math.min(1, avg));
      }
    }
    return dialog;
  });
}

export function transcriptText(segments: DialogSegment[], names: Record<string, string>) {
  return segments.map(s => `[${s.time}] ${names[s.speaker] || s.speaker}\n${s.text}`).join('\n\n');
}

export function srtTime(seconds: number) {
  const totalMs = Math.round(Math.max(0, Number.isFinite(seconds) ? seconds : 0) * 1000);
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  return `${String(Math.floor(totalSeconds / 3600)).padStart(2, '0')}:${String(Math.floor(totalSeconds / 60) % 60).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

export function formatSrtTranscript(
  recording: Pick<Recording, 'durationSec'>,
  segments: DialogSegment[],
  names: Record<string, string>
): string {
  return segments.map((s, index) => {
    const computedEnd = getSegmentEndSeconds(segments, index, recording.durationSec);
    const end = computedEnd > s.seconds ? computedEnd : s.seconds + 1;
    return `${index + 1}\n${srtTime(s.seconds)} --> ${srtTime(end)}\n${names[s.speaker] || s.speaker}: ${s.text}\n`;
  }).join('\n');
}

export function formatWordHtmlTranscript(
  recording: Pick<Recording, 'title'>,
  segments: DialogSegment[],
  names: Record<string, string>
): string {
  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>${escapeHtml(recording.title)}</title></head><body><h1>${escapeHtml(recording.title)}</h1>${segments.map(s => `<p><strong>${escapeHtml(names[s.speaker] || s.speaker)}</strong> <small>${s.time}</small></p><p>${escapeHtml(s.text).replace(/\n/g, '<br>')}</p>`).join('')}</body></html>`;
}

export function downloadTranscript(format: 'txt' | 'srt' | 'doc', recording: Recording, segments: DialogSegment[], names: Record<string, string>) {
  if (isTranscriptPreviewLocked(segments, recording.transcriptMeta)) {
    throw new Error('Ekspor terkunci pada pratinjau gratis. Buka transkrip penuh dengan top-up Coba Rp10.000.');
  }
  let content = transcriptText(segments, names);
  let type = 'text/plain;charset=utf-8';
  if (format === 'srt') {
    content = formatSrtTranscript(recording, segments, names);
  }
  if (format === 'doc') {
    // Word-compatible HTML is exported as .doc, never mislabeled as OOXML .docx.
    type = 'application/msword;charset=utf-8';
    content = formatWordHtmlTranscript(recording, segments, names);
  }
  const url = URL.createObjectURL(new Blob(['\uFEFF', content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${recording.filename.replace(/\.[^.]+$/, '')}_catetin.${format}`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
