import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode,
    type RefObject
} from 'react';

import type {
    CompanionBond,
    CompanionChoice,
    CompanionTrick,
    TrickMove
} from '../world/companion-choice.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import {
    chooseTrick,
    clearTrickPreference,
    forgetTrick
} from '../world/trick-preference.ts';
import { TrickStage } from './trick-stage.tsx';

interface Lesson {
    readonly drawing: WorldObject;
    readonly choice: CompanionChoice;
    readonly bond: CompanionBond;
    readonly busy: boolean;
    readonly back: () => void;
}

interface TrickPlaybackRequest {
    readonly moves: readonly TrickMove[];
    readonly mode: 'edit' | 'replay';
    readonly first: number;
}

export function useTrickPlayback() {
    const [request, start] = useState<TrickPlaybackRequest>();
    const [step, advance] = useState(0);
    const progress = useRef(0);
    useEffect(() => {
        if (!request) {
            return;
        }
        return startTrickPlayback(request, progress, { advance, stop: () => start(undefined) });
    }, [request]);

    function playMoves(moves: readonly TrickMove[], mode: TrickPlaybackRequest['mode'] = 'replay') {
        const first = mode === 'edit' ? moves.length - 1 : 0;
        start(moves.length ? { moves, mode, first } : undefined);
        advance(first);
        progress.current = 0;
    }
    const move = request?.moves[step];
    const cue = request && (step + 1) + '/' + request.moves.length + ' · ' + move;
    return { step, move, progress, playMoves, cue, replaying: request?.mode === 'replay' };
}

interface TrickPlaybackEvents {
    readonly advance: (index: number) => void;
    readonly stop: () => void;
}

function startTrickPlayback(request: TrickPlaybackRequest, progress: RefObject<number>, events: TrickPlaybackEvents) {
    const { moves, first } = request;
    let last = performance.now();
    let elapsed = 0;
    let index = first;
    let frame = requestAnimationFrame(tick);
    function tick(now: number) {
        elapsed += Math.max(0, Math.min(250, now - last));
        last = now;
        if (elapsed >= 1000) {
            elapsed -= 1000;
            index++;
            if (index === moves.length) {
                events.stop();
                return;
            }
            events.advance(index);
        }
        progress.current = elapsed / 1000;
        frame = requestAnimationFrame(tick);
    }
    return () => cancelAnimationFrame(frame);
}

