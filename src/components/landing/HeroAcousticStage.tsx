import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Mic, Pause, Play, Upload } from 'lucide-react';
import { t, useLanguage } from '@/lib/i18n';
import { formatSeconds, recordings } from '@/lib/transcript';

const BAR_HEIGHTS = [
  24, 36, 52, 38, 62, 46, 72, 58, 40, 66, 84, 54, 42, 76, 92, 68, 50, 64, 88, 60,
  44, 70, 82, 52, 36, 60, 78, 94, 66, 48, 74, 56, 42, 68, 86, 62, 46, 72, 54, 38,
  64, 80, 58, 42, 66, 76, 50, 36, 58, 48, 34, 52, 40, 30, 44, 26,
] as const;

type StageTab = 'preview' | 'upload' | 'export';
type ExportFmt = 'txt' | 'srt' | 'doc' | 'salinin';

interface HeroAcousticStageProps {
  isAuthenticated?: boolean;
  onRequireAuth?: (mode?: 'signup' | 'login', context?: 'default' | 'studio' | 'upload') => void;
  onOpenStudio: (sampleId?: string) => void;
  onOpenRecording: () => void;
  playTrigger?: number;
  onPlayingChange?: (playing: boolean) => void;
}

function barColor(ratio: number): string {
  if (ratio < 0.42) return '#14B8A6';
  if (ratio < 0.68) return '#0E9F6E';
  return '#F59E0B';
}

