import React, { useEffect, useState } from 'react';
import { Copy, Loader2, Music, Plus, Trash2, Volume2, X } from 'lucide-react';
import type {
  DirectorScene,
  ServerCapabilities,
  ShaderPreset,
  SfxTriggerType,
  TrailerProject,
  TransitionType,
  UiSimulationType,
  VoiceEngineType,
} from '../types/trailer';
import { sanitizeKineticCopy, validateAndApplyScenesJson } from '../engine/timeline';

type ProTab = 'scene' | 'audio' | 'json';

interface ProInspectorDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  project: TrailerProject;
  scene: DirectorScene;
  sceneIndex: number;
  capabilities: ServerCapabilities;
  isGeneratingMusic: boolean;
  onGenerateStudioMusic: () => Promise<void>;
  onUpdateScene: (updater: (prev: DirectorScene) => DirectorScene) => void;
  onUpdateProject: (updater: (prev: TrailerProject) => TrailerProject) => void;
  onDuplicateScene: () => void;
  onDeleteScene: () => void;
  onAuditionSfx: (type: SfxTriggerType) => void;
}

export const ProInspectorDrawer: React.FC<ProInspectorDrawerProps> = ({
  isOpen,
  onClose,
  project,
  scene,
  sceneIndex,
  capabilities,
  isGeneratingMusic,
  onGenerateStudioMusic,
  onUpdateScene,
  onUpdateProject,
  onDuplicateScene,
  onDeleteScene,
  onAuditionSfx,
}) => {
  const [activeTab, setActiveTab] = useState<ProTab>('scene');
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);

  useEffect(() => {
    if (activeTab === 'json') {
      setJsonText(JSON.stringify(project.scenes, null, 2));
      setJsonError(null);
    }
  }, [activeTab, project.scenes]);

  if (!isOpen) return null;

  const shaderOptions: ShaderPreset[] = [
    'dark_aurora',
    'fluted_glass',
    'paper_grain',
    'god_rays',
    'swirl',
    'mesh_gradient',
    'simplex_noise',
  ];

  const transitionOptions: TransitionType[] = [
    'hard_beat_cut',
    'match_scale',
    'whip_pan',
  ];

  const uiOptions: UiSimulationType[] = [
    'none',
    'floating_3d_screenshot',
    'live_ledger_counter',
    'status_badge_flip',
    'ocr_handwriting_scan',
    'approval_tap_flow',
    'whatsapp_alert_pop',
  ];

  const sfxOptions: SfxTriggerType[] = [
    'whoosh',
    'soft_click',
    'chime',
    'bass_drop',
    'scan_hum',
  ];

  return (
    <aside
      aria-label="Pro Inspector advanced manual controls"
      className="w-full lg:w-[336px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#1E2533] bg-[#0F131B] flex flex-col overflow-hidden"
    >
      {/* Header + Sub-Tabs */}
      <div className="px-4 py-3 border-b border-[#1E2533] flex items-center justify-between">
        <div>
          <h2 className="text-xs font-semibold text-slate-100">
            Pro Inspector · Scene {String(sceneIndex + 1).padStart(2, '0')}
          </h2>
          <p className="text-[11px] text-slate-400">
            Fine-tune 3D camera, TSL shaders, stems & raw JSON
          </p>
        </div>
        <button
          type="button"
          aria-label="Collapse Pro Inspector drawer"
          onClick={onClose}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#192130] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-4 pt-2 border-b border-[#1E2533] flex items-center gap-4 text-xs">
        {(
          [
            { id: 'scene', label: 'Scene & 3D Rig' },
            { id: 'audio', label: 'Stems & Tempo' },
            { id: 'json', label: 'Director JSON' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`pb-2 border-b-2 font-medium transition-colors cursor-pointer ${
              activeTab === t.id
                ? 'border-blue-500 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {activeTab === 'scene' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {(scene.durationSec ?? 3.5).toFixed(2)}s · {scene.durationBeats}B
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onDuplicateScene}
                  aria-label="Duplicate selected scene"
                  className="px-2 py-1 rounded bg-[#161D2B] hover:bg-[#1F293D] border border-[#273248] text-[11px] text-slate-200 flex items-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  Duplicate
                </button>
                <button
                  type="button"
                  disabled={project.scenes.length <= 3}
                  onClick={onDeleteScene}
                  aria-label="Delete selected scene"
                  className="px-2 py-1 rounded bg-[#161D2B] hover:bg-red-950/40 disabled:opacity-40 border border-[#273248] text-[11px] text-red-300 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  Delete
                </button>
              </div>
            </div>

            {/* Kinetic Headline & Narration */}
            <div className="space-y-2">
              <div>
                <label htmlFor="pro-headline" className="block text-[11px] text-slate-400 mb-1">
                  Kinetic Headline (3–7 words)
                </label>
                <input
                  id="pro-headline"
                  type="text"
                  value={scene.kineticText.headline}
                  onChange={(e) =>
                    onUpdateScene((s) => ({
                      ...s,
                      kineticText: {
                        ...s.kineticText,
                        headline: sanitizeKineticCopy(e.target.value, 8),
                      },
                    }))
                  }
                  className="w-full px-2.5 py-1.5 bg-[#090C12] border border-[#232C3D] rounded text-xs text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="pro-narration" className="block text-[11px] text-slate-400 mb-1">
                  Spoken Narration Line
                </label>
                <textarea
                  id="pro-narration"
                  rows={2}
                  value={scene.narrationLine}
                  onChange={(e) =>
                    onUpdateScene((s) => ({
                      ...s,
                      narrationLine: e.target.value.replace(/[\u2014\u2013_]/g, ' '),
                    }))
                  }
                  className="w-full px-2.5 py-1.5 bg-[#090C12] border border-[#232C3D] rounded text-xs text-slate-100"
                />
              </div>
            </div>

            {/* Duration, Shader & Transition */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="pro-shader" className="block text-[11px] text-slate-400 mb-1">
                  TSL Backdrop Shader
                </label>
                <select
                  id="pro-shader"
                  value={scene.shaderPreset}
                  onChange={(e) =>
                    onUpdateScene((s) => ({
                      ...s,
                      shaderPreset: e.target.value as ShaderPreset,
                    }))
                  }
                  className="w-full px-2 py-1.5 bg-[#090C12] border border-[#232C3D] rounded text-xs text-slate-100"
                >
                  {shaderOptions.map((sh) => (
                    <option key={sh} value={sh}>
                      {sh.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="pro-transition" className="block text-[11px] text-slate-400 mb-1">
                  Cut / Transition
                </label>
                <select
                  id="pro-transition"
                  value={scene.transitionIn}
                  onChange={(e) =>
                    onUpdateScene((s) => ({
                      ...s,
                      transitionIn: e.target.value as TransitionType,
                    }))
                  }
                  className="w-full px-2 py-1.5 bg-[#090C12] border border-[#232C3D] rounded text-xs text-slate-100"
                >
                  {transitionOptions.map((tr) => (
                    <option key={tr} value={tr}>
                      {tr.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* UI Simulation Picker + Screenshot Index */}
            <div className="space-y-2">
              <div>
                <label htmlFor="pro-ui-type" className="block text-[11px] text-slate-400 mb-1">
                  3D Device Screen Content
                </label>
                <select
                  id="pro-ui-type"
                  value={scene.uiSimulation.type}
                  onChange={(e) =>
                    onUpdateScene((s) => ({
                      ...s,
                      uiSimulation: {
                        ...s.uiSimulation,
                        type: e.target.value as UiSimulationType,
                      },
                    }))
                  }
                  className="w-full px-2 py-1.5 bg-[#090C12] border border-[#232C3D] rounded text-xs text-slate-100"
                >
                  {uiOptions.map((u) => (
                    <option key={u} value={u}>
                      {u.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>

              {scene.uiSimulation.type === 'floating_3d_screenshot' &&
                project.brand.screenshots.length > 0 && (
                  <div>
                    <label
                      htmlFor="pro-shot-idx"
                      className="block text-[11px] text-slate-400 mb-1"
                    >
                      Uploaded Screenshot Slot
                    </label>
                    <select
                      id="pro-shot-idx"
                      value={scene.uiSimulation.screenshotIndex ?? 0}
                      onChange={(e) =>
                        onUpdateScene((s) => ({
                          ...s,
                          uiSimulation: {
                            ...s.uiSimulation,
                            screenshotIndex: Number(e.target.value),
                          },
                        }))
                      }
                      className="w-full px-2 py-1.5 bg-[#090C12] border border-[#232C3D] rounded text-xs text-slate-100"
                    >
                      {project.brand.screenshots.map((shot, idx) => (
                        <option key={shot.id} value={idx}>
                          Screenshot {idx + 1}: {shot.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
            </div>

            {/* 3D PerspectiveCamera Rig Sliders */}
            <div className="p-3 rounded-lg bg-[#090C12] border border-[#1E2636] space-y-2.5">
              <div className="font-medium text-slate-200 text-[11px]">
                3D Camera Dolly & Tilt Rig
              </div>
              <div>
                <div className="flex justify-between text-[11px] text-slate-400">
                  <label htmlFor="pro-duration-sec">Scene Duration (s)</label>
                  <span className="font-mono tabular-nums">
                    {(scene.durationSec ?? 3.6).toFixed(1)}s
                  </span>
                </div>
                <input
                  id="pro-duration-sec"
                  type="range"
                  min={1.8}
                  max={8.0}
                  step={0.1}
                  value={scene.durationSec ?? 3.6}
                  onChange={(e) =>
                    onUpdateScene((s) => ({
                      ...s,
                      durationSec: Number(e.target.value),
                      wordTimings: undefined,
                    }))
                  }
                  className="w-full accent-blue-500"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px] text-slate-400">
                  <label htmlFor="pro-end-zoom">End Dolly Zoom</label>
                  <span className="font-mono tabular-nums">
                    {scene.cameraRig.endZoom.toFixed(2)}×
                  </span>
                </div>
                <input
                  id="pro-end-zoom"
                  type="range"
                  min={0.86}
                  max={1.38}
                  step={0.02}
                  value={scene.cameraRig.endZoom}
                  onChange={(e) =>
                    onUpdateScene((s) => ({
                      ...s,
                      cameraRig: { ...s.cameraRig, endZoom: Number(e.target.value) },
                    }))
                  }
                  className="w-full accent-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400">
                    <label htmlFor="pro-rot-x">Pitch X</label>
                    <span className="font-mono tabular-nums">{scene.cameraRig.rotateX}°</span>
                  </div>
                  <input
                    id="pro-rot-x"
                    type="range"
                    min={-14}
                    max={14}
                    step={1}
                    value={scene.cameraRig.rotateX}
                    onChange={(e) =>
                      onUpdateScene((s) => ({
                        ...s,
                        cameraRig: { ...s.cameraRig, rotateX: Number(e.target.value) },
                      }))
                    }
                    className="w-full accent-blue-500"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400">
                    <label htmlFor="pro-rot-y">Yaw Y</label>
                    <span className="font-mono tabular-nums">{scene.cameraRig.rotateY}°</span>
                  </div>
                  <input
                    id="pro-rot-y"
                    type="range"
                    min={-16}
                    max={16}
                    step={1}
                    value={scene.cameraRig.rotateY}
                    onChange={(e) =>
                      onUpdateScene((s) => ({
                        ...s,
                        cameraRig: { ...s.cameraRig, rotateY: Number(e.target.value) },
                      }))
                    }
                    className="w-full accent-blue-500"
                  />
                </div>
              </div>
            </div>

            {/* Psychoacoustic Foley Triggers */}
            <div className="p-3 rounded-lg bg-[#090C12] border border-[#1E2636] space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-200 text-[11px]">
                  Layered Foley Cues
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateScene((s) => ({
                      ...s,
                      sfxTriggers: [
                        ...s.sfxTriggers,
                        { type: 'soft_click' as SfxTriggerType, beatOffset: 1.5, offsetMs: 0 },
                      ].slice(0, 5),
                    }))
                  }
                  className="text-[11px] text-blue-400 hover:text-blue-300 flex items-center gap-0.5 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add Cue
                </button>
              </div>
              {scene.sfxTriggers.map((trig, idx) => (
                <div key={`${scene.id}-trig-${idx}`} className="flex items-center gap-1.5">
                  <select
                    aria-label={`SFX cue ${idx + 1} type`}
                    value={trig.type}
                    onChange={(e) =>
                      onUpdateScene((s) => ({
                        ...s,
                        sfxTriggers: s.sfxTriggers.map((t, i) =>
                          i === idx ? { ...t, type: e.target.value as SfxTriggerType } : t
                        ),
                      }))
                    }
                    className="flex-1 px-2 py-1 bg-[#0F131B] border border-[#232C3D] rounded text-[11px] text-slate-200"
                  >
                    {sfxOptions.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt.replace('_', ' ')}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    aria-label={`Audition ${trig.type} sound`}
                    onClick={() => onAuditionSfx(trig.type)}
                    className="p-1.5 rounded bg-[#161D2B] hover:bg-[#222D42] text-slate-300 cursor-pointer"
                  >
                    <Volume2 className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove SFX cue ${idx + 1}`}
                    onClick={() =>
                      onUpdateScene((s) => ({
                        ...s,
                        sfxTriggers: s.sfxTriggers.filter((_, i) => i !== idx),
                      }))
                    }
                    className="p-1.5 rounded bg-[#161D2B] hover:bg-red-950/40 text-slate-400 hover:text-red-300 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </>
        )}

        {activeTab === 'audio' && (
          <div className="space-y-4">
            <div className="p-3 rounded-lg bg-[#090C12] border border-[#1E2636] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-200 text-[11px] flex items-center gap-1.5">
                  <Music className="w-3.5 h-3.5 text-sky-400" />
                  Lyria 3 Studio Score
                </span>
                <span className="font-mono text-[10px] text-slate-400">
                  {project.lyriaMusicUrl || project.lyriaMusicBase64
                    ? `Active (${project.lyriaMusicModel || 'Lyria 3'})`
                    : 'Procedural Fallback'}
                </span>
              </div>
              <button
                type="button"
                disabled={isGeneratingMusic}
                onClick={() => void onGenerateStudioMusic()}
                className="w-full py-1.5 px-3 rounded-lg bg-[#161D2B] hover:bg-[#1F293D] disabled:opacity-50 border border-[#273248] text-[11px] font-medium text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {isGeneratingMusic ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                ) : (
                  <Music className="w-3.5 h-3.5 text-sky-400" />
                )}
                {project.lyriaMusicUrl || project.lyriaMusicBase64
                  ? 'Regenerate Lyria 3 Score'
                  : 'Generate Lyria 3 Score'}
              </button>
            </div>

            {capabilities.hasElevenLabsKey && (
              <div className="p-3 rounded-lg bg-[#090C12] border border-[#1E2636] space-y-1.5">
                <span className="block text-[11px] font-medium text-slate-200">
                  Narrator Synthesis Engine
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'gemini_tts', label: 'Gemini 3.8 TTS' },
                      { id: 'elevenlabs', label: 'ElevenLabs Turbo' },
                    ] as Array<{ id: VoiceEngineType; label: string }>
                  ).map((eng) => (
                    <button
                      key={eng.id}
                      type="button"
                      onClick={() =>
                        onUpdateProject((p) => ({ ...p, voiceEngine: eng.id }))
                      }
                      className={`py-1.5 rounded text-[11px] font-medium border cursor-pointer ${
                        project.voiceEngine === eng.id
                          ? 'bg-blue-600/20 border-blue-500 text-white'
                          : 'bg-[#0F131B] border-[#232C3D] text-slate-400'
                      }`}
                    >
                      {eng.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="p-3 rounded-lg bg-[#090C12] border border-[#1E2636] space-y-3">
              <div className="font-medium text-slate-200 text-[11px]">
                Studio Mix & Mastering (-16 LUFS)
              </div>

              <div>
                <div className="flex justify-between text-[11px] text-slate-400">
                  <label htmlFor="pro-music-vol">Studio Music & Dynamic Drop</label>
                  <span className="font-mono tabular-nums">
                    {Math.round(project.musicVolume * 100)}%
                  </span>
                </div>
                <input
                  id="pro-music-vol"
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={project.musicVolume}
                  onChange={(e) =>
                    onUpdateProject((p) => ({ ...p, musicVolume: Number(e.target.value) }))
                  }
                  className="w-full accent-blue-500"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px] text-slate-400">
                  <label htmlFor="pro-sfx-vol">Psychoacoustic Foley</label>
                  <span className="font-mono tabular-nums">
                    {Math.round(project.sfxVolume * 100)}%
                  </span>
                </div>
                <input
                  id="pro-sfx-vol"
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={project.sfxVolume}
                  onChange={(e) =>
                    onUpdateProject((p) => ({ ...p, sfxVolume: Number(e.target.value) }))
                  }
                  className="w-full accent-blue-500"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px] text-slate-400">
                  <label htmlFor="pro-voice-vol">Unified Narrator Voice</label>
                  <span className="font-mono tabular-nums">
                    {Math.round(project.voiceVolume * 100)}%
                  </span>
                </div>
                <input
                  id="pro-voice-vol"
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={project.voiceVolume}
                  onChange={(e) =>
                    onUpdateProject((p) => ({ ...p, voiceVolume: Number(e.target.value) }))
                  }
                  className="w-full accent-blue-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <span className="block text-[11px] text-slate-400 mb-1">Score Tempo</span>
                <div className="grid grid-cols-2 gap-1 bg-[#090C12] p-1 rounded border border-[#1E2636]">
                  {([118, 124] as const).map((bpm) => (
                    <button
                      key={bpm}
                      type="button"
                      onClick={() =>
                        onUpdateProject((p) => ({
                          ...p,
                          format: { ...p.format, bpm },
                        }))
                      }
                      className={`py-1 rounded font-mono text-[11px] cursor-pointer ${
                        project.format.bpm === bpm
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400'
                      }`}
                    >
                      {bpm} BPM
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-[11px] text-slate-400 mb-1">Frame Rate</span>
                <div className="grid grid-cols-2 gap-1 bg-[#090C12] p-1 rounded border border-[#1E2636]">
                  {([60, 30] as const).map((fps) => (
                    <button
                      key={fps}
                      type="button"
                      onClick={() =>
                        onUpdateProject((p) => ({
                          ...p,
                          format: { ...p.format, fps },
                        }))
                      }
                      className={`py-1 rounded font-mono text-[11px] cursor-pointer ${
                        project.format.fps === fps
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400'
                      }`}
                    >
                      {fps}fps
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {project.geometryAuditSummary && (
              <div className="p-3 rounded-lg bg-[#090C12] border border-[#1E2636] text-[11px] text-slate-300 leading-relaxed">
                {project.geometryAuditSummary}
              </div>
            )}
          </div>
        )}

        {activeTab === 'json' && (
          <div className="space-y-2.5">
            <label htmlFor="pro-raw-json" className="block text-[11px] text-slate-400">
              Compiled Motion-Grammar Timeline JSON
            </label>
            <textarea
              id="pro-raw-json"
              rows={18}
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
              className="w-full p-2.5 bg-[#090C12] border border-[#232C3D] rounded-lg font-mono text-[11px] text-slate-200 focus:outline-none focus:border-blue-500"
            />
            {jsonError && <p className="text-[11px] text-red-300">{jsonError}</p>}
            <button
              type="button"
              onClick={() => {
                const validated = validateAndApplyScenesJson(jsonText, project);
                if (validated.error || !validated.scenes) {
                  setJsonError(validated.error || 'Invalid scene JSON.');
                  return;
                }
                setJsonError(null);
                onUpdateProject((prev) => ({
                  ...prev,
                  scenes: validated.scenes!,
                }));
              }}
              className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
            >
              Validate & Apply Timeline JSON
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
