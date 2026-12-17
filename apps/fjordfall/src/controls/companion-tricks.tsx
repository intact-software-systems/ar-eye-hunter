import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import type {
    CompanionBond,
    CompanionChoice,
    CompanionTrick,
    TrickMove
} from '../world/companion-choice.ts';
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
    const [sequence, setSequence] = useState<readonly TrickMove[]>([]);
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
            elapsed += Math.max(0, Math.min(250, now - last));
            last = now;
            const index = Math.floor(elapsed / 1000);
            progress.current = (elapsed % 1000) / 1000;
            if (index === sequence.length) {
                setSequence([]);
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
    function perform(moves: readonly TrickMove[]) {
        setSequence(moves);
        advance(0);
        progress.current = 0;
    }
    return { move, progress, perform, cue: move && (step + 1) + '/' + sequence.length + ' · ' + move };
}

function useTrickNavigation(back: Lesson['back'], perform: Playback['perform']) {
    const backButton = useRef<HTMLButtonElement>(null);
    const copyButton = useRef<HTMLButtonElement>(null);
    const [game, play] = useState<CompanionTrick>();
    const [removal, setRemoval] = useState<TrickRemoval>();
    const confirming = removal?.step === 'confirm';
    function goBack() {
        if (game) {
            perform([]);
            play(undefined);
        }
        else if (confirming) {
            setRemoval({ name: removal.name, step: 'keep' });
        }
        else {
            back();
        }
    }
    function copy(trick: CompanionTrick, trigger: HTMLButtonElement) {
        copyButton.current = trigger;
        play(trick);
        perform(trick.moves);
    }
    useLayoutEffect(() => {
        if (game) {
            backButton.current?.focus();
        }
        else {
            copyButton.current?.focus();
            copyButton.current = null;
        }
    }, [game]);
    useLayoutEffect(() => {
        if (!game && !confirming) {
            return;
        }
        const dialog = backButton.current?.closest('dialog');
        function cancel(event: Event) {
            event.preventDefault();
            goBack();
        }
        dialog?.addEventListener('cancel', cancel, true);
        return () => dialog?.removeEventListener('cancel', cancel, true);
    });
    return { backButton, goBack, game, copy, removal, setRemoval };
}

