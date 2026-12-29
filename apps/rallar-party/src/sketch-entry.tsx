import { useEffect, useState } from 'react';

import { TemporaryGame, type TemporaryGamePlay } from '@shared-react/temporary-game/temporary-game.tsx';
import {
    decodeSketchView,
    guesses,
    isGuess,
    roundLength,
    sketchCapacity,
    sketchScope,
    type SketchRound,
    type SketchView
} from '../sketch.ts';
import { DrawingPad, type DraftControls, type SketchDraft } from './drawing-pad.tsx';
import { useRoundTimer } from './use-round-timer.ts';
import './sketch.css';

export default function SketchEntry() {
    const [draft, setDraft] = useState<SketchDraft>();
    if (location.search && !new URLSearchParams(location.search).has('game')) {
        return <main role="alert">Sketch is private. Open a player or watcher invitation.</main>;
    }
    return (
        <TemporaryGame
            scope={sketchScope}
            capacity={sketchCapacity}
            gameTitle="Sketch"
            hostLabel="Host Sketch"
            decodeView={decodeSketchView}
        >
            {(play) => <SketchGame {...play} draft={draft} setDraft={setDraft} />}
        </TemporaryGame>
    );
}

interface GameProps extends TemporaryGamePlay<SketchView>, DraftControls {}

function SketchGame(play: GameProps) {
    const { view, pending, send } = play;
    const { role, ready, round } = view;
    const { setDraft } = play;
    const drawing = role === 'artist' && round?.outcome === 'open' && !round.pixels;
    useEffect(() => {
        if (!drawing) {
            setDraft(undefined);
        }
    }, [drawing, setDraft]);
    if (role === 'waiting') {
        return <main>This round is reserved for the original players.</main>;
    }
    return (
        <main className="sketch">
            <h1>{role === 'watcher' ? 'Watching Sketch' : 'Sketch'}</h1>
            {round ? <Round {...play} round={round} /> : (
                <>
                    <p>Two players · {roundLength / 60000} minutes · One private drawing</p>
                    <p>
                        The host draws a secret word and shares the finished picture. Their partner has {guesses}{' '}
                        guesses. Solve it together for one point.
                    </p>
                    {role === 'artist'
                        ? (
                            <>
                                <p>{ready ? 'Your partner is here.' : 'Invite a partner to get started.'}</p>
                                <button
                                    className="confirm"
                                    disabled={pending || !ready}
                                    onClick={() => send({ kind: 'start' })}
                                >
                                    Start drawing
                                </button>
                            </>
                        )
                        : <p>Waiting for the host to start.</p>}
                </>
            )}
        </main>
    );
}

interface RoundProps extends GameProps {
    readonly round: SketchRound;
}

function Round({ round, view, pending, send, draft, setDraft, roomRef }: RoundProps) {
    const closed = round.outcome !== 'open';
    const timer = useRoundTimer(round, closed);
    const remaining = guesses - round.attempts;
    const disabled = pending || typeof timer !== 'number';
    return (
        <>
            <RoundHeader outcome={round.outcome} role={view.role} timer={timer} />
            {view.prompt && (
                <p className="prompt">
                    {closed ? 'The word was' : 'Draw'} <strong data-testid="prompt">{view.prompt}</strong>
                </p>
            )}
            {round.pixels
                ? (
                    <div className="drawing" role="img" aria-label="Shared drawing">
                        {Array.from(round.pixels, (pixel, index) => <span key={index} data-ink={pixel === '1'} />)}
                    </div>
                )
                : !closed && (view.role === 'artist'
                    ? (
                        <DrawingPad
                            draft={draft}
                            setDraft={setDraft}
                            groupId={roomRef.groupId}
                            opens={round.opens}
                            disabled={disabled}
                            share={(pixels) => send({ kind: 'share', pixels })}
                        />
                    )
                    : <p>Waiting for the drawing…</p>)}
            {!closed && round.pixels && (
                <p aria-live="polite">
                    {round.attempts > 0 ? 'Try again. ' : ''}
                    {remaining} {remaining === 1 ? 'guess' : 'guesses'} left
                </p>
            )}
            {!closed && round.pixels && view.role === 'guesser' && <GuessForm disabled={disabled} send={send} />}
        </>
    );
}

interface RoundHeaderProps {
    readonly outcome: SketchRound['outcome'];
    readonly role: SketchView['role'];
    readonly timer: string | number;
}
function RoundHeader({ outcome, role, timer }: RoundHeaderProps) {
    if (outcome === 'open') {
        return (
            <header>
                <strong>{role === 'artist' ? 'Artist' : role === 'guesser' ? 'Guesser' : 'Watcher'}</strong>
                <b>{typeof timer === 'number' ? timer + 's' : timer}</b>
            </header>
        );
    }
    const result = { solved: 'Solved · 1 point', timeout: 'Time up · 0 points', missed: 'Out of guesses · 0 points' };
    return <h2>{result[outcome]}</h2>;
}

interface GuessFormProps {
    readonly disabled: boolean;
    readonly send: GameProps['send'];
}
function GuessForm({ disabled, send }: GuessFormProps) {
    const [guess, setGuess] = useState('');
    const word = guess.toLowerCase().trim();
    return (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                if (!disabled && isGuess(word)) {
                    send({ kind: 'guess', word });
                    setGuess('');
                }
            }}
        >
            <label>
                Your guess<input
                    value={guess}
                    maxLength={24}
                    autoComplete="off"
                    onChange={(event) => setGuess(event.target.value)}
                />
            </label>
            <button className="confirm" disabled={disabled || !isGuess(word)}>Guess</button>
        </form>
    );
}
