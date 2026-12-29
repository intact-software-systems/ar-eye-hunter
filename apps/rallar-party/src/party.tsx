import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { TemporaryGame, type TemporaryGamePlay } from '@shared-react/temporary-game/temporary-game.tsx';
import { rallar } from '@shared-web/browser/rallar.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { tryRunInIntervals } from '@shared/resilience/try-with-policy.ts';

import { capacity, letters, triviaScope, type TriviaRoundView, type TriviaView } from '../trivia.ts';
import { TriviaRound } from './trivia-round.tsx';
import './trivia.css';

function Party() {
    return (
        <TemporaryGame
            scope={triviaScope}
            capacity={capacity}
            hostLabel="Host Trivia"
            decodeView={decodeView}
            received={received}
        >
            {(play) => <Game {...play} />}
        </TemporaryGame>
    );
}

function Game({ view, pending, send }: TemporaryGamePlay<TriviaView>) {
    const { round, host } = view;
    if (view.waiting) {
        const invitation = view.invitation;
        if (!invitation || invitation.ready) {
            return <p>Waiting for the next game</p>;
        }
        const { matchId, position } = invitation;
        return (
            <button disabled={pending} onClick={() => send({ kind: 'ready', matchId, position })}>
                Join next game
            </button>
        );
    }
    if (!round) {
        return <Lobby view={view} pending={pending} send={send} />;
    }
    const occurrence = { matchId: round.matchId, position: round.position };
    return (
        <>
            <Question
                key={round.matchId + round.position}
                round={round}
                pending={pending}
                answer={(letter) => send({ ...occurrence, kind: 'answer', letter })}
            />
            <footer>
                <span>{round.alias}</span>
                {round.final && !round.ready && (
                    <button
                        disabled={pending}
                        onClick={() => send({ ...occurrence, kind: 'ready' })}
                    >
                        Play again
                    </button>
                )}
                {round.final && round.ready && (host
                    ? (
                        <button disabled={pending || !round.canRematch} onClick={() => send({ kind: 'start' })}>
                            Start rematch
                        </button>
                    )
                    : <span>Ready for rematch</span>)}
                {round.reveal && !round.final && (host
                    ? (
                        <button
                            disabled={pending}
                            onClick={() => send({ ...occurrence, kind: 'advance' })}
                        >
                            Next question
                        </button>
                    )
                    : <span>Waiting for the host</span>)}
            </footer>
        </>
    );
}

function Lobby({ view, pending, send }: Pick<TemporaryGamePlay<TriviaView>, 'view' | 'pending' | 'send'>) {
    const { host, roster } = view;
    return (
        <main>
            <h1>Trivia</h1>
            <p>Five questions · 20 seconds each</p>
            <h2>Players ({roster.length})</h2>
            <ul>{roster.map((name) => <li key={name}>{name}</li>)}</ul>
            {host
                ? (
                    <button
                        className="confirm"
                        disabled={pending || roster.length < 2}
                        onClick={() => send({ kind: 'start' })}
                    >
                        Start game
                    </button>
                )
                : <p>Waiting for the host</p>}
        </main>
    );
}
interface QuestionProps {
    readonly round: TriviaRoundView;
    readonly pending: boolean;
    readonly answer: (letter: string) => void;
}

function Question({ round, pending, answer }: QuestionProps) {
    const [timer, setTimer] = useState<string | number>('Checking time');
    useEffect(() => {
        if (round.reveal) {
            return;
        }
        const controller = new AbortController();
        const handler = () => setTimer(readTimer(round));
        void tryRunInIntervals({
            handler,
            signal: controller.signal,
            intervalMsecs: 250,
            retryIntervalMsecs: 0,
            maxAttempts: 1
        })
            .catch(() => {
                if (!controller.signal.aborted) {
                    setTimer('Checking time');
                }
            });
        return () => controller.abort();
    }, [round.opens, round.closes, !!round.reveal]);
    return (
        <TriviaRound
            question={round.question}
            position={round.position}
            total={5}
            phase={round.reveal
                ? { kind: 'reveal', reveal: round.reveal, standings: round.standings }
                : { kind: 'open', timer: typeof timer === 'number' ? timer + 's' : timer }}
            audience={{
                kind: 'phone',
                answer: round.answer ?? undefined,
                onConfirm: answer,
                disabled: pending || typeof timer !== 'number'
            }}
        />
    );
}

