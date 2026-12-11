import React from 'react';
import { LivePenaltyDraft, effectiveEnforcedFrom } from '../logic/livePenalty';

interface Props {
    draft: LivePenaltyDraft;
    onChange: (next: LivePenaltyDraft) => void;
    /** The resulting spot and down & distance, shown live under the fields. */
    preview?: string | null;
    /** Keeps radio group names and ids unique when two forms can be mounted. */
    idPrefix: string;
}

const radioClass = 'h-5 w-5 shrink-0 text-[var(--accent-primary)] bg-[var(--bg-tertiary)] border-[var(--border-primary)] focus:ring-[var(--accent-primary)]';
const optionClass = 'flex min-h-[44px] flex-1 items-center gap-2 rounded-md bg-[var(--bg-secondary)] px-3 text-sm text-[var(--text-primary)]';

/**
 * "Penalty on this play" (W5-03): a penalty accepted on a play that counts. Mobile first: the options
 * stack on phones and sit side by side from `sm`. Taps are at least 44 px high, text is in rem.
 */
const LivePenaltyFields: React.FC<Props> = ({ draft, onChange, preview, idPrefix }) => {
    const set = (patch: Partial<LivePenaltyDraft>) => onChange({ ...draft, ...patch });
    const from = effectiveEnforcedFrom(draft);
    const toggleId = `${idPrefix}-live-penalty`;

    return (
        <div className="space-y-3 border-t border-[var(--border-primary)] pt-3">
            <label htmlFor={toggleId} className="flex min-h-[44px] items-center gap-3 text-sm font-bold text-[var(--text-secondary)]">
                <input id={toggleId} type="checkbox" checked={draft.enabled} onChange={e => set({ enabled: e.target.checked })} className={`${radioClass} rounded`} />
                Penalty on this play
            </label>

            {draft.enabled && (
                <div className="space-y-3">
                    <fieldset>
                        <legend className="mb-1 text-sm font-medium text-[var(--text-secondary)]">Who <span aria-hidden="true">*</span></legend>
                        <div className="flex flex-col gap-2 sm:flex-row">
                            <label className={optionClass}>
                                <input type="radio" name={`${idPrefix}-lp-team`} checked={draft.team === 'us'} onChange={() => set({ team: 'us' })} className={radioClass} /> Our team
                            </label>
                            <label className={optionClass}>
                                <input type="radio" name={`${idPrefix}-lp-team`} checked={draft.team === 'opponent'} onChange={() => set({ team: 'opponent' })} className={radioClass} /> Opponent
                            </label>
                        </div>
                    </fieldset>

                    <div>
                        <label htmlFor={`${idPrefix}-lp-yards`} className="block text-sm font-medium text-[var(--text-secondary)]">Yards</label>
                        <input
                            id={`${idPrefix}-lp-yards`}
                            type="text"
                            inputMode="numeric"
                            value={draft.yards}
                            onChange={e => set({ yards: e.target.value.replace(/[^0-9]/g, '') })}
                            placeholder="e.g. 15"
                            className="mt-1 block min-h-[44px] w-full rounded-md border border-[var(--border-primary)] bg-[var(--bg-secondary)] px-3 py-2 text-base text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                        />
                    </div>

                    <fieldset>
                        <legend className="mb-1 text-sm font-medium text-[var(--text-secondary)]">Enforced from</legend>
                        <div className="flex flex-col gap-2 sm:flex-row">
                            <label className={optionClass}>
                                <input type="radio" name={`${idPrefix}-lp-from`} checked={from === 'previous_spot'} onChange={() => set({ enforcedFrom: 'previous_spot' })} className={radioClass} /> Previous spot
                            </label>
                            <label className={optionClass}>
                                <input type="radio" name={`${idPrefix}-lp-from`} checked={from === 'end_of_play'} onChange={() => set({ enforcedFrom: 'end_of_play' })} className={radioClass} /> End of play
                            </label>
                        </div>
                    </fieldset>

                    <div className="flex flex-col gap-2 sm:flex-row">
                        <label className={optionClass}>
                            <input type="checkbox" checked={draft.autoFirstDown} onChange={e => set({ autoFirstDown: e.target.checked })} className={`${radioClass} rounded`} /> Automatic first down
                        </label>
                        <label className={optionClass}>
                            <input type="checkbox" checked={draft.lossOfDown} onChange={e => set({ lossOfDown: e.target.checked })} className={`${radioClass} rounded`} /> Loss of down
                        </label>
                    </div>

                    {preview && (
                        <p className="break-words rounded-md bg-black/20 px-3 py-2 text-sm text-[var(--text-primary)]" aria-live="polite">
                            <span className="text-[var(--text-secondary)]">Next: </span>{preview}
                        </p>
                    )}
                </div>
            )}
        </div>
    );
};

export default LivePenaltyFields;