function useTrickNavigation(back: Lesson['back'], playMoves: Playback['playMoves'], busy: boolean) {
    const backButton = useRef<HTMLButtonElement>(null);
    const copyButton = useRef<HTMLButtonElement>(null);
    const [game, play] = useState<CompanionTrick>();
    const [removal, setRemoval] = useState<TrickRemoval>();
    const confirming = removal?.step === 'confirm';
    function goBack() {
        if (game) {
            playMoves([]);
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
        playMoves(trick.moves);
    }
    useLayoutEffect(() => {
        if (game) {
            backButton.current?.focus();
        }
    }, [game]);
    useLayoutEffect(() => {
        if (game || busy) {
            return;
        }
        copyButton.current?.focus();
        copyButton.current = null;
    }, [game, busy]);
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
    const { move, progress, playMoves, cue, replaying } = useTrickPlayback();
    const { backButton, goBack, game, copy, ...book } = useTrickNavigation(back, playMoves, busy);
    function rememberPlay(trick: CompanionTrick) {
        const next = chooseTrick(bond, trick.name);
        if (next !== bond) {
            void choice.choose(next);
        }
    }
    return (
        <>
            <div className="row">
                <strong>{drawing.name}{game && ' · ' + game.name}</strong>
                <button ref={backButton} autoFocus onClick={goBack}>Back</button>
            </div>
            <div className="trick-stage">
                <TrickStage drawing={drawing} move={move} progress={progress} reduced={reduced} />
            </div>
            {game && (
                <CopyGame
                    trick={game}
                    cue={cue}
                    playMoves={playMoves}
                    reduced={reduced}
                    again={() => rememberPlay(game)}
                />
            )}
            <div className="trick-book" hidden={!!game}>
                <TrickBook
                    choice={choice}
                    bond={bond}
                    busy={busy}
                    replaying={replaying}
                    cue={cue}
                    playMoves={playMoves}
                    show={(trick) => {
                        rememberPlay(trick);
                        playMoves(trick.moves);
                    }}
                    copy={(trick, trigger) => {
                        rememberPlay(trick);
                        copy(trick, trigger);
                    }}
                    {...book}
                />
            </div>
        </>
    );
}

interface Playback {
    readonly cue: string | undefined;
    readonly playMoves: (moves: readonly TrickMove[], mode?: TrickPlaybackRequest['mode']) => void;
}

interface Round extends Playback {
    readonly trick: CompanionTrick;
    readonly reduced: boolean;
    readonly again: () => void;
}

function CopyGame({ trick, cue, playMoves, reduced, again }: Round) {
    const [matched, match] = useState(0);
    const [missed, miss] = useState(false);
    const complete = matched === trick.moves.length;
    const turn = missed ? 'Try that move again' : 'Your turn · Copy me';
    function repeat() {
        if (complete) {
            again();
        }
        match(0);
        miss(false);
        playMoves(trick.moves);
    }
    function tryMove(move: TrickMove) {
        if (move !== trick.moves[matched]) {
            miss(true);
            return;
        }
        miss(false);
        match(matched + 1);
        if (!reduced && matched + 1 === trick.moves.length) {
            playMoves(['Hop', 'Wiggle']);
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
                {cue ? 'Watch me · ' + cue : turn}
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
    readonly replaying: boolean;
    readonly choice: CompanionChoice;
    readonly bond: CompanionBond;
    readonly busy: boolean;
    readonly show: (trick: CompanionTrick) => void;
    readonly copy: (trick: CompanionTrick, trigger: HTMLButtonElement) => void;
    readonly removal: TrickRemoval | undefined;
    readonly setRemoval: (removal: TrickRemoval | undefined) => void;
}

function useTrickVisibility(favourite: string | undefined, temporary: boolean, busy: boolean) {
    const invite = useRef<HTMLButtonElement>(null);
    const retry = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        if (!temporary) {
            invite.current?.scrollIntoView({ block: 'nearest' });
        }
    }, [favourite, temporary]);
    useLayoutEffect(() => {
        retry.current?.focus();
    }, [temporary, busy]);
    return { invite, retry };
}

function TrickBook({ choice, bond, replaying, busy, cue, playMoves, show, copy, removal, setRemoval }: TrickBookProps) {
    const tricks = bond.tricks ?? [];
    const favourite = tricks.find((trick) => trick.name === bond.trickPreference?.favourite);
    const summary = tricks.length ? 'Learned tricks · ' + tricks.length + '/3' : 'Teach me a trick!';
    const locked = busy || replaying;
    const temporary = choice.snapshot().temporary;
    const { invite, retry } = useTrickVisibility(favourite?.name, temporary, busy);

    function remember(next: CompanionBond) {
        setRemoval(undefined);
        void choice.choose(next);
    }
    return (
        <>
            <p role="status">{cue ?? summary}</p>
            <TeachTrick
                tricks={tricks}
                locked={locked}
                playMoves={playMoves}
                save={(trick) => remember({ ...bond, tricks: [...tricks, trick] })}
            >
                {temporary && (
                    <div role="alert">
                        Changes last for this session only.
                        <button ref={retry} disabled={busy} onClick={() => void choice.choose(bond)}>
                            Retry saving
                        </button>
                    </div>
                )}
                {favourite && (
                    <div className="trick-row">
                        <button
                            ref={invite}
                            disabled={locked}
                            onClick={(event) => copy(favourite, event.currentTarget)}
                        >
                            Play {favourite.name} again?
                        </button>
                        <button disabled={locked} onClick={() => remember(clearTrickPreference(bond))}>
                            Clear favourite
                        </button>
                    </div>
                )}
                {tricks.map((trick) => (
                    <SavedTrick
                        key={trick.name}
                        trick={trick}
                        step={removal?.name === trick.name ? removal.step : undefined}
                        setRemoval={setRemoval}
                        locked={locked}
                        show={() => show(trick)}
                        copy={copy}
                        forget={() => remember(forgetTrick(bond, trick.name))}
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
    readonly playMoves: Playback['playMoves'];
    readonly save: (trick: CompanionTrick) => void;
}

const moves: readonly TrickMove[] = ['Hop', 'Spin', 'Wiggle'];

function TeachTrick({ children, tricks, locked, playMoves, save }: TeachingControls) {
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