function readTimer(round: TriviaRoundView) {
    if (!rallar.isConnected()) {
        return 'Connecting';
    }
    const authority = { maxAuthorityOffsetMs: 0 };
    const close = rallar.compareDeadline(round.closes, authority);
    if (close === 'at-or-after') {
        return 'Time up';
    }
    if (close !== 'before' || rallar.compareDeadline(round.opens, authority) !== 'at-or-after') {
        return 'Checking time';
    }
    const now = rallar.advanced.middleware().serverTime.readWindow().right;
    return now && now.latestEpochMs < round.closes
        ? Math.ceil((round.closes - now.latestEpochMs) / 1000)
        : 'Checking time';
}

function received(view: TriviaView, action: object) {
    if (!('kind' in action)) {
        return false;
    }
    if (view.invitation && action.kind === 'ready') {
        return view.invitation.ready;
    }
    if (action.kind === 'start') {
        return view.round !== null && !view.round.final;
    }
    if (
        !view.round || !('matchId' in action) || action.matchId !== view.round.matchId || !('position' in action) ||
        action.position !== view.round.position
    ) {
        return true;
    }
    return action.kind === 'answer'
        ? !!view.round.answer || !!view.round.reveal
        : action.kind === 'ready' && view.round.ready;
}

function validChoices(value: ApiJsonValue) {
    return isApiJsonObject(value) && letters.every((letter) => typeof value[letter] === 'string');
}
function decodeView(value: ApiJsonValue): TriviaView {
    if (
        !isApiJsonObject(value) || typeof value.host !== 'boolean' || !Array.isArray(value.roster) ||
        !value.roster.every((name) => typeof name === 'string')
    ) {
        throw new TypeError('Invalid Trivia lobby');
    }
    const { round, waiting, invitation } = value;
    if (
        (waiting !== undefined && (waiting !== true || round !== null)) ||
        (invitation !== undefined && (!waiting || !isApiJsonObject(invitation) ||
            typeof invitation.matchId !== 'string' || !Number.isSafeInteger(invitation.position) ||
            typeof invitation.ready !== 'boolean'))
    ) {
        throw new TypeError('Invalid Trivia waiting room');
    }
    if (
        round !== null &&
        (!isApiJsonObject(round) || !isApiJsonObject(round.question) || typeof round.question.prompt !== 'string' ||
            !validChoices(round.question.choices) || typeof round.matchId !== 'string' ||
            !Number.isSafeInteger(round.position) ||
            !Number.isSafeInteger(round.opens) || !Number.isSafeInteger(round.closes) ||
            typeof round.canRematch !== 'boolean' || typeof round.ready !== 'boolean' ||
            typeof round.final !== 'boolean' || !Array.isArray(round.standings) ||
            !round.standings.every((row) =>
                isApiJsonObject(row) && typeof row.alias === 'string' && Number.isSafeInteger(row.rank) &&
                Number.isSafeInteger(row.points)
            ) ||
            typeof round.alias !== 'string' ||
            !(round.answer === null || letters.some((letter) => letter === round.answer)) ||
            !(round.reveal === null ||
                isApiJsonObject(round.reveal) && typeof round.reveal.explanation === 'string' &&
                    letters.some((letter) => isApiJsonObject(round.reveal) && letter === round.reveal.correct)))
    ) {
        throw new TypeError('Invalid Trivia round');
    }
    return value as typeof value & TriviaView;
}

const root = document.getElementById('root');
if (root) {
    createRoot(root).render(<Party />);
}
