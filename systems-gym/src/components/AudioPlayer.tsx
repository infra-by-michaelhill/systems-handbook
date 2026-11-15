import { useEffect } from "react";
import { useAudioPlayer } from "../lib/hooks/useAudioPlayer";

interface AudioPlayerProps {
  src?: string;
  title: string;
  initialPosition?: number;
  onPositionChange: (seconds: number) => void;
  onPlay: () => void;
}

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const minutes = Math.floor(seconds / 60);
  const remaining = Math.floor(seconds % 60);
  return `${minutes}:${remaining.toString().padStart(2, "0")}`;
}

export function AudioPlayer({
  src,
  title,
  initialPosition,
  onPositionChange,
  onPlay,
}: AudioPlayerProps) {
  const player = useAudioPlayer({
    src,
    initialPosition,
    onPositionChange,
    onPlay,
  });

  useEffect(() => {
    player.clearError();
  }, [src]);

  if (!src) {
    return (
      <div className="rounded-2xl border border-amber-900/50 bg-amber-950/30 p-4 text-sm leading-6 text-amber-100">
        Audio is not available for this lesson yet. The script below is still the full study source.
      </div>
    );
  }

  if (player.hasError) {
    return (
      <div className="rounded-2xl border border-amber-900/50 bg-amber-950/30 p-4 text-sm leading-6 text-amber-100">
        Audio for <span className="font-medium">{title}</span> could not be loaded. The lesson script is still available below.
      </div>
    );
  }

  return (
    <section className="space-y-3 rounded-3xl border border-slate-800 bg-slate-900/80 p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.18em] text-sky-400">Audio</p>
          <h2 className="mt-1 text-base font-semibold text-white">{title}</h2>
        </div>
        <button
          type="button"
          onClick={player.selectNextRate}
          className="rounded-full border border-slate-700 px-3 py-1.5 text-sm text-slate-200 transition hover:border-sky-500 hover:text-sky-300"
        >
          {player.playbackRate}x
        </button>
      </div>

      <audio
        ref={player.bindAudio}
        src={src}
        preload="metadata"
        onLoadedMetadata={player.onLoadedMetadata}
        onTimeUpdate={player.onTimeUpdate}
        onPlay={player.onPlay}
        onPause={player.onPause}
        onEnded={player.onEnded}
        onError={player.onError}
        className="hidden"
      />

      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={player.isPlaying ? player.pause : player.play}
            className="rounded-2xl bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            {player.isPlaying ? "Pause" : "Play"}
          </button>
          <div className="text-sm text-slate-400">
            {formatTime(player.currentTime)} / {formatTime(player.duration)}
          </div>
        </div>

        <input
          type="range"
          min={0}
          max={player.duration || 0}
          step={1}
          value={Math.min(player.currentTime, player.duration || player.currentTime)}
          onChange={(event) => player.seek(Number(event.target.value))}
          className="w-full accent-sky-500"
        />
      </div>
    </section>
  );
}
