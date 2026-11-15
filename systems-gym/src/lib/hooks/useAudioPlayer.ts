import { useEffect, useMemo, useRef, useState } from "react";

interface UseAudioPlayerOptions {
  src?: string;
  initialPosition?: number;
  onPositionChange?: (seconds: number) => void;
  onPlay?: () => void;
}

const SPEEDS = [0.8, 1, 1.25, 1.5, 1.75, 2];

export function useAudioPlayer({
  src,
  initialPosition = 0,
  onPositionChange,
  onPlay,
}: UseAudioPlayerOptions) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [currentTime, setCurrentTime] = useState(initialPosition);
  const [duration, setDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setCurrentTime(initialPosition);
    if (audioRef.current && Number.isFinite(initialPosition)) {
      audioRef.current.currentTime = initialPosition;
    }
  }, [initialPosition, src]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  const bindAudio = (node: HTMLAudioElement | null) => {
    audioRef.current = node;
    if (node) {
      node.playbackRate = playbackRate;
      if (initialPosition > 0) {
        node.currentTime = initialPosition;
      }
    }
  };

  const selectNextRate = () => {
    const index = SPEEDS.indexOf(playbackRate);
    setPlaybackRate(SPEEDS[(index + 1) % SPEEDS.length]);
  };

  const controls = useMemo(
    () => ({
      bindAudio,
      play() {
        if (!audioRef.current) {
          return;
        }
        void audioRef.current.play();
      },
      pause() {
        audioRef.current?.pause();
      },
      seek(seconds: number) {
        if (!audioRef.current) {
          return;
        }
        audioRef.current.currentTime = seconds;
        setCurrentTime(seconds);
        onPositionChange?.(seconds);
      },
      setPlaybackRate,
      selectNextRate,
      onLoadedMetadata() {
        if (!audioRef.current) {
          return;
        }
        setDuration(audioRef.current.duration || 0);
      },
      onTimeUpdate() {
        if (!audioRef.current) {
          return;
        }
        const next = audioRef.current.currentTime;
        setCurrentTime(next);
        onPositionChange?.(next);
      },
      onPlay() {
        setIsPlaying(true);
        onPlay?.();
      },
      onPause() {
        setIsPlaying(false);
      },
      onEnded() {
        setIsPlaying(false);
      },
      onError() {
        setHasError(true);
        setIsPlaying(false);
      },
      clearError() {
        setHasError(false);
      },
    }),
    [initialPosition, onPlay, onPositionChange, playbackRate],
  );

  return {
    audioRef,
    playbackRate,
    currentTime,
    duration,
    isPlaying,
    hasError,
    speeds: SPEEDS,
    ...controls,
  };
}
