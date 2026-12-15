import { useEffect, useRef, useState } from 'react';
import type { CompanionBond, CompanionChoice, CompanionTrick, TrickMove } from '../world/companion-choice.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { TrickStage } from './trick-stage.tsx';

interface Lesson {
    readonly drawing: WorldObject;
    readonly choice: CompanionChoice;
    readonly bond: CompanionBond;
    readonly busy: boolean;
    readonly back: () => void;
}

function usePerformance() {
    const [sequence, perform] = useState<readonly TrickMove[]>([]);
    const [step, advance] = useState(0);
    const progress = useRef(0);
    useEffect(() => {
        if (!sequence.length) {
            return;
        }
        let last = performance.now();
        let elapsed = 0;
        let previous = 0;
        let request = requestAnimationFrame(frame);
        function frame(now: number) {
            elapsed += Math.max(0, Math.min(100, now - last));
            last = now;
            const index = Math.floor(elapsed / 1000);
            progress.current = (elapsed % 1000) / 1000;
            if (index === sequence.length) {
                perform([]);
                advance(0);
                return;
            }
            if (index !== previous) {
                previous = index;
                advance(index);
            }
            request = requestAnimationFrame(frame);
        }
        return () => cancelAnimationFrame(request);
    }, [sequence]);
    const move = sequence[step];
    return { move, progress, perform, cue: move && (step + 1) + '/' + sequence.length + ' · ' + move };
}

export function CompanionTricks({ drawing, choice, bond, busy, back }: Lesson) {
    const [reduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const { move, progress, perform, cue } = usePerformance();
    const tricks = bond.tricks ?? [];
    const locked = busy || !!move;
    function remember(next: readonly CompanionTrick[]) {
        void choice.choose({ ...bond, tricks: next });
    }
    return (
        <>
            <div className="row">
                <strong>{drawing.name}</strong>
                <button onClick={back}>Back</button>
            </div>
            <div className="trick-stage">
                <TrickStage drawing={drawing} move={move} progress={progress} reduced={reduced} />
            </div>
            <p role="status">
                {cue ?? (tricks.length ? 'Learned tricks · ' + tricks.length + '/3' : 'Teach me a trick!')}
            </p>
            {choice.snapshot().temporary && (
                <div role="alert">
                    Changes last for this session only.
                    <button disabled={busy} onClick={() => void choice.choose(bond)}>Retry saving</button>
                </div>
            )}
            {tricks.map((trick) => (
                <div className="trick-row" key={trick.name}>
                    <button disabled={locked} onClick={() => perform(trick.moves)}>Show {trick.name}</button>
                    <button
                        disabled={locked}
                        aria-label={'Forget ' + trick.name}
                        onClick={() => remember(tricks.filter((item) => item !== trick))}
                    >
                        Forget
                    </button>
                </div>
            ))}
            {tricks.length < 3 && (
                <TeachTrick
                    tricks={tricks}
                    locked={locked}
                    preview={perform}
                    save={(trick) => remember([...tricks, trick])}
                />
            )}
        </>
    );
}

interface TeachingControls {
    readonly tricks: readonly CompanionTrick[];
    readonly locked: boolean;
    readonly preview: (moves: readonly TrickMove[]) => void;
    readonly save: (trick: CompanionTrick) => void;
}

const moves: readonly TrickMove[] = ['Hop', 'Spin', 'Wiggle'];

function TeachTrick({ tricks, locked, preview, save }: TeachingControls) {
    const [draft, setDraft] = useState<readonly TrickMove[]>([]);
    const [name, rename] = useState('');
    const title = name.trim();
    const taken = tricks.some((trick) => trick.name.toLowerCase() === title.toLowerCase());
    function teach() {
        save({ name: title, moves: draft });
        setDraft([]);
        rename('');
        preview(draft);
    }
    return (
        <>
            <label>
                Trick name<input
                    maxLength={20}
                    value={name}
                    placeholder="Ripple"
                    onChange={(event) => rename(event.target.value)}
                />
            </label>
            {taken && <small role="alert">Choose a different name.</small>}
            <p>{draft.join(' · ') || 'Tap up to five moves in order.'}</p>
            <div className="trick-row">
                {moves.map((move) => (
                    <button
                        key={move}
                        disabled={locked || draft.length === 5}
                        onClick={() => setDraft([...draft, move])}
                    >
                        {move}
                    </button>
                ))}
                <button disabled={locked || !draft.length} onClick={() => setDraft(draft.slice(0, -1))}>Undo</button>
            </div>
            <div className="trick-row">
                <button disabled={locked || !draft.length} onClick={() => preview(draft)}>Preview</button>
                <button className="primary" disabled={locked || !draft.length || !title || taken} onClick={teach}>
                    Teach trick
                </button>
            </div>
        </>
    );
}
