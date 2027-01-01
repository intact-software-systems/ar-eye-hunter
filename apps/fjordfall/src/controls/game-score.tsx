import type { ReactNode } from 'react';

import { SaveAppOffer } from '@shared-react/app-install/save-app-offer.tsx';

import type { Adventure } from '../games/create-adventure.ts';
import { paintings } from '../games/fantasy/fantasy-missions.tsx';
import { standingLabel, type GameStatus } from '../games/game-definition.ts';
import { KeepCrossing } from '../games/keep-crossing.tsx';
import { KeepEnding } from '../games/outcomes/keep-ending.tsx';
import { ReachIslands } from '../home/reach-islands.tsx';
import { PhotoMode } from './album/photo-mode.tsx';
import type { PlayControls } from './play-session.tsx';

interface AdventureScoreProps {
    readonly keepsake?: ReactNode;
    readonly guide?: string;
    readonly companionName?: string;
    readonly adventure: Adventure;
    readonly game: GameStatus;
    readonly replay: () => void;
}

function QuestProgress({ game, guide, companionName, children }: {
    readonly game: GameStatus;
    readonly guide?: string;
    readonly companionName?: string;
    readonly children?: ReactNode;
}) {
    return (
        <section className="game-score adventure-score">
            <details>
                <summary>
                    <strong>{game.progress}</strong>
                    {game.seconds > 0 && <span>· {game.seconds}s</span>}
                    <span className="open-hint">Show hint</span>
                    <span className="close-hint">Hide hint</span>
                    {guide && companionName && (
                        <span className="companion-guide" aria-label="Companion guide" role="group">
                            <b>{companionName}</b> {guide}
                        </span>
                    )}
                </summary>
                <div>{game.instruction}</div>
                {game.inventory.join(' · ')}
                {children}
            </details>
        </section>
    );
}

export function AdventureScore({ keepsake, adventure, game, replay, guide, companionName }: AdventureScoreProps) {
    if (!game.result) {
        return <QuestProgress game={game} guide={guide} companionName={companionName} />;
    }
    const won = game.result === 'solo won';
    const challengeVictories = {
        'The Flooded Village': 'Family safe!',
        'The Broken Bridge': 'Parcel delivered!',
        'The Sleeping Giant': 'The giant wakes!',
        'The Lost Colours': 'Garden restored!'
    };
    const victory = {
        ...challengeVictories,
        'The Lost Lighthouse': 'Lighthouse lit!',
        'The Enchanted Forest': 'The Heart Tree wakes!',
        'The Forgotten Valley': 'Workshop running!',
        'Cloud Kingdom': 'Sky Crown lit!',
        'Dragon Island': 'The dragon wakes!',
        'The Deep Blue': 'The sunken bell rings!',
        Rescue: 'Trout rescued!'
    };
    return (
        <section className="game-score adventure-score">
            <div role="status">
                {won && (adventure === 'The Lost Colours' || adventure === 'The Flooded Village') && (
                    <div>{paintings[adventure]}</div>
                )}
                {won && <strong>{victory[adventure]}</strong>}
                {(!won || !Object.hasOwn(challengeVictories, adventure)) && <div>{game.result} · {game.progress}</div>}
            </div>
            {won && keepsake}
            <button className="primary" onClick={replay}>Replay</button>
            <SaveFjordfall />
        </section>
    );
}

function Keepsake({ adventure, studio, trial }: {
    readonly adventure: Adventure;
    readonly studio: PlayControls['props']['studio'];
    /** A demonstration or a test from the editor, which leaves the player's own world alone. */
    readonly trial: boolean;
}) {
    if (adventure === 'The Broken Bridge' || adventure === 'The Lost Lighthouse') {
        return <KeepCrossing studio={studio} />;
    }
    if ((adventure === 'The Deep Blue' || adventure === 'Cloud Kingdom') && !trial && !studio.room) {
        return <ReachIslands studio={studio} sky={adventure === 'Cloud Kingdom'} />;
    }
    return null;
}

function SaveFjordfall() {
    return <SaveAppOffer app="Fjordfall" without="your worlds and creations" />;
}

function Leaderboard({ game }: { readonly game: GameStatus; }) {
    return (
        <details>
            <summary>Leaderboard</summary>
            {game.scores.map((score) => <div key={score.name}>{score.name} · {score.points}</div>)}
        </details>
    );
}

export function GameScore({ controls, game }: {
    readonly controls: PlayControls;
    readonly game: GameStatus;
}) {
    const { props, session, replay, adventure } = controls;
    const { studio } = props;
    const { hud } = session;
    const state = props.demo ?? studio.snapshot();
    const world = state.testing?.world ?? state.world;
    if (adventure) {
        return (
            <AdventureScore
                adventure={adventure}
                keepsake={<Keepsake adventure={adventure} studio={studio} trial={!!state.testing || !!props.demo} />}
                game={game}
                replay={replay}
                guide={hud.companionGuide}
                companionName={session.companion?.drawing?.name}
            />
        );
    }
    // Objective dialogue replaces the general instructions and must stay in view.
    if (
        !studio.room && !hud.underwater && world.game?.quest && !game.result &&
        game.instruction === world.game.instructions
    ) {
        return (
            <QuestProgress game={game}>
                <Leaderboard game={game} />
            </QuestProgress>
        );
    }
    return (
        <section className="game-score">
            {hud.underwater && <div>{hud.flightHeight}</div>}
            <strong>{game.result || game.instruction}</strong>
            {!studio.room && world.game?.quest && game.result === 'solo won' && (
                <PhotoMode label="Ending postcard" from={session.input} canvas={props.canvas} scene={props.scene} />
            )}
            {world.game?.outcome && game.result && (
                <KeepEnding
                    studio={studio}
                    game={game}
                    theme={world.game.outcome}
                />
            )}
            {world.game?.outcome === 'The Floating Village' && game.result && <div>{game.instruction}</div>}
            <div>{world.game?.outcome ? game.progress : standingLabel(game)}</div>
            {hud.reunion && <button onClick={hud.reunion.dismiss}>Back to play</button>}
            {hud.canReplay && <button className="primary" onClick={replay}>Play again</button>}
            {!world.game?.outcome && <Leaderboard game={game} />}
            {game.inventory.join(' · ')}
            {hud.canReplay && <SaveFjordfall />}
        </section>
    );
}