export function HeroAcousticStage({
  isAuthenticated = false,
  onRequireAuth,
  onOpenStudio,
  onOpenRecording,
  playTrigger = 0,
  onPlayingChange,
}: HeroAcousticStageProps) {
  useLanguage();
  const [stageTab, setStageTab] = useState<StageTab>('preview');
  const [sampleId, setSampleId] = useState(recordings[0].id);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [speed, setSpeed] = useState<1 | 1.25 | 1.5>(1);
  const [quoteIdx, setQuoteIdx] = useState(0);
  const [exportFmt, setExportFmt] = useState<ExportFmt>('txt');
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);
  const waveformRef = useRef<HTMLDivElement | null>(null);

  const example = useMemo(
    () => recordings.find((r) => r.id === sampleId) ?? recordings[0],
    [sampleId]
  );

  // Use concise 4-segment preview span with smooth timing across sample lines
  const previewSegments = useMemo(() => example.segments.slice(0, 4), [example]);
  const previewDuration = useMemo(() => {
    const last = previewSegments[previewSegments.length - 1];
    return Math.max(48, (last?.seconds ?? 36) + 14);
  }, [previewSegments]);

  const quoteItems = useMemo(
    () => [
      {
        speaker: previewSegments[1]?.speaker ?? 'Raka',
        time: previewSegments[1]?.time ?? '00:24',
        text: previewSegments[1]?.text ?? example.segments[0].text,
      },
      {
        speaker: previewSegments[3]?.speaker ?? 'Raka',
        time: previewSegments[3]?.time ?? '00:58',
        text: previewSegments[3]?.text ?? example.segments[0].text,
      },
    ],
    [previewSegments, example]
  );

  const activeQuote = quoteItems[quoteIdx] ?? quoteItems[0];

  useEffect(() => {
    onPlayingChange?.(isPlaying);
  }, [isPlaying, onPlayingChange]);

  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      lastTsRef.current = null;
      return;
    }

    const tick = (ts: number) => {
      if (lastTsRef.current !== null) {
        const dt = (ts - lastTsRef.current) / 1000;
        setCurrentTime((prev) => {
          const next = prev + dt * speed;
          if (next >= previewDuration) {
            setIsPlaying(false);
            return 0;
          }
          return next;
        });
      }
      lastTsRef.current = ts;
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      lastTsRef.current = null;
    };
  }, [isPlaying, speed, previewDuration]);

  useEffect(() => {
    if (playTrigger > 0) {
      setStageTab('preview');
      setIsPlaying(true);
    }
  }, [playTrigger]);

  const handleSampleChange = (nextId: string) => {
    setSampleId(nextId);
    setCurrentTime(0);
    setIsPlaying(false);
    setQuoteIdx(0);
  };

  const handleWaveformClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const el = waveformRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
    setCurrentTime(ratio * previewDuration);
  };

  const handleStudioAction = () => {
    if (isAuthenticated || !onRequireAuth) {
      onOpenStudio(sampleId);
    } else {
      onRequireAuth('signup', 'studio');
    }
  };

  const handleUploadAction = () => {
    if (isAuthenticated || !onRequireAuth) {
      onOpenRecording();
    } else {
      onRequireAuth('signup', 'upload');
    }
  };

  const exportPreviewText = useMemo(() => {
    if (exportFmt === 'txt') {
      return `${activeQuote.speaker} [${activeQuote.time}]\n"${activeQuote.text}"`;
    }
    if (exportFmt === 'srt') {
      return `1\n00:00:${activeQuote.time.slice(3)},000 --> 00:00:34,000\n${activeQuote.speaker}: ${activeQuote.text}`;
    }
    if (exportFmt === 'doc') {
      return `${t('Dokumen Kompatibel Word (.doc)')}\n${t('Judul')}: ${t(example.title)}\n\n${activeQuote.speaker} (${activeQuote.time}):\n"${activeQuote.text}"`;
    }
    return JSON.stringify(
      {
        format: 'salinin-archive',
        version: 1,
        title: t(example.title),
        quotesCount: quoteItems.length,
        includesAudio: true,
      },
      null,
      2
    );
  }, [exportFmt, activeQuote, example.title, quoteItems.length]);

  const exportFilename =
    exportFmt === 'salinin'
      ? `salinin-proyek-${example.id}.salinin`
      : `salinin-kutipan-${example.id}.${exportFmt}`;

  const progressRatio = Math.min(1, Math.max(0, currentTime / Math.max(1, previewDuration)));

  return (
    <div
      id="contoh"
      className="relative mt-10 sm:mt-12 rounded-3xl p-2 sm:p-3 border border-[#E4E4E7]"
      style={{ backgroundColor: 'rgba(247, 247, 245, 0.92)' }}
    >
      <div className="rounded-2xl border border-[#E4E4E7] overflow-hidden bg-white">
        {/* Workbench Top Tab Bar */}
        <div className="px-4 sm:px-6 py-3 border-b border-[#E4E4E7] flex flex-wrap items-center justify-between gap-3 bg-[#FAFAFA]">
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label={t('Mode pratinjau Salinin')}>
            {(
              [
                ['preview', t('Pratinjau Transkrip')],
                ['upload', t('Unggah & Rekam')],
                ['export', t('Kutip & Ekspor')],
              ] as const
            ).map(([key, label]) => {
              const active = stageTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStageTab(key)}
                  className={`px-3 sm:px-3.5 py-2 rounded-full text-xs font-medium whitespace-nowrap transition-colors min-h-[44px] ${
                    active ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:bg-[#F4F4F5] hover:text-[#0F172A]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <span className="text-xs font-medium hidden sm:inline text-[#64748B]">
            {t('Contoh suara interaktif')}
          </span>
        </div>

        {/* Panel 1: Pratinjau Transkrip */}
        {stageTab === 'preview' && (
          <div className="p-4 sm:p-7 space-y-5 salinin-enter">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('Jenis contoh')}>
                {recordings.map((r) => {
                  const active = r.id === sampleId;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleSampleChange(r.id)}
                      className={`salinin-btn-motion px-3.5 py-1.5 rounded-full text-xs font-medium border min-h-[44px] ${
                        active
                          ? 'bg-white border-[#0F172A] text-[#0F172A]'
                          : 'bg-transparent border-[#E4E4E7] text-[#475569] hover:bg-[#F4F4F5]'
                      }`}
                    >
                      {t(r.category)}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs font-medium text-[#475569]">
                {t(example.title)} · {formatSeconds(previewDuration)}
              </p>
            </div>

            {/* 56-Bar Interactive Waveform Scrubber */}
            <div className="rounded-2xl border border-[#E4E4E7] p-4 sm:p-5 bg-[#FAFAFA]">
              <div className="flex flex-wrap items-center gap-3 sm:gap-4">
                <button
                  type="button"
                  onClick={() => setIsPlaying((prev) => !prev)}
                  aria-label={isPlaying ? t('Jeda pratinjau transkrip') : t('Putar pratinjau transkrip')}
                  className="salinin-btn-motion w-11 h-11 rounded-full shrink-0 inline-flex items-center justify-center bg-[#0F1B2D] text-white"
                >
                  {isPlaying ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4 ml-0.5" aria-hidden="true" />}
                </button>

                <div className="flex-1 min-w-[200px]">
                  <div
                    ref={waveformRef}
                    role="slider"
                    tabIndex={0}
                    aria-label={t('Posisi putar rekaman')}
                    aria-valuemin={0}
                    aria-valuemax={previewDuration}
                    aria-valuenow={Math.floor(currentTime)}
                    onClick={handleWaveformClick}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowRight') setCurrentTime((prev) => Math.min(previewDuration, prev + 3));
                      if (e.key === 'ArrowLeft') setCurrentTime((prev) => Math.max(0, prev - 3));
                    }}
                    className="flex items-center justify-between gap-[3px] h-14 cursor-pointer select-none"
                  >
                    {BAR_HEIGHTS.map((h, i) => {
                      const barRatio = i / (BAR_HEIGHTS.length - 1);
                      const played = barRatio <= progressRatio;
                      return (
                        <span
                          key={i}
                          className="rounded-full flex-1 transition-colors duration-150"
                          style={{
                            height: `${Math.round(h * 0.56)}px`,
                            backgroundColor: played ? barColor(barRatio) : 'rgba(15, 23, 42, 0.14)',
                          }}
                        />
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between text-xs mt-1.5 font-mono tabular-nums text-[#64748B]">
                    <span>{formatSeconds(currentTime)}</span>
                    <span className="hidden sm:inline font-sans">{t('Klik gelombang suara atau kalimat untuk melompat')}</span>
                    <span>{formatSeconds(previewDuration)}</span>
                  </div>
                </div>

                <div className="inline-flex items-center rounded-full border border-[#D4D4D8] bg-white p-0.5 shrink-0" role="group" aria-label={t('Kecepatan putar')}>
                  {([1, 1.25, 1.5] as const).map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      aria-pressed={speed === rate}
                      onClick={() => setSpeed(rate)}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors min-h-[32px] ${
                        speed === rate ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:bg-[#F4F4F5]'
                      }`}
                    >
                      {rate}x
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Synced Indonesian Sample Transcript */}
            <div className="divide-y divide-[#E4E4E7]" aria-live="polite">
              {previewSegments.map((seg, idx) => {
                const start = seg.seconds;
                const end = previewSegments[idx + 1]?.seconds ?? previewDuration;
                const active = currentTime >= start && currentTime < end && (isPlaying || currentTime > 0);
                return (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => {
                      setCurrentTime(start);
                      setIsPlaying(true);
                    }}
                    className={`w-full text-left py-3.5 px-3 sm:px-4 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-5 transition-colors hover:bg-[#FAFAFA] ${
                      active ? 'salinin-line-active' : 'salinin-line-idle'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 w-32 shrink-0">
                      <span className="text-xs font-mono tabular-nums text-[#64748B]">{seg.time}</span>
                      <span className="text-xs font-semibold text-[#0F766E]">{seg.speaker}</span>
                    </div>
                    <p lang="id" className="text-sm leading-relaxed text-[#0F172A]">
                      {seg.text}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-xs text-[#64748B]">
                {t('Sample language note')}
              </p>
              <button
                type="button"
                onClick={handleStudioAction}
                className="salinin-btn-motion inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F1B2D] hover:opacity-75 min-h-[44px]"
              >
                {isAuthenticated ? t('Edit naskah ini di Studio') : t('Daftar gratis untuk edit di Studio')}
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Panel 2: Unggah & Rekam */}
        {stageTab === 'upload' && (
          <div className="p-6 sm:p-10 salinin-enter">
            <div className="max-w-xl mx-auto text-center space-y-5 py-4">
              <div className="w-12 h-12 rounded-2xl mx-auto inline-flex items-center justify-center bg-[#0F1B2D]" aria-hidden="true">
                <svg width="24" height="24" viewBox="0 0 512 512">
                  <rect x="90.9" y="195.7" width="43.5" height="120.6" rx="21.8" fill="#14B8A6" />
                  <rect x="162.6" y="157.6" width="43.5" height="196.8" rx="21.8" fill="#14B8A6" />
                  <rect x="234.2" y="110.0" width="43.5" height="292.0" rx="21.8" fill="#0E9F6E" />
                  <rect x="305.9" y="168.7" width="43.5" height="174.6" rx="21.8" fill="#F59E0B" />
                  <rect x="377.6" y="208.4" width="43.5" height="95.2" rx="21.8" fill="#F59E0B" />
                </svg>
              </div>
              <div className="space-y-2">
                <h2 className="salinin-display text-2xl text-[#0F1B2D]">{t('Mulai dari rekamanmu sendiri')}</h2>
                <p className="text-sm leading-relaxed text-[#475569]">
                  {t('Pilih berkas MP3, WAV, M4A, atau WebM, atau rekam langsung dari mikrofon. Buat akun gratis untuk mencoba 3 menit pertama lengkap dengan pemisahan pembicara.')}
                </p>
              </div>

              <div className="rounded-2xl border border-dashed border-[#D4D4D8] p-6 sm:p-7 space-y-4 bg-[#FAFAFA]">
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={handleUploadAction}
                    className="salinin-btn-motion px-5 py-2.5 rounded-full text-sm font-medium bg-[#0F1B2D] text-white inline-flex items-center gap-2 min-h-[44px]"
                  >
                    <Upload className="size-4" aria-hidden="true" />
                    {isAuthenticated ? t('Pilih berkas audio') : t('Daftar & pilih audio')}
                  </button>
                  <button
                    type="button"
                    onClick={handleStudioAction}
                    className="salinin-btn-motion px-5 py-2.5 rounded-full text-sm font-medium border border-[#D4D4D8] bg-white hover:bg-[#F4F4F5] text-[#0F172A] inline-flex items-center gap-2 min-h-[44px]"
                  >
                    <Mic className="size-4" aria-hidden="true" />
                    {isAuthenticated ? t('Rekam di Studio') : t('Daftar & rekam suara')}
                  </button>
                </div>
                <p className="text-xs text-[#64748B]">
                  {t('MP3, WAV, M4A, WebM · Gratis 3 menit pertama · pemisahan pembicara otomatis')}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Panel 3: Kutip & Ekspor */}
        {stageTab === 'export' && (
          <div className="p-4 sm:p-7 salinin-enter">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 space-y-3">
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#0F766E]">
                  {t('Kutipan bukti pilihan')}
                </p>
                {quoteItems.map((q, idx) => {
                  const active = quoteIdx === idx;
                  return (
                    <button
                      key={`${q.speaker}-${q.time}`}
                      type="button"
                      onClick={() => setQuoteIdx(idx)}
                      className={`salinin-btn-motion w-full text-left p-4 rounded-xl border ${
                        active
                          ? 'bg-white border-[#0F172A] text-[#0F172A]'
                          : 'bg-transparent border-[#E4E4E7] text-[#475569] hover:bg-[#F4F4F5]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs mb-1.5 text-[#64748B]">
                        <span className={`font-semibold ${idx === 0 ? 'text-[#0F766E]' : 'text-[#B45309]'}`}>
                          {q.speaker} · {q.time}
                        </span>
                        <span>{idx === 0 ? t('Tersimpan') : t('Siap dikutip')}</span>
                      </div>
                      <p lang="id" className="text-sm leading-relaxed text-[#0F172A]">
                        "{q.text}"
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="lg:col-span-7 rounded-2xl border border-[#E4E4E7] overflow-hidden bg-[#FAFAFA]">
                <div className="px-4 py-3 border-b border-[#E4E4E7] flex flex-wrap items-center justify-between gap-2 bg-white">
                  <div className="inline-flex items-center gap-1" role="group" aria-label={t('Pilih format ekspor')}>
                    {(['txt', 'srt', 'doc', 'salinin'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        aria-pressed={exportFmt === fmt}
                        onClick={() => setExportFmt(fmt)}
                        className={`px-3 py-1 rounded-full text-xs font-medium transition-colors min-h-[32px] ${
                          exportFmt === fmt ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:bg-[#F4F4F5]'
                        }`}
                      >
                        {fmt === 'salinin' ? '.salinin' : `.${fmt.toUpperCase()}`}
                      </button>
                    ))}
                  </div>
                  <span className="text-xs font-mono text-[#64748B]">{exportFilename}</span>
                </div>
                <pre className="p-5 text-xs leading-relaxed font-mono overflow-x-auto whitespace-pre-wrap text-[#0F172A]">
                  {exportPreviewText}
                </pre>
                <div className="px-4 py-2.5 border-t border-[#E4E4E7] text-xs text-[#64748B]">
                  {t('Seluruh audio, naskah, dan kutipan dapat dicadangkan dalam satu arsip proyek .salinin.')}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
