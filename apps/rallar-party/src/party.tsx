import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';

import { CatalogueBrand, CatalogueCard } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { hasPublicGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';
import {
    TemporaryGame,
    type TemporaryGamePlay,
    type TemporaryGameProps
} from '@shared-react/temporary-game/temporary-game.tsx';
import { readTemporaryGameCourt } from '@shared-web/game/temporary-game-seat.ts';

import {
    beaconArtwork,
    beaconDescription,
    publicArtwork,
    publicDescription
} from '../public-description.ts';
import {
    capacity,
    decodeTriviaView,
    minimumPlayers,
    questionCount,
    receivedTriviaAction,
    triviaScope,
    type Letter,
    type TriviaRoundView,
    type TriviaScreen,
    type TriviaView
} from '../trivia.ts';
import { beaconCards, type BeaconLanguage } from './beacon-catalogue.ts';
import { beaconText, useBeaconLanguage } from './beacon-language.ts';
import { renderPublicTrivia, TriviaRound } from './trivia-round.tsx';
import { useRoundTimer } from './use-round-timer.ts';
import '@shared-react/game-catalogue/game-catalogue.css';
import '@shared-react/game-catalogue/guest-catalogue.css';
import './trivia.css';

const BeaconDash = lazy(() => import('./beacon-entry.tsx'));
const typing = location.pathname === '/beacon-dash';
const Sketch = lazy(() => import('./sketch-entry.tsx'));
const drawing = location.pathname === '/sketch';
const court = typing || drawing || hasPublicGameLink(location.search) ? undefined : readTemporaryGameCourt();

function toPartyCatalogue(language: BeaconLanguage): NonNullable<TemporaryGameProps<TriviaView>['catalogue']> {
    return {
        title: 'Party games',
        rules: (
            <>
                <h2>Trivia</h2>
                <p>Choose and confirm an answer in 20 seconds. {publicDescription.objective}</p>
                <h2>{beaconDescription.name}</h2>
                <p lang={language}>{beaconText[language].objective} {beaconText[language].rules}</p>
                <h2>Sketch</h2>
                <p>Draw a secret word and share the picture. Your partner guesses the word before time runs out.</p>
            </>
        ),
        host: {
            title: publicDescription.name,
            category: 'Quiz · Up to ' + capacity + ' players',
            image: publicArtwork,
            description: 'Pick your answer before time runs out.'
        },
        otherGames: (
            <>
                <div lang={language} style={{ display: 'grid' }}>
                    <CatalogueCard
                        image={beaconArtwork}
                        title={beaconDescription.name}
                        {...beaconCards[language]}
                        href="/beacon-dash"
                    />
                </div>
                <CatalogueCard
                    image="/sketch.webp"
                    title="Sketch"
                    category="Drawing · 2 players"
                    description="Draw a clue for your friend to guess."
                    action="Open Sketch"
                    href="/sketch"
                />
            </>
        )
    };
}

function Party() {
    if (typing) {
        return (
            <Suspense fallback={<main role="status">Beacon Dash…</main>}>
                <BeaconDash />
            </Suspense>
        );
    }
    if (drawing) {
        return (
            <Suspense fallback={<main role="status">Loading Sketch…</main>}>
                <Sketch />
            </Suspense>
        );
    }
    return <TriviaLibrary />;
}

function TriviaLibrary() {
    const { language } = useBeaconLanguage();
    if (court === null) {
        return <main role="alert">This link is invalid. Reopen Trivia from Game Night.</main>;
    }
    return (
        <TemporaryGame
            catalogue={toPartyCatalogue(language)}
            court={court}
            scope={triviaScope}
            capacity={capacity}
            gameTitle={publicDescription.name}
            hostLabel={'Host ' + publicDescription.name}
            decodeView={decodeTriviaView}
            renderPublic={renderPublicTrivia}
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
    if (view.missed) {
        return (
            <p role="status">
                This quiz started without you. Return to Game Night to follow the evening and play the next one.
            </p>
        );
    }
    if (view.waiting) {
        const invitation = view.invitation;
        if (!invitation || invitation.ready) {
            return invitation && host
                ? <StartRematch disabled={pending || !invitation.canRematch} send={send} />
                : <p>Waiting for the next game</p>;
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
                ? <StartRematch disabled={pending || !round.canRematch} send={send} />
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

interface StartRematchProps extends Pick<TemporaryGamePlay<TriviaView>, 'send'> {
    readonly disabled: boolean;
}

function StartRematch({ disabled, send }: StartRematchProps) {
    return <button disabled={disabled} onClick={() => send({ kind: 'start' })}>Start rematch</button>;
}

function Lobby({ view, pending, send }: Pick<TemporaryGamePlay<TriviaView>, 'view' | 'pending' | 'send'>) {
    const { host, roster, court } = view;
    const playersNeeded = Math.max(0, minimumPlayers - roster.length);
    return (
        <main>
            <h1>{publicDescription.name}</h1>
            <p>
                {court
                    ? 'Game Night · ' + minimumPlayers + ' to ' + capacity + ' players'
                    : 'Private · Invitation only · Up to ' + capacity + ' players'}
            </p>
            <p>{publicDescription.objective}</p>
            <p>Five questions · 20 seconds each</p>
            <h2>Players ({roster.length})</h2>
            <ul>{roster.map((name) => <li key={name}>{name}</li>)}</ul>
            {court && (
                <p role="status">
                    {playersNeeded
                        ? playersNeeded + ' more ' + (playersNeeded === 1 ? 'player' : 'players') +
                            ' must open Trivia before the quiz can start.'
                        : 'Anyone here can start. Nobody can join after the quiz starts.'}
                </p>
            )}
            {host || court
                ? (
                    <button
                        className="confirm"
                        disabled={pending || playersNeeded > 0}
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
                {(drawing || typing) && <a href="/">Trivia</a>}
            </CatalogueBrand>
            <div className="party">
                <Party />
            </div>
        </div>
    );
}
