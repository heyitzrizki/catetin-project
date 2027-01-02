import { t } from '@/lib/i18n';
import { Play, Pause, RotateCcw, Headphones, SkipBack, SkipForward, LocateFixed } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatSeconds } from '@/lib/transcript';

interface Props {
  currentTime: number;
  durationSec: number;
  isPlaying: boolean;
  playbackSpeed: number;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onReset: () => void;
  onChangeSpeed: (speed: number) => void;
  isDemo: boolean;
  isLoading: boolean;
  onSkip?: (deltaSec: number) => void;
  followPlayback?: boolean;
  onToggleFollowPlayback?: () => void;
  waveformPeaks?: number[] | null;
}

export function AudioDock({
  currentTime,
  durationSec,
  isPlaying,
  playbackSpeed,
  onTogglePlay,
  onSeek,
  onReset,
  onChangeSpeed,
  isDemo,
  isLoading,
  onSkip,
  followPlayback = false,
  onToggleFollowPlayback,
  waveformPeaks = null,
}: Props) {
  const progressRatio = durationSec > 0 ? Math.max(0, Math.min(1, currentTime / durationSec)) : 0;
  const hasRealWaveform = Boolean(waveformPeaks && waveformPeaks.length > 0);

  return (
    <section className="audio-dock" aria-label={isDemo ? t("Simulasi waktu contoh") : t("Pemutar rekaman")}>
      <div className="audio-dock-inner">
        <div className="transport-main">
          {onSkip && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="transport-skip-btn min-h-[44px] min-w-[44px]"
              onClick={() => onSkip(-5)}
              disabled={isLoading || !durationSec}
              aria-label={t("Mundur 5 detik")}
              title={t("Mundur 5 detik")}
            >
              <SkipBack className="size-4" aria-hidden="true" />
            </Button>
          )}
          <Button
            type="button"
            size="icon"
            onClick={onTogglePlay}
            disabled={isLoading || !durationSec}
            aria-label={isPlaying ? t("Jeda") : isDemo ? t("Jalankan simulasi waktu") : t("Putar rekaman")}
          >
            {isPlaying ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          </Button>
          {onSkip && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="transport-skip-btn min-h-[44px] min-w-[44px]"
              onClick={() => onSkip(5)}
              disabled={isLoading || !durationSec}
              aria-label={t("Maju 5 detik")}
              title={t("Maju 5 detik")}
            >
              <SkipForward className="size-4" aria-hidden="true" />
            </Button>
          )}
          <div className="transport-time tabular-nums">
            <span>{formatSeconds(currentTime)}</span>
            <span> / {formatSeconds(durationSec)}</span>
          </div>
        </div>

        <div className={`transport-timeline ${hasRealWaveform ? 'has-real-waveform' : ''}`}>
          <label htmlFor="audio-position" className="sr-only">{t("Posisi waktu rekaman")}</label>
          {hasRealWaveform && waveformPeaks && (
            <svg
              className="real-waveform-svg"
              viewBox={`0 0 ${waveformPeaks.length * 4} 32`}
              preserveAspectRatio="none"
              aria-hidden="true"
              data-testid="real-audio-waveform"
            >
              {waveformPeaks.map((peak, index) => {
                const barHeight = Math.max(2, Math.round(peak * 28));
                const y = Math.round((32 - barHeight) / 2);
                const played = index / waveformPeaks.length <= progressRatio;
                return (
                  <rect
                    key={index}
                    x={index * 4 + 1}
                    y={y}
                    width={2.5}
                    height={barHeight}
                    rx={1.25}
                    fill={played ? '#0D9488' : '#D4D4D8'}
                  />
                );
              })}
            </svg>
          )}
          <input
            id="audio-position"
            type="range"
            min={0}
            max={durationSec || 1}
            step={1}
            value={Math.min(currentTime, durationSec)}
            disabled={isLoading || !durationSec}
            onChange={event => onSeek(Number(event.target.value))}
            aria-valuetext={formatSeconds(currentTime)}
            style={{ '--progress': `${progressRatio * 100}%` } as React.CSSProperties}
          />
        </div>

        <div className="transport-options">
          {onToggleFollowPlayback && (
            <Button
              type="button"
              size="sm"
              variant={followPlayback ? 'secondary' : 'ghost'}
              aria-pressed={Boolean(followPlayback)}
              onClick={onToggleFollowPlayback}
              className="transport-follow-btn min-h-[44px] px-2.5 text-xs gap-1.5"
              title={t("Ikuti audio")}
            >
              <LocateFixed className="size-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">{t("Ikuti audio")}</span>
            </Button>
          )}
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="transport-reset-btn min-h-[44px] min-w-[44px]"
            aria-label={t("Kembali ke awal")}
            onClick={onReset}
            disabled={isLoading}
          >
            <RotateCcw aria-hidden="true" />
          </Button>
          <label className="speed-select">
            <span className="sr-only">{t("Kecepatan pemutaran")}</span>
            <select value={playbackSpeed} onChange={event => onChangeSpeed(Number(event.target.value))}>
              <option value={0.75}>0.75×</option>
              <option value={1}>1×</option>
              <option value={1.25}>1.25×</option>
              <option value={1.5}>1.5×</option>
              <option value={2}>2×</option>
            </select>
          </label>
          <span className="transport-caption">
            <Headphones className="size-3.5" aria-hidden="true" />
            {isLoading ? t("Membuka audio…") : isDemo ? t("Simulasi, tanpa audio") : t("Audio siap")}
          </span>
        </div>
      </div>
    </section>
  );
}
