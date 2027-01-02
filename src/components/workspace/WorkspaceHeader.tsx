import { useState } from 'react';
import { t } from '@/lib/i18n';
import * as Dropdown from '@radix-ui/react-dropdown-menu';
import {
  ChevronDown,
  Check,
  Cloud,
  FileAudio,
  Folder,
  Keyboard,
  Loader2,
  Redo2,
  Search,
  Undo2,
  Upload,
  SlidersHorizontal,
  Tag,
  AlertCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ExportMenu, type ExportActions } from '@/components/ui/export-menu';
import { formatSeconds, type Recording } from '@/lib/transcript';

export interface WorkspaceCloudBadge {
  tone: 'processing' | 'preview' | 'ready' | 'failed';
  label: string;
}

export type WorkspaceSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

interface WorkspaceHeaderProps extends ExportActions {
  activeSample: Recording;
  availableRecordings: Recording[];
  onSelectSample: (key: string) => void;
  onUploadClick: () => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onOpenTools: () => void;
  isCustom: boolean;
  canExport: boolean;
  folderName?: string | null;
  tags?: string[];
  onOpenFolderModal?: () => void;
  onOpenTagsModal?: () => void;
  exportLocked?: boolean;
  cloudStatusBadge?: WorkspaceCloudBadge | null;
  onOpenCloudStart?: () => void;
  showPrimaryTranscribeCta?: boolean;
  durationSec?: number;
  speakerCount?: number;
  saveStatus?: WorkspaceSaveStatus;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onOpenShortcutsHelp?: () => void;
}

