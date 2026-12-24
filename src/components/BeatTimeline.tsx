import React, { useRef } from 'react';
import type { TrailerProject } from '../types/trailer';
import {
  beatsToSeconds,
  getTotalDurationSec,
  getTotalFrames,
  recalculateSceneStartBeats,
} from '../engine/timeline';

interface BeatTimelineProps {
  project: TrailerProject;
  currentFrame: number;
  selectedSceneIndex: number;
  onSeekFrame: (frame: number) => void;
  onSelectScene: (index: number) => void;
}

export const BeatTimeline: React.FC<BeatTimelineProps> = ({
  project,
  currentFrame,
  selectedSceneIndex,
  onSeekFrame,
  onSelectScene,
}) => {
  const trackAreaRef = useRef<HTMLDivElement | null>(null);
  const isDraggingRef = useRef(false);

  const normalizedScenes = recalculateSceneStartBeats(project.scenes, project.format.bpm);
  const totalSec = getTotalDurationSec(normalizedScenes, project.format.bpm);
  const totalFrames = getTotalFrames(normalizedScenes, project.format.bpm, project.format.fps);
  const playheadPct = totalFrames > 1 ? (currentFrame / (totalFrames - 1)) * 100 : 0;

  const scrubFromPointer = (clientX: number) => {
    const el = trackAreaRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const nextFrame = Math.round(ratio * (totalFrames - 1));
    onSeekFrame(nextFrame);
  };

  const stepSec = totalSec > 40 ? 5 : 3;
  const secondMarkers: number[] = [];
  for (let s = 0; s <= Math.floor(totalSec); s += stepSec) {
    secondMarkers.push(s);
  }

  const hasUnifiedVo = Boolean(
    project.unifiedVoiceoverUrl || project.unifiedVoiceoverWavBase64
  );

  return (
    <section
      aria-label="Word-synced multi-track film timeline"
      className="h-[162px] shrink-0 border-t border-[#1E2533] bg-[#0D1017] flex flex-col select-none"
    >
      <div className="flex-1 flex min-h-0">
        {/* Left Track Headers */}
        <div className="w-[126px] shrink-0 border-r border-[#1E2533] bg-[#11151E] flex flex-col text-[11px] font-medium text-slate-400">
          <div className="h-6 px-3 flex items-center border-b border-[#1E2533] font-mono text-[10px] text-slate-500 tabular-nums">
            {totalSec.toFixed(1)}S · {project.format.bpm}BPM
          </div>
          <div className="h-13 px-3 flex items-center border-b border-[#1E2533] text-slate-200">
            Scenes ({normalizedScenes.length})
          </div>
          <div className="h-9 px-3 flex items-center border-b border-[#1E2533]">
            Foley & Cuts
          </div>
          <div className="flex-1 px-3 flex items-center">
            Word-Sync VO
          </div>
        </div>

        {/* Right Interactive Scrubbing Canvas */}
        <div
          ref={trackAreaRef}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            isDraggingRef.current = true;
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            scrubFromPointer(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!isDraggingRef.current) return;
            scrubFromPointer(e.clientX);
          }}
          onPointerUp={() => {
            isDraggingRef.current = false;
          }}
          className="relative flex-1 min-w-0 flex flex-col cursor-ew-resize overflow-hidden"
        >
          {/* Time Ruler */}
          <div
            onClick={(e) => scrubFromPointer(e.clientX)}
            className="relative h-6 border-b border-[#1E2533] bg-[#0B0E14]"
          >
            {secondMarkers.map((sec) => {
              const leftPct = (sec / Math.max(1, totalSec)) * 100;
              return (
                <div
                  key={sec}
                  style={{ left: `${leftPct}%` }}
                  className="absolute top-0 bottom-0 flex items-center"
                >
                  <div className="h-2 w-px bg-slate-700 self-end" />
                  <span className="text-[10px] font-mono tabular-nums text-slate-500 ml-1 -mt-0.5">
                    {sec}s
                  </span>
                </div>
              );
            })}
          </div>

          {/* Track 1: Duration-Proportional Director Scene Blocks */}
          <div className="h-13 border-b border-[#1E2533] px-0.5 py-1 flex items-stretch gap-1">
            {normalizedScenes.map((scene, idx) => {
              const durSec = scene.durationSec ?? beatsToSeconds(scene.durationBeats, project.format.bpm);
              const widthPct = (durSec / Math.max(1, totalSec)) * 100;
              const isSelected = idx === selectedSceneIndex;
              return (
                <button
                  key={scene.id}
                  type="button"
                  style={{ width: `${widthPct}%` }}
                  onClick={() => {
                    onSelectScene(idx);
                    const startSec = scene.startTimeSec ?? 0;
                    const heroOffsetSec = Math.min(1.1, durSec * 0.42);
                    const targetFrame = Math.min(
                      totalFrames - 1,
                      Math.round((startSec + heroOffsetSec) * project.format.fps)
                    );
                    onSeekFrame(targetFrame);
                  }}
                  className={`h-full rounded-md px-2 text-left overflow-hidden border transition-colors cursor-pointer flex flex-col justify-center ${
                    isSelected
                      ? 'bg-blue-600/25 border-blue-500 text-slate-100'
                      : 'bg-[#151B26] border-[#252E40] text-slate-300 hover:border-slate-500'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[10px] font-mono text-slate-400 tabular-nums">
                    <span className="truncate">
                      {String(idx + 1).padStart(2, '0')} · {durSec.toFixed(1)}s
                    </span>
                  </div>
                  <div className="text-xs font-medium truncate text-slate-100">
                    {scene.kineticText.headline}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Track 2: Psychoacoustic Foley Cues (Dual-Lane Staggered) */}
          <div className="relative h-9 border-b border-[#1E2533] bg-[#0B0E14]/60 overflow-hidden">
            {(() => {
              const allCues = normalizedScenes
                .flatMap((scene) => {
                  const sStart = scene.startTimeSec ?? beatsToSeconds(scene.startBeat, project.format.bpm);
                  return scene.sfxTriggers.map((trig, tIdx) => ({
                    key: `${scene.id}-sfx-${tIdx}`,
                    type: trig.type,
                    absSec: Math.max(
                      0,
                      sStart +
                        beatsToSeconds(trig.beatOffset, project.format.bpm) +
                        (trig.offsetMs ?? 0) / 1000
                    ),
                  }));
                })
                .sort((a, b) => a.absSec - b.absSec);

              interface PlacedCue {
                key: string;
                label: string;
                absSec: number;
                lane: 0 | 1;
                extra: number;
              }

              const placed: PlacedCue[] = [];
              const lastLane: [PlacedCue | null, PlacedCue | null] = [null, null];

              for (const cue of allCues) {
                const g0 = lastLane[0] ? cue.absSec - lastLane[0].absSec : 999;
                const g1 = lastLane[1] ? cue.absSec - lastLane[1].absSec : 999;
                const lane: 0 | 1 = g0 >= g1 ? 0 : 1;
                const bestGap = lane === 0 ? g0 : g1;
                const prev = lastLane[lane];

                if (prev && bestGap < 1.4) {
                  prev.extra += 1;
                } else {
                  const item: PlacedCue = {
                    key: cue.key,
                    label: cue.type.replace('_', ' '),
                    absSec: cue.absSec,
                    lane,
                    extra: 0,
                  };
                  placed.push(item);
                  lastLane[lane] = item;
                }
              }

              return placed.map((badge) => {
                const leftPct = (badge.absSec / Math.max(1, totalSec)) * 100;
                const alignClass =
                  leftPct < 3
                    ? 'translate-x-0'
                    : leftPct > 96
                      ? '-translate-x-full'
                      : '-translate-x-1/2';

                return (
                  <div
                    key={badge.key}
                    style={{ left: `${leftPct}%` }}
                    className={`absolute ${
                      badge.lane === 1 ? 'bottom-0.5' : 'top-0.5'
                    } ${alignClass} px-1.5 py-[1px] rounded bg-amber-500/15 border border-amber-500/40 text-[9px] leading-tight font-mono text-amber-300 whitespace-nowrap pointer-events-none`}
                  >
                    {badge.label}
                    {badge.extra > 0 ? ` +${badge.extra}` : ''}
                  </div>
                );
              });
            })()}
          </div>

          {/* Track 3: Unified Inverted Word-Synced Voiceover Track */}
          <div className="flex-1 px-0.5 py-1 flex items-stretch gap-1">
            {normalizedScenes.map((scene) => {
              const durSec = scene.durationSec ?? beatsToSeconds(scene.durationBeats, project.format.bpm);
              const widthPct = (durSec / Math.max(1, totalSec)) * 100;
              const hasClip = hasUnifiedVo || Boolean(project.voiceoverClips[scene.id]?.wavBase64);
              return (
                <div
                  key={`vo-${scene.id}`}
                  style={{ width: `${widthPct}%` }}
                  className={`rounded px-2 flex items-center overflow-hidden border text-[11px] ${
                    hasClip
                      ? 'bg-emerald-600/15 border-emerald-500/40 text-emerald-200'
                      : 'bg-[#121722] border-[#1E2533] text-slate-400'
                  }`}
                >
                  <span className="truncate">{scene.narrationLine}</span>
                </div>
              );
            })}
          </div>

          {/* Vertical Playhead Needle */}
          <div
            style={{ left: `${playheadPct}%` }}
            className="absolute top-0 bottom-0 w-0.5 bg-blue-500 pointer-events-none z-10"
          >
            <div className="w-2.5 h-2.5 -ml-[4px] bg-blue-500 rotate-45 -mt-1" />
          </div>
        </div>
      </div>
    </section>
  );
};
