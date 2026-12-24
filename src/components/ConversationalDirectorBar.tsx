import React, { useState } from 'react';
import { Loader2, Wand2 } from 'lucide-react';

interface ConversationalDirectorBarProps {
  onApplyDirectorPrompt: (prompt: string) => Promise<void>;
  isApplyingPatch: boolean;
  lastPatchSummary: string | null;
  hasScreenshots: boolean;
}

export const ConversationalDirectorBar: React.FC<ConversationalDirectorBarProps> = ({
  onApplyDirectorPrompt,
  isApplyingPatch,
  lastPatchSummary,
  hasScreenshots,
}) => {
  const [promptText, setPromptText] = useState('');

  const quickSuggestions = [
    'Make Scene 1 faster',
    hasScreenshots ? 'Zoom closer on screenshot 1' : 'Zoom closer on Scene 4',
    'Change hook tone to urgent question',
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = promptText.trim();
    if (!trimmed || isApplyingPatch) return;
    await onApplyDirectorPrompt(trimmed);
    setPromptText('');
  };

  return (
    <div className="px-4 sm:px-5 py-2.5 border-t border-[#181E2A] bg-[#0B0E15]">
      <form onSubmit={(e) => void handleSubmit(e)} className="flex items-center gap-2">
        <label htmlFor="conversational-director-input" className="sr-only">
          Conversational Director edit prompt
        </label>
        <div className="relative flex-1 min-w-0">
          <Wand2 className="w-3.5 h-3.5 text-blue-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="conversational-director-input"
            type="text"
            value={promptText}
            onChange={(e) => setPromptText(e.target.value)}
            placeholder='Direct an instant edit: "Make Scene 1 faster", "Zoom closer on screenshot 2", "Change hook tone"...'
            className="w-full pl-8 pr-3 py-2 bg-[#111622] border border-[#232C3E] rounded-lg text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>
        <button
          type="submit"
          disabled={isApplyingPatch || !promptText.trim()}
          className="px-3.5 py-2 rounded-lg bg-[#1A2234] hover:bg-[#232E46] disabled:opacity-45 border border-[#2C3954] text-xs font-semibold text-slate-100 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
        >
          {isApplyingPatch && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />}
          <span>Apply Edit</span>
        </button>
      </form>

      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {quickSuggestions.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={isApplyingPatch}
              onClick={() => void onApplyDirectorPrompt(chip)}
              className="px-2 py-0.5 rounded bg-[#121824] hover:bg-[#1A2334] border border-[#20293A] text-[11px] text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
            >
              {chip}
            </button>
          ))}
        </div>

        {lastPatchSummary && (
          <span className="text-[11px] text-emerald-300 truncate max-w-[320px]">
            {lastPatchSummary}
          </span>
        )}
      </div>
    </div>
  );
};