export function WorkspaceHeader({
  activeSample,
  availableRecordings,
  onSelectSample,
  onUploadClick,
  searchQuery,
  onSearchChange,
  onOpenTools,
  isCustom,
  canExport,
  folderName,
  tags = [],
  onOpenFolderModal,
  onOpenTagsModal,
  exportLocked = false,
  cloudStatusBadge = null,
  onOpenCloudStart,
  showPrimaryTranscribeCta = false,
  durationSec,
  speakerCount,
  saveStatus = 'idle',
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onOpenShortcutsHelp,
  ...exports
}: WorkspaceHeaderProps) {
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const badgeToneClass = cloudStatusBadge
    ? cloudStatusBadge.tone === 'ready'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : cloudStatusBadge.tone === 'failed'
        ? 'bg-rose-50 text-rose-800 border-rose-200'
        : cloudStatusBadge.tone === 'preview'
          ? 'bg-amber-50 text-amber-900 border-amber-200'
          : 'bg-teal-50 text-[#0F766E] border-teal-200'
    : '';

  const effectiveDuration = typeof durationSec === 'number' ? durationSec : activeSample.durationSec;
  const showMetaLine = (effectiveDuration > 0) || (typeof speakerCount === 'number' && speakerCount > 0);

  return (
    <header className="workspace-toolbar">
      <div className="workspace-file-row">
        <div className="file-heading">
          <span className="file-icon"><FileAudio aria-hidden="true" /></span>
          <div className="file-heading-copy min-w-0">
            <div className="file-title-group flex-wrap">
              <h1 title={activeSample.filename}>{t(activeSample.title)}</h1>
              <span className="document-badge">{isCustom ? t('Rekaman saya') : t('Contoh naskah')}</span>
              {cloudStatusBadge && (
                <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${badgeToneClass}`}>
                  {cloudStatusBadge.label}
                </span>
              )}
              {saveStatus === 'saving' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-600" role="status" aria-live="polite">
                  <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                  <span>{t('Menyimpan…')}</span>
                </span>
              )}
              {saveStatus === 'saved' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800" role="status" aria-live="polite">
                  <Check className="size-3" aria-hidden="true" />
                  <span>{t('Tersimpan')}</span>
                </span>
              )}
              {saveStatus === 'error' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-800" role="alert">
                  <AlertCircle className="size-3" aria-hidden="true" />
                  <span>{t('Gagal disimpan')}</span>
                </span>
              )}
            </div>
            {showMetaLine && (
              <p className="mt-0.5 text-[11px] font-medium text-stone-600 tabular-nums">
                {effectiveDuration > 0 ? formatSeconds(effectiveDuration) : ''}
                {effectiveDuration > 0 && typeof speakerCount === 'number' && speakerCount > 0 ? ' · ' : ''}
                {typeof speakerCount === 'number' && speakerCount > 0 ? `${speakerCount} ${t('pembicara')}` : ''}
              </p>
            )}
            {isCustom && (
              <div className="flex items-center gap-1.5 flex-wrap mt-1">
                {folderName ? (
                  <button
                    type="button"
                    onClick={onOpenFolderModal}
                    className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-[var(--muted)] text-[var(--foreground)] hover:bg-[var(--accent)] border border-[var(--border)] transition-colors min-h-[26px]"
                    title={t('Pindahkan ke folder')}
                  >
                    <Folder className="size-3 text-[var(--primary)]" aria-hidden="true" />
                    <span>{folderName}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenFolderModal}
                    className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--primary)] border border-dashed border-[var(--border)] transition-colors min-h-[26px]"
                    title={t('Pindahkan ke folder')}
                  >
                    <Folder className="size-3" aria-hidden="true" />
                    <span>+ {t('Folder')}</span>
                  </button>
                )}
                {tags.map(tg => (
                  <button
                    key={tg}
                    type="button"
                    onClick={onOpenTagsModal}
                    className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--accent)] text-[var(--primary)] font-medium border border-[var(--border)] hover:bg-[var(--card)] transition-colors min-h-[24px]"
                  >
                    #{tg}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={onOpenTagsModal}
                  className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded text-[var(--muted-foreground)] hover:text-[var(--primary)] hover:underline min-h-[24px]"
                >
                  <Tag className="size-2.5" aria-hidden="true" />
                  <span>{tags.length === 0 ? `+ ${t('Atur tag')}` : `+ ${t('Tag')}`}</span>
                </button>
              </div>
            )}
          </div>
        </div>
        <div className={`workspace-search ${mobileSearchOpen ? 'is-mobile-open' : 'is-mobile-collapsed'}`}>
          <Search className="size-4" aria-hidden="true" />
          <Input id="transcript-search" type="search" aria-label={t('Cari dalam naskah')} placeholder={t('Cari dalam naskah…')} value={searchQuery} onChange={event => onSearchChange(event.target.value)} />
        </div>
        <div className="file-actions">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="md:hidden min-h-[44px] min-w-[44px]"
            aria-expanded={mobileSearchOpen}
            aria-controls="transcript-search"
            aria-label={t('Cari dalam naskah')}
            title={t('Cari dalam naskah')}
            onClick={() => setMobileSearchOpen(prev => !prev)}
          >
            <Search className="size-4" aria-hidden="true" />
          </Button>
          {(onUndo || onRedo) && (
            <div className="inline-flex items-center gap-1" role="group" aria-label={t('Riwayat edit')}>
              {onUndo && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="min-h-[44px] min-w-[44px]"
                  disabled={!canUndo}
                  onClick={onUndo}
                  aria-label={t('Urungkan')}
                  title={t('Urungkan')}
                >
                  <Undo2 className="size-4" aria-hidden="true" />
                </Button>
              )}
              {onRedo && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="min-h-[44px] min-w-[44px]"
                  disabled={!canRedo}
                  onClick={onRedo}
                  aria-label={t('Ulangi')}
                  title={t('Ulangi')}
                >
                  <Redo2 className="size-4" aria-hidden="true" />
                </Button>
              )}
            </div>
          )}
          {onOpenShortcutsHelp && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="inline-flex min-h-[44px] min-w-[44px]"
              onClick={onOpenShortcutsHelp}
              aria-label={t('Pintasan keyboard')}
              title={t('Pintasan keyboard')}
            >
              <Keyboard className="size-4" aria-hidden="true" />
            </Button>
          )}
          {showPrimaryTranscribeCta && onOpenCloudStart && (
            <Button className="min-h-[44px] bg-[#172f49] text-white hover:bg-[#102236]" onClick={onOpenCloudStart}>
              <Cloud className="size-4" aria-hidden="true" />
              <span>{t('Transkripsikan')}</span>
            </Button>
          )}
          <Button variant={showPrimaryTranscribeCta ? 'outline' : 'default'} className="toolbar-upload-btn min-h-[44px]" onClick={onUploadClick}><Upload aria-hidden="true" /><span>{t('Pilih audio')}</span></Button>
          <ExportMenu {...exports} disabled={!canExport || exportLocked} />
        </div>
      </div>
      <div className="workspace-command-row flex-wrap gap-2">
        <Dropdown.Root>
          <Dropdown.Trigger asChild>
            <Button variant="ghost" className="sample-switcher min-h-[44px]">{t('Ganti naskah')} <ChevronDown aria-hidden="true" /></Button>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <Dropdown.Content className="menu-content" align="start" sideOffset={8} collisionPadding={16}>
              <Dropdown.Label className="menu-label">{t('Naskah dalam sesi ini')}</Dropdown.Label>
              {availableRecordings.map(item => (
                <Dropdown.Item className="menu-item" key={item.id} onSelect={() => onSelectSample(item.id)}>
                  <FileAudio aria-hidden="true" />
                  <span className="truncate">{t(item.title)}</span>
                  {activeSample.id === item.id && <Check className="ml-auto" aria-hidden="true" />}
                </Dropdown.Item>
              ))}
            </Dropdown.Content>
          </Dropdown.Portal>
        </Dropdown.Root>
        <div className="flex items-center gap-2 ml-auto">
          {showPrimaryTranscribeCta && onOpenCloudStart && (
            <Button className="md:hidden min-h-[44px] bg-[#172f49] text-white hover:bg-[#102236]" onClick={onOpenCloudStart}>
              <Cloud className="size-4" aria-hidden="true" />
              <span>{t('Transkripsikan')}</span>
            </Button>
          )}
          <Button variant="outline" className="mobile-tools min-h-[44px]" onClick={onOpenTools}><SlidersHorizontal aria-hidden="true" /><span>{t('Alat naskah')}</span></Button>
        </div>
      </div>
    </header>
  );
}