export function CompanionTricks({ drawing, choice, bond, busy, back }: Lesson) {
    const [reduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const { move, progress, perform, cue } = usePerformance();
    const { backButton, goBack, game, ...book } = useTrickNavigation(back, perform);
    return (
        <>
            <div className="row">
                <strong>{drawing.name}{game && ' · ' + game.name}</strong>
                <button ref={backButton} autoFocus onClick={goBack}>Back</button>
            </div>
            <div className="trick-stage">
                <TrickStage drawing={drawing} move={move} progress={progress} reduced={reduced} />
            </div>
            {game && <CopyGame trick={game} cue={cue} perform={perform} reduced={reduced} />}
            <div className="trick-book" hidden={!!game}>
                <TrickBook choice={choice} bond={bond} busy={busy} cue={cue} perform={perform} {...book} />
            </div>
        </>
    );
}

interface Playback {
    readonly cue: string | undefined;
    readonly perform: (moves: readonly TrickMove[]) => void;
}

interface Round extends Playback {
    readonly trick: CompanionTrick;
    readonly reduced: boolean;
}

function CopyGame({ trick, cue, perform, reduced }: Round) {
    const [matched, match] = useState(0);
    const [missed, miss] = useState(false);
    const complete = matched === trick.moves.length;
    function repeat() {
        match(0);
        miss(false);
        perform(trick.moves);
    }
    function tryMove(move: TrickMove) {
        if (move !== trick.moves[matched]) {
            miss(true);
            return;
        }
        miss(false);
        match(matched + 1);
        if (!reduced && matched + 1 === trick.moves.length) {
            perform(['Hop', 'Wiggle']);
        }
    }
    if (complete) {
        return (
            <>
                <strong role="status">Perfect match! ★ {trick.name}</strong>
                <p>{trick.moves.join(' · ')}</p>
                <button className="primary" onClick={repeat}>Play again</button>
            </>
        );
    }
    return (
        <>
            <strong role="status">
                {cue ? 'Watch me · ' + cue : missed ? 'Try that move again' : 'Your turn · Copy me'}
            </strong>
            <p>{trick.moves.map((move, index) => index < matched ? move : '○').join(' · ')}</p>
            <div className="trick-row">
                {moves.map((move) => <button key={move} disabled={!!cue} onClick={() => tryMove(move)}>{move}</button>)}
            </div>
            <button disabled={!!cue} onClick={repeat}>Watch again</button>
        </>
    );
}

interface TrickRemoval {
    readonly name: string;
    readonly step: 'confirm' | 'keep';
}

interface TrickBookProps extends Playback {
    readonly choice: CompanionChoice;
    readonly bond: CompanionBond;
    readonly busy: boolean;
    readonly copy: (trick: CompanionTrick, trigger: HTMLButtonElement) => void;
    readonly removal: TrickRemoval | undefined;
    readonly setRemoval: (removal: TrickRemoval | undefined) => void;
}

function TrickBook({ choice, bond, busy, cue, perform, copy, removal, setRemoval }: TrickBookProps) {
    const tricks = bond.tricks ?? [];
    const locked = busy || !!cue;
    function remember(next: readonly CompanionTrick[]) {
        setRemoval(undefined);
        void choice.choose({ ...bond, tricks: next });
    }
    return (
        <>
            <p role="status">
                {cue ?? (tricks.length ? 'Learned tricks · ' + tricks.length + '/3' : 'Teach me a trick!')}
            </p>
            <TeachTrick
                tricks={tricks}
                locked={locked}
                preview={perform}
                save={(trick) => remember([...tricks, trick])}
            >
                {choice.snapshot().temporary && (
                    <div role="alert">
                        Changes last for this session only.
                        <button disabled={busy} onClick={() => void choice.choose(bond)}>Retry saving</button>
                    </div>
                )}
                {tricks.map((trick) => (
                    <SavedTrick
                        key={trick.name}
                        trick={trick}
                        step={removal?.name === trick.name ? removal.step : undefined}
                        setRemoval={setRemoval}
                        locked={locked}
                        show={() => perform(trick.moves)}
                        copy={copy}
                        forget={() => remember(tricks.filter((item) => item !== trick))}
                    />
                ))}
            </TeachTrick>
        </>
    );
}

interface SavedTrickProps {
    readonly step: TrickRemoval['step'] | undefined;
    readonly setRemoval: (removal: TrickRemoval) => void;
    readonly trick: CompanionTrick;
    readonly locked: boolean;
    readonly show: () => void;
    readonly copy: TrickBookProps['copy'];
    readonly forget: () => void;
}

function SavedTrick({ trick, locked, step, setRemoval, show, copy, forget }: SavedTrickProps) {
    if (step === 'confirm') {
        return (
            <div className="trick-confirm">
                Forget {trick.name}?
                <div className="trick-row">
                    <button autoFocus onClick={() => setRemoval({ name: trick.name, step: 'keep' })}>Keep</button>
                    <button
                        className="forget-trick"
                        disabled={locked}
                        aria-label={'Confirm forget ' + trick.name}
                        onClick={forget}
                    >
                        Forget
                    </button>
                </div>
            </div>
        );
    }
    return (
        <div className="saved-trick">
            <button disabled={locked} onClick={show}>Show {trick.name}</button>
            <button
                disabled={locked}
                aria-label={'Copy ' + trick.name}
                onClick={(event) => copy(trick, event.currentTarget)}
            >
                Copy
            </button>
            <div className="trick-removal">
                <button
                    className="forget-trick"
                    disabled={locked}
                    aria-label={'Forget ' + trick.name}
                    autoFocus={step === 'keep'}
                    onClick={() => setRemoval({ name: trick.name, step: 'confirm' })}
                >
                    Forget
                </button>
            </div>
        </div>
    );
}

interface TeachingControls {
    readonly children: ReactNode;
    readonly tricks: readonly CompanionTrick[];
    readonly locked: boolean;
    readonly preview: (moves: readonly TrickMove[]) => void;
    readonly save: (trick: CompanionTrick) => void;
}

const moves: readonly TrickMove[] = ['Hop', 'Spin', 'Wiggle'];

function TeachTrick({ children, tricks, locked, preview, save }: TeachingControls) {
    const [draft, setDraft] = useState<readonly TrickMove[]>([]);
    const [name, rename] = useState('');
    const title = name.trim();
    const taken = tricks.some((trick) => trick.name.toLowerCase() === title.toLowerCase());
    const full = tricks.length === 3;
    function teach() {
        save({ name: title, moves: draft });
        setDraft([]);
        rename('');
        preview(draft);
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
                        <div className="trick-row trick-moves">
                            {moves.map((move) => (
                                <button
                                    key={move}
                                    disabled={locked || draft.length === 5}
                                    onClick={() => setDraft([...draft, move])}
                                >
                                    {move}
                                </button>
                            ))}
                            <button disabled={locked || !draft.length} onClick={() => setDraft(draft.slice(0, -1))}>
                                Undo
                            </button>
                        </div>
                    </>
                )}
            </div>
            {!full && (
                <div className="trick-row">
                    <button disabled={locked || !draft.length} onClick={() => preview(draft)}>Preview</button>
                    <button className="primary" disabled={locked || !draft.length || !title || taken} onClick={teach}>
                        Teach trick
                    </button>
                </div>
            )}
        </>
    );
}
