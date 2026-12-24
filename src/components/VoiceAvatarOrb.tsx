import React from 'react';

export type VoiceAvatarState = 'idle' | 'listening' | 'thinking' | 'speaking';

interface VoiceAvatarOrbProps {
  state: VoiceAvatarState;
  size?: 'md' | 'lg';
  onClick?: () => void;
}

const STATE_LABELS: Record<VoiceAvatarState, string> = {
  idle: 'Ready to direct',
  listening: 'Listening to your direction',
  thinking: 'Composing your edit',
  speaking: 'Director speaking',
};

export const VoiceAvatarOrb: React.FC<VoiceAvatarOrbProps> = ({
  state,
  size = 'lg',
  onClick,
}) => {
  const dim = size === 'lg' ? 176 : 124;

  return (
    <div
      data-testid="voice-avatar-orb"
      data-avatar-state={state}
      className="relative flex flex-col items-center select-none"
    >
      {/* Subtle 1px Architectural Crosshair Reticle behind Avatar */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <div className="w-[260px] sm:w-[320px] h-px bg-[#BFC9C1]/[0.08]" />
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <div className="h-[220px] sm:h-[260px] w-px bg-[#BFC9C1]/[0.08]" />
      </div>

      <button
        type="button"
        onClick={onClick}
        aria-label={
          state === 'listening'
            ? 'Stop listening'
            : 'Tap voice director avatar to start speaking'
        }
        className="relative rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F4835B] focus-visible:ring-offset-4 focus-visible:ring-offset-[#111618] cursor-pointer group"
        style={{ width: dim, height: dim }}
      >
        {/* Listening acoustic expansion rings */}
        {state === 'listening' && (
          <>
            <span
              aria-hidden="true"
              className="avatar-listen-ring absolute inset-1 rounded-full border border-[#F4835B]/70"
            />
            <span
              aria-hidden="true"
              className="avatar-listen-ring absolute inset-3 rounded-full border border-[#FF9E6D]/50"
              style={{ animationDelay: '0.55s' }}
            />
          </>
        )}

        {/* Ambient molten-ember atmospheric halo */}
        <span
          aria-hidden="true"
          className={`absolute inset-4 rounded-full blur-2xl transition-opacity duration-500 ${
            state === 'listening' || state === 'speaking'
              ? 'opacity-55'
              : state === 'thinking'
                ? 'opacity-45'
                : 'opacity-28 group-hover:opacity-40'
          }`}
          style={{
            background:
              'radial-gradient(circle, rgba(255,241,220,0.42) 0%, rgba(244,131,91,0.45) 48%, rgba(17,22,24,0) 76%)',
          }}
        />

        <svg
          viewBox="0 0 200 200"
          width={dim}
          height={dim}
          className="relative z-10 overflow-visible"
          role="img"
          aria-label={`Voice Director Avatar — ${STATE_LABELS[state]}`}
        >
          <defs>
            <radialGradient id="obsidianIrisShell" cx="50%" cy="42%" r="58%">
              <stop offset="0%" stopColor="#222C30" />
              <stop offset="65%" stopColor="#141A1D" />
              <stop offset="100%" stopColor="#0C1012" />
            </radialGradient>

            <radialGradient id="moltenEmberCore" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#FFF1DC" />
              <stop offset="32%" stopColor="#FF9E6D" />
              <stop offset="68%" stopColor="#F4835B" />
              <stop offset="100%" stopColor="#8F361C" stopOpacity="0.15" />
            </radialGradient>

            <linearGradient id="emberArcStroke" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#FFF1DC" stopOpacity="0.95" />
              <stop offset="45%" stopColor="#FF9E6D" stopOpacity="0.85" />
              <stop offset="100%" stopColor="#F4835B" stopOpacity="0.08" />
            </linearGradient>
          </defs>

          {/* Outer precision blueprint ring */}
          <circle
            cx="100"
            cy="100"
            r="88"
            fill="none"
            stroke="rgba(191,201,193,0.16)"
            strokeWidth="1"
          />

          {/* Subtle architectural degree ticks */}
          <g stroke="rgba(191,201,193,0.22)" strokeWidth="1">
            <line x1="100" y1="6" x2="100" y2="14" />
            <line x1="100" y1="186" x2="100" y2="194" />
            <line x1="6" y1="100" x2="14" y2="100" />
            <line x1="186" y1="100" x2="194" y2="100" />
          </g>

          {/* Rotating geometric orbital ring (accelerates when thinking) */}
          <g
            className={
              state === 'thinking'
                ? 'avatar-orbit-fast origin-center'
                : 'avatar-orbit-slow origin-center'
            }
            style={{ transformOrigin: '100px 100px' }}
          >
            <circle
              cx="100"
              cy="100"
              r="76"
              fill="none"
              stroke="url(#emberArcStroke)"
              strokeWidth={state === 'thinking' ? '2.2' : '1.4'}
              strokeDasharray={state === 'thinking' ? '72 36 28 36' : '56 140'}
              strokeLinecap="round"
            />
            <polygon
              points="100,19 103.5,25 96.5,25"
              fill="#FF9E6D"
              opacity={state === 'thinking' ? '0.95' : '0.6'}
            />
          </g>

          {/* Faceted Obsidian Iris Body */}
          <circle
            cx="100"
            cy="100"
            r="64"
            fill="url(#obsidianIrisShell)"
            stroke="rgba(191,201,193,0.18)"
            strokeWidth="1.2"
          />

          {/* Geometric aperture hexagon inside obsidian iris */}
          <polygon
            points="100,46 147,73 147,127 100,154 53,127 53,73"
            fill="none"
            stroke="rgba(191,201,193,0.12)"
            strokeWidth="1"
          />

          {/* Inner iris hairline ring */}
          <circle
            cx="100"
            cy="100"
            r="44"
            fill="none"
            stroke={
              state === 'listening'
                ? 'rgba(255,158,109,0.55)'
                : 'rgba(191,201,193,0.14)'
            }
            strokeWidth="1"
          />

          {/* Molten Ember Core */}
          <g
            className={
              state === 'speaking'
                ? 'avatar-speak-core'
                : state === 'listening'
                  ? 'avatar-speak-core'
                  : 'avatar-breathe'
            }
            style={{ transformOrigin: '100px 100px' }}
          >
            <circle
              cx="100"
              cy="100"
              r={state === 'listening' ? 35 : state === 'speaking' ? 33 : 29}
              fill="url(#moltenEmberCore)"
            />
            {/* Crisp luminous #FFF1DC inner aperture */}
            <circle
              cx="100"
              cy="100"
              r={state === 'listening' ? 12 : state === 'speaking' ? 11 : 8.5}
              fill="#FFF1DC"
              opacity="0.96"
            />
          </g>
        </svg>
      </button>

      {/* Quiet unboxed architectural state caption */}
      <p
        data-testid="voice-avatar-status"
        className="mt-3 text-xs tracking-wide text-[#6E7E7B] font-medium"
      >
        {STATE_LABELS[state]}
      </p>
    </div>
  );
};
