import React from 'react';
import { Building2, Layers, Radar, Settings } from 'lucide-react';
import type { StudioWorkspaceMode } from '../server/routes/backgroundJobs';
import type { CompanyEntity, ProductEntity, SubBrandEntity } from '../types/trailer';

export const STUDIO_MODES: Array<{
  id: StudioWorkspaceMode;
  label: string;
  shortLabel: string;
}> = [
  { id: 'auto', label: 'Auto Director', shortLabel: 'Auto' },
  { id: 'motion_lab', label: 'Motion Lab', shortLabel: 'Motion' },
  { id: 'cinema_ai', label: 'Cinema AI', shortLabel: 'Cinema' },
  { id: 'hybrid_mix', label: 'Hybrid Mix', shortLabel: 'Hybrid' },
  { id: 'studio_3d', label: '3D Studio', shortLabel: '3D Studio' },
];

import type { HealthDotStatus } from './LiveDiagnosticsModal';

interface StudioHeaderProps {
  activeCompany: CompanyEntity;
  activeSubBrand: SubBrandEntity;
  activeProduct: ProductEntity;
  activeMode: StudioWorkspaceMode;
  layersOpen: boolean;
  healthStatus?: HealthDotStatus;
  onSelectMode: (mode: StudioWorkspaceMode) => void;
  onToggleLayers: () => void;
  onOpenVault: () => void;
  onOpenTrends: () => void;
  onOpenSettings: () => void;
  onOpenDiagnostics: () => void;
}

export const StudioHeader: React.FC<StudioHeaderProps> = ({
  activeCompany,
  activeSubBrand,
  activeProduct,
  activeMode,
  layersOpen,
  healthStatus = 'healthy',
  onSelectMode,
  onToggleLayers,
  onOpenVault,
  onOpenTrends,
  onOpenSettings,
  onOpenDiagnostics,
}) => {
  const dotColor =
    healthStatus === 'offline'
      ? 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.65)]'
      : healthStatus === 'degraded'
        ? 'bg-[#FF9E6D] shadow-[0_0_8px_rgba(255,158,109,0.55)]'
        : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.55)]';

  return (
    <header className="shrink-0 bg-[#111618]/95 backdrop-blur-sm border-b border-[#BFC9C1]/[0.08]">
      <div className="h-14 px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-4">
        {/* Left: Wordmark + Compact Brand Switcher */}
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 shrink-0">
          <a
            href="#studio"
            onClick={(e) => {
              e.preventDefault();
              onSelectMode('auto');
            }}
            aria-label="PulseCut Studio"
            className="font-display text-sm sm:text-[15px] font-bold tracking-tight text-[#E6EDE8] whitespace-nowrap shrink-0"
          >
            PulseCut
          </a>

          <span className="h-3.5 w-px bg-[#BFC9C1]/15 shrink-0" aria-hidden="true" />

          <button
            type="button"
            data-testid="open-vault-btn"
            onClick={onOpenVault}
            title={`${activeCompany.name} / ${activeSubBrand.name} / ${activeProduct.name}`}
            className="h-8 px-2.5 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/12 text-xs font-medium text-[#E6EDE8] inline-flex items-center gap-1.5 min-w-0 max-w-[138px] sm:max-w-[190px] cursor-pointer transition-colors"
          >
            <Building2 className="w-3.5 h-3.5 text-[#6E7E7B] shrink-0" />
            <span className="truncate">{activeProduct.name}</span>
          </button>
        </div>

        {/* Center: Minimal Switchable Studio Mode Bar (Desktop) */}
        <nav
          aria-label="Studio video modes"
          className="hidden lg:flex items-center gap-1 p-1 rounded-xl bg-[#182023] border border-[#BFC9C1]/10"
        >
          {STUDIO_MODES.map((m) => {
            const isActive = !layersOpen && activeMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                data-testid={`mode-tab-${m.id}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onSelectMode(m.id)}
                className={`h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                  isActive
                    ? 'btn-ember font-semibold'
                    : 'text-[#BFC9C1]/80 hover:text-[#E6EDE8] hover:bg-[#1E282C]'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </nav>

        {/* Right: Quiet Utility Controls (Opt-in Layers, Trends, Settings, Discreet Health Dot) */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="layers-toggle-btn"
            aria-pressed={layersOpen}
            aria-label="Layers"
            title="Toggle Timeline & Layer Inspector"
            onClick={onToggleLayers}
            className={`h-8 px-2.5 sm:px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              layersOpen
                ? 'bg-[#F4835B]/15 border-[#F4835B]/60 text-[#FFF1DC]'
                : 'bg-[#182023] hover:bg-[#1E282C] border-[#BFC9C1]/12 text-[#BFC9C1]'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Layers</span>
          </button>

          <button
            type="button"
            data-testid="open-trends-btn"
            aria-label="Trend Radar"
            title="Trend Radar"
            onClick={onOpenTrends}
            className="h-8 w-8 sm:w-auto sm:px-2.5 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/12 text-xs font-medium text-[#BFC9C1] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <Radar className="w-3.5 h-3.5 text-[#FF9E6D] shrink-0" />
            <span className="hidden xl:inline">Trends</span>
          </button>

          <button
            type="button"
            data-testid="open-settings-btn"
            aria-label="Settings and Connections"
            title="Settings & Cloud Connections"
            onClick={onOpenSettings}
            className="h-8 w-8 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/12 text-[#BFC9C1] hover:text-[#E6EDE8] inline-flex items-center justify-center cursor-pointer transition-colors"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-testid="health-dot-btn"
            aria-label="Live System and Voice Diagnostics"
            title="Live API & Mic/Audio Diagnostics"
            onClick={onOpenDiagnostics}
            className="h-8 w-8 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/12 inline-flex items-center justify-center cursor-pointer transition-colors"
          >
            <span className={`w-2 h-2 rounded-full ${dotColor}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Compact Mobile / Tablet Mode Switcher Strip (< lg) */}
      <nav
        aria-label="Mobile studio video modes"
        className="lg:hidden px-3 pb-2.5 grid grid-cols-5 gap-1.5"
      >
        {STUDIO_MODES.map((m) => {
          const isActive = !layersOpen && activeMode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              data-testid={`mobile-mode-tab-${m.id}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelectMode(m.id)}
              className={`h-8 px-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap text-center cursor-pointer transition-all ${
                isActive
                  ? 'btn-ember font-semibold'
                  : 'bg-[#182023] border border-[#BFC9C1]/10 text-[#BFC9C1]'
              }`}
            >
              {m.shortLabel}
            </button>
          );
        })}
      </nav>
    </header>
  );
};
