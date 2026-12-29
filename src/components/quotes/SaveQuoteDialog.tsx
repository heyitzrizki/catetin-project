import { useEffect, useState } from 'react';
import { Clock, Mic, Plus, Quote, UserRound, X } from 'lucide-react';
import { t } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { formatSeconds } from '@/lib/transcript';
import type { QuoteDraftInput, QuoteTimestampPrecision } from '@/features/quotes/quote-types';

export interface SaveQuoteDialogProps {
  open: boolean;
  draft: QuoteDraftInput | null;
  existingTags?: string[];
  busy?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (payload: { annotation: string; tags: string[] }) => Promise<void> | void;
}

function precisionLabel(precision: QuoteTimestampPrecision): string {
  if (precision === 'word') return t('Stempel kata');
  if (precision === 'approximate') return t('Perkiraan waktu');
  return t('Waktu segmen');
}

function formatRange(startSeconds: number, endSeconds?: number): string {
  if (typeof endSeconds === 'number' && Number.isFinite(endSeconds) && endSeconds > startSeconds) {
    return `${formatSeconds(startSeconds)} - ${formatSeconds(endSeconds)}`;
  }
  return formatSeconds(startSeconds);
}

export function SaveQuoteDialog({
  open,
  draft,
  existingTags = [],
  busy = false,
  onOpenChange,
  onConfirm,
}: SaveQuoteDialogProps) {
  const [annotation, setAnnotation] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [tags, setTags] = useState<string[]>([]);

  useEffect(() => {
    if (open) {
      setAnnotation('');
      setTagInput('');
      setTags([]);
    }
  }, [open, draft?.recordingId, draft?.segmentId, draft?.quoteText]);

  const addTag = (raw: string) => {
    const cleaned = raw.trim().replace(/\s+/g, ' ');
    if (!cleaned) return;
    setTags(prev => {
      if (prev.some(item => item.toLocaleLowerCase('id') === cleaned.toLocaleLowerCase('id'))) {
        return prev;
      }
      return [...prev, cleaned];
    });
    setTagInput('');
  };

  const removeTag = (target: string) => {
    setTags(prev => prev.filter(item => item !== target));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || busy) return;
    const pendingTag = tagInput.trim().replace(/\s+/g, ' ');
    const finalTags =
      pendingTag && !tags.some(item => item.toLocaleLowerCase('id') === pendingTag.toLocaleLowerCase('id'))
        ? [...tags, pendingTag]
        : tags;
    await onConfirm({
      annotation: annotation.trim(),
      tags: finalTags,
    });
  };

  const suggestedTags = existingTags.filter(
    tag => !tags.some(selected => selected.toLocaleLowerCase('id') === tag.toLocaleLowerCase('id'))
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[#152B41]">
            <Quote className="size-4 text-[#172F49]" aria-hidden="true" />
            <span>{t('Simpan kutipan')}</span>
          </DialogTitle>
          <DialogDescription>
            {t('Periksa teks verbatim, lalu tambahkan catatan atau tag bila perlu.')}
          </DialogDescription>
        </DialogHeader>

        {draft && (
          <form onSubmit={e => { void handleSubmit(e); }} className="space-y-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-[#526171]">
                  {t('Kutipan verbatim')}
                </span>
                <span className="inline-flex items-center rounded border border-[#D5E3F0] bg-[#EFF4F9] px-2 py-0.5 text-[11px] font-medium text-[#172F49]">
                  {precisionLabel(draft.timestampPrecision)}
                </span>
              </div>
              <blockquote className="rounded-r-lg border-l-[3px] border-[#172F49] bg-[#F8FAFC] px-3.5 py-3 text-sm leading-relaxed text-[#152B41]">
                {`\u201C${draft.quoteText}\u201D`}
              </blockquote>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#526171]">
                <span className="inline-flex items-center gap-1.5">
                  <Mic className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{draft.recordingTitleSnapshot}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <UserRound className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{draft.speakerAliasSnapshot}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 tabular-nums font-medium text-[#172F49]">
                  <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{formatRange(draft.startSeconds, draft.endSeconds)}</span>
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="quote-annotation-input" className="block text-xs font-semibold text-[#152B41]">
                {t('Catatan saya (opsional)')}
              </label>
              <textarea
                id="quote-annotation-input"
                rows={3}
                value={annotation}
                onChange={e => setAnnotation(e.target.value)}
                placeholder={t('Tulis konteks atau catatan pribadimu terpisah dari kutipan asli…')}
                className="w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-sm text-[#152B41] placeholder:text-[#6B7A8A] focus-visible:outline-2 focus-visible:outline-[#172F49]"
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="quote-tag-input" className="block text-xs font-semibold text-[#152B41]">
                {t('Tag (opsional)')}
              </label>
              <div className="flex items-center gap-2">
                <Input
                  id="quote-tag-input"
                  type="text"
                  value={tagInput}
                  onChange={e => setTagInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      addTag(tagInput);
                    }
                  }}
                  placeholder={t('Tambah tag lalu tekan Enter…')}
                  className="min-h-[44px]"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => addTag(tagInput)}
                  disabled={!tagInput.trim()}
                  className="min-h-[44px] shrink-0"
                  aria-label={t('Tambah tag')}
                >
                  <Plus className="size-4" aria-hidden="true" />
                </Button>
              </div>

              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {tags.map(tag => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 rounded-md border border-[#D5E3F0] bg-[#EFF4F9] px-2.5 py-1 text-xs font-medium text-[#172F49]"
                    >
                      <span>{tag}</span>
                      <button
                        type="button"
                        onClick={() => removeTag(tag)}
                        aria-label={t('Hapus tag {tag}', { tag })}
                        className="rounded p-0.5 hover:bg-[#D5E3F0]"
                      >
                        <X className="size-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {suggestedTags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[11px] text-[#526171]">{t('Tag yang ada:')}</span>
                  {suggestedTags.slice(0, 8).map(tag => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => addTag(tag)}
                      className="rounded-md border border-[var(--border)] bg-white px-2 py-0.5 text-[11px] text-[#526171] hover:border-[#172F49] hover:text-[#172F49]"
                    >
                      + {tag}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <DialogFooter className="gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={busy}
                className="min-h-[44px]"
              >
                {t('Batal')}
              </Button>
              <Button
                type="submit"
                disabled={busy}
                className="min-h-[44px] bg-[#172F49] text-white hover:bg-[#102236]"
              >
                {t('Simpan kutipan')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
