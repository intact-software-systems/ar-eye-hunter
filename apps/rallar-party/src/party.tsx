import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';

import { CatalogueBrand, CatalogueCard } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { hasPublicGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';
import { TemporaryGame, type TemporaryGamePlay } from '@shared-react/temporary-game/temporary-game.tsx';
import { readTemporaryGameCourt } from '@shared-web/game/temporary-game-seat.ts';

import { publicArtwork, publicDescription } from '../public-description.ts';
import {
    capacity,
    decodeTriviaView,
    questionCount,
    receivedTriviaAction,
    triviaScope,
    type Letter,
    type TriviaRoundView,
    type TriviaScreen,
    type TriviaView
} from '../trivia.ts';
import { renderPublicTrivia, TriviaRound } from './trivia-round.tsx';
import { useRoundTimer } from './use-round-timer.ts';
import '@shared-react/game-catalogue/game-catalogue.css';
import '@shared-react/game-catalogue/guest-catalogue.css';
import './trivia.css';

const sketchEnabled = import.meta.env.VITE_PARTY_SKETCH === 'true' ||
    import.meta.env.DEV && import.meta.env.VITE_PARTY_SKETCH === undefined;
const Sketch = sketchEnabled ? lazy(() => import('./sketch-entry.tsx')) : undefined;
const drawing = location.pathname === '/sketch';
const court = drawing || hasPublicGameLink(location.search) ? undefined : readTemporaryGameCourt();

const partyGames = {
    title: 'Party games',
    rules: (
        <>
            <h2>Trivia</h2>
            <p>Choose and confirm an answer in 20 seconds. {publicDescription.objective}</p>
            {sketchEnabled && (
                <>
                    <h2>Sketch</h2>
                    <p>Draw a secret word and share the picture. Your partner guesses the word before time runs out.</p>
                </>
            )}
        </>
    ),
    host: {
        title: publicDescription.name,
        category: 'Quiz · Up to ' + capacity + ' players',
        image: publicArtwork,
        description: 'Pick your answer before time runs out.'
    },
    otherGames: sketchEnabled && (
        <CatalogueCard
            image="/sketch.webp"
            title="Sketch"
            category="Drawing · 2 players"
            description="Draw a clue for your friend to guess."
            action="Open Sketch"
            href="/sketch"
        />
    )
};

function Party() {
    if (drawing) {
        return Sketch
            ? (
                <Suspense fallback={<main role="status">Loading Sketch…</main>}>
                    <Sketch />
                </Suspense>
            )
            : (
                <main role="alert">
                    Sketch is unavailable. <a href="/">Trivia</a>
                </main>
            );
    }
    if (court === null) {
        return <main role="alert">This link is invalid. Reopen Trivia from Game Night.</main>;
    }
    return (
        <TemporaryGame
            catalogue={partyGames}
            court={court}
            scope={triviaScope}
            capacity={capacity}
            gameTitle={publicDescription.name}
            hostLabel={'Host ' + publicDescription.name}
            decodeView={decodeTriviaView}
            renderPublic={import.meta.env.VITE_GAME_PUBLICATION === 'true' ? renderPublicTrivia : undefined}
            received={receivedTriviaAction}
        >
            {(play) => <Game {...play} />}
        </TemporaryGame>
    );
}

function Game({ view, pending, send }: TemporaryGamePlay<TriviaView>) {
    const { round, host } = view;
    if (view.screen) {
        return <Question key={view.screen.opens} round={view.screen} />;
    }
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
                phone={{
                    pending,
                    answer: round.answer,
                    confirm: (letter) => send({ ...occurrence, kind: 'answer', letter })
                }}
            />
            <RoundActions court={!!view.court} host={host} round={round} pending={pending} send={send} />
        </>
    );
}

interface RoundActionsProps extends Pick<TemporaryGamePlay<TriviaView>, 'pending' | 'send'> {
    readonly host: boolean;
    readonly court: boolean;
    readonly round: TriviaRoundView;
}

function RoundActions({ host, court, round, pending, send }: RoundActionsProps) {
    const occurrence = { matchId: round.matchId, position: round.position };
    return (
        <footer>
            <span>{round.alias}</span>
            {!court && round.final && !round.ready && (
                <button
                    disabled={pending}
                    onClick={() => send({ ...occurrence, kind: 'ready' })}
                >
                    Play again
                </button>
            )}
            {!court && round.final && round.ready && (host
                ? (
                    <button disabled={pending || !round.canRematch} onClick={() => send({ kind: 'start' })}>
                        Start rematch
                    </button>
                )
                : <span>Ready for rematch</span>)}
            {round.reveal && !round.final && (host || court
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
    );
}

function Lobby({ view, pending, send }: Pick<TemporaryGamePlay<TriviaView>, 'view' | 'pending' | 'send'>) {
    const { host, roster, court } = view;
    return (
        <main>
            <h1>{publicDescription.name}</h1>
            <p>
                {court
                    ? 'Game Night · All six players must join'
                    : 'Private · Invitation only · Up to ' + capacity + ' players'}
            </p>
            <p>{publicDescription.objective}</p>
            <p>Five questions · 20 seconds each</p>
            <h2>Players ({roster.length})</h2>
            <ul>{roster.map((name) => <li key={name}>{name}</li>)}</ul>
            {host || court
                ? (
                    <button
                        className="confirm"
                        disabled={pending || (court ? roster.length !== capacity : roster.length < 2)}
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
    readonly round: TriviaScreen;
    readonly phone?: {
        readonly pending: boolean;
        readonly answer: Letter | null;
        readonly confirm: (letter: Letter) => void;
    };
}

function Question({ round, phone }: QuestionProps) {
    const timer = useRoundTimer(round, !!round.reveal);
    return (
        <TriviaRound
            question={round.question}
            position={round.position}
            total={questionCount}
            phase={round.reveal
                ? { kind: 'reveal', reveal: round.reveal, standings: round.standings }
                : { kind: 'open', timer: typeof timer === 'number' ? timer + 's' : timer }}
            audience={phone
                ? {
                    kind: 'phone',
                    answer: phone.answer ?? undefined,
                    onConfirm: phone.confirm,
                    disabled: phone.pending || typeof timer !== 'number'
                }
                : { kind: 'screen' }}
        />
    );
}

const root = document.getElementById('root');
if (root) {
    createRoot(root).render(
        <div className="game-catalogue">
            <CatalogueBrand name="Rallar Party">
                {drawing && <a href="/">Trivia</a>}
            </CatalogueBrand>
            <div className="party">
                <Party />
            </div>
        </div>
    );
}
