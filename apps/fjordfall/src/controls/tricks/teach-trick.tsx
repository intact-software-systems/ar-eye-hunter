import { useState, type ReactNode } from 'react';

import type { CompanionTrick, TrickMove } from '../../world/companion-choice.ts';
import type { Playback } from './companion-tricks.tsx';

interface TeachingControls {
    readonly children: ReactNode;
    readonly tricks: readonly CompanionTrick[];
    readonly locked: boolean;
    readonly playMoves: Playback['playMoves'];
    readonly save: (trick: CompanionTrick) => void;
}

export const moves: readonly TrickMove[] = ['Hop', 'Spin', 'Wiggle'];

export function TeachTrick({ children, tricks, locked, playMoves, save }: TeachingControls) {
    const [draft, setDraft] = useState<readonly TrickMove[]>([]);
    const [name, rename] = useState('');
    const title = name.trim();
    const taken = tricks.some((trick) => trick.name.toLowerCase() === title.toLowerCase());
    const full = tricks.length === 3;
    function edit(next: readonly TrickMove[]) {
        setDraft(next);
        playMoves(next, 'edit');
    }
    function teach() {
        save({ name: title, moves: draft });
        setDraft([]);
        rename('');
        playMoves(draft);
    }
    return (
        <>
            <div className="trick-pages">
                {children}
                {!full && (
                    <>
                        <label>
                            Trick name<input
                                maxLength={20}
                                value={name}
                                placeholder="Ripple"
                                aria-invalid={taken}
                                onChange={(event) => rename(event.target.value)}
                            />
                        </label>
                        {taken && <small role="alert">Choose a different name.</small>}
                        <p>{draft.join(' · ') || 'Tap up to five moves in order.'}</p>
                        <MoveButtons draft={draft} locked={locked} edit={edit} />
                        {!draft.length && (
                            <button
                                aria-label="Try Hop then Spin"
                                disabled={locked}
                                onClick={() => edit(['Hop', 'Spin'])}
                            >
                                Try Hop → Spin
                            </button>
                        )}
                    </>
                )}
            </div>
            {!full && (
                <div className="trick-row">
                    <button disabled={locked || !draft.length} onClick={() => playMoves(draft)}>Preview</button>
                    <button className="primary" disabled={locked || !draft.length || !title || taken} onClick={teach}>
                        Teach trick
                    </button>
                </div>
            )}
        </>
    );
}

interface MoveButtonProps {
    readonly draft: readonly TrickMove[];
    readonly locked: boolean;
    readonly edit: (next: readonly TrickMove[]) => void;
}

function MoveButtons({ draft, locked, edit }: MoveButtonProps) {
    return (
        <div className="trick-row trick-moves">
            {moves.map((move) => (
                <button
                    key={move}
                    disabled={locked || draft.length === 5}
                    onClick={() => edit([...draft, move])}
                >
                    {move}
                </button>
            ))}
            <button disabled={locked || !draft.length} onClick={() => edit(draft.slice(0, -1))}>
                Undo
            </button>
        </div>
    );
}
