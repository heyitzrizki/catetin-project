import { t } from '@/lib/i18n';
import { AlignLeft, Cloud, Download, Copy, List } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ExportActions } from '@/components/ui/export-menu';
import type { DialogSegment } from '@/lib/transcript';
import type { TranscriptionUiSnapshot } from '@/features/transcription/job-controller';

interface Props extends ExportActions {
  viewMode: 'naskah' | 'waktu';
  onChangeViewMode: (value: 'naskah' | 'waktu') => void;
  segments: DialogSegment[];
  speakerNames: Record<string, string>;
  activeSpeakerFilter: string | null;
  onSelectSpeakerFilter: (speaker: string | null) => void;
  onOpenPricing?: () => void;
  onOpenWhisperDrawer?: () => void;
  selectedModel?: string;
  canTranscribe?: boolean;
  snapshot?: TranscriptionUiSnapshot;
  isBackgroundJob?: boolean;
  jobRecordingTitle?: string;
  resumableChunks?: number;
  onTranscribe?: () => void;
  onResume?: () => void;
  onStartFresh?: () => void;
  onDiscardCheckpoint?: () => void;
  onCancel?: () => void;
  exportLocked?: boolean;
}

export function ContextualUtilityPanel({
  viewMode,
  onChangeViewMode,
  segments,
  speakerNames,
  activeSpeakerFilter,
  onSelectSpeakerFilter,
  onOpenPricing,
  onExportTxt,
  onExportWord,
  onExportSrt,
  onCopyAll,
  exportLocked = false,
}: Props) {
  const speakers = [...new Set(segments.map(s => s.speaker))];
  const exportDisabled = !segments.length || exportLocked;

  return <div className="utility-panel">
    <section><h2 className="utility-heading">{t("Tampilan naskah")}</h2><Tabs value={viewMode} onValueChange={value => onChangeViewMode(value as Props['viewMode'])}><TabsList className="view-switch" aria-label={t("Tampilan naskah")}><TabsTrigger value="naskah"><AlignLeft aria-hidden="true" className="size-3.5" />{t("Naskah")}</TabsTrigger><TabsTrigger value="waktu"><List aria-hidden="true" className="size-3.5" />{t("Waktu")}</TabsTrigger></TabsList></Tabs></section>
    <section><div className="utility-heading-row"><h2 className="utility-heading">{t("Pembicara")}</h2><span>{speakers.length}</span></div><div className="speaker-filters"><button aria-pressed={activeSpeakerFilter === null} onClick={() => onSelectSpeakerFilter(null)}><span>{t("Semua pembicara")}</span><span>{segments.length}</span></button>{speakers.map((speaker, index) => <button aria-pressed={activeSpeakerFilter === speaker} key={speaker} onClick={() => onSelectSpeakerFilter(activeSpeakerFilter === speaker ? null : speaker)}><span className="speaker-initial" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span><span className="speaker-filter-name">{speakerNames[speaker] || speaker}</span><span>{segments.filter(s => s.speaker === speaker).length}</span></button>)}</div></section>
    <section><h2 className="utility-heading">{t("Bawa naskah Anda")}</h2>{exportLocked && <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5 mb-2" role="note">{t("Ekspor terkunci pada pratinjau gratis. Buka transkrip penuh dengan top-up Coba Rp10.000.")}</p>}<div className="export-list"><button disabled={exportDisabled} onClick={onExportTxt}><Download aria-hidden="true" /><span>{t("Teks polos")}</span><span>.txt</span></button><button disabled={exportDisabled} onClick={onExportWord}><Download aria-hidden="true" /><span>{t("Dokumen Word")}</span><span>.doc</span></button><button disabled={exportDisabled} onClick={onExportSrt}><Download aria-hidden="true" /><span>{t("Subtitle")}</span><span>.srt</span></button><button disabled={exportDisabled} onClick={onCopyAll}><Copy aria-hidden="true" /><span>{t("Salin naskah")}</span></button></div></section>
    <section className="experimental-settings"><h2 className="utility-heading">{t("Transkripsi cloud")}</h2><div className="transcription-status mt-2 space-y-2.5" role="status"><div className="flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#172f49]"><Cloud className="size-3.5" aria-hidden="true" />{t("Segera dibuka")}</span></div><p className="text-xs text-muted-foreground leading-relaxed">{t("Transkripsi otomatis di server pemrosesan audio terenkripsi dengan pemisahan pembicara sedang disiapkan. Saat ini Anda dapat memutar rekaman, menambah segmen, menyunting naskah, dan mengekspor hasilnya.")}</p>{onOpenPricing ? <Button size="sm" variant="outline" className="min-h-[44px] w-full" onClick={onOpenPricing}>{t("Lihat paket & privasi")}</Button> : <a href="#pricing" className="inline-flex items-center justify-center min-h-[44px] w-full rounded-md border border-[var(--border)] bg-white px-3 text-xs font-medium text-[#172f49] hover:bg-[var(--accent)] transition-colors">{t("Lihat paket & privasi")}</a>}</div></section>
  </div>;
}
