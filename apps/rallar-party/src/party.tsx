import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';

import { CatalogueBrand, CatalogueCard } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { GuestEntry, SeatedGame, type GuestCatalogue } from '@shared-react/temporary-game/temporary-game.tsx';
import { readTemporaryGameCourt } from '@shared-web/game/temporary-game-seat.ts';

import {
    beaconArtwork,
    beaconDescription,
    publicArtwork,
    publicDescription,
    triviaRoom
} from '../public-description.ts';
import { beaconCards, type BeaconLanguage } from './beacon-catalogue.ts';
import { beaconText, useBeaconLanguage } from './beacon-language.ts';
import { TriviaSeat } from './trivia/trivia-seat.tsx';
import '@shared-react/game-catalogue/game-catalogue.css';
import '@shared-react/game-catalogue/guest-catalogue.css';
import './trivia.css';

const BeaconDash = lazy(() => import('./beacon-entry.tsx'));
const typing = location.pathname === '/beacon-dash';
const Sketch = lazy(() => import('./sketch-entry.tsx'));
const drawing = location.pathname === '/sketch';
const court = typing || drawing ? undefined : readTemporaryGameCourt();

function toPartyCatalogue(language: BeaconLanguage): GuestCatalogue {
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
            category: 'Quiz · Up to ' + publicDescription.capacity + ' players',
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
        <GuestEntry
            court={court}
            scope={triviaRoom.scope}
            capacity={publicDescription.capacity}
            hostLabel={'Host ' + publicDescription.name}
            catalogue={toPartyCatalogue(language)}
        >
            {(entry) => (
                <SeatedGame entry={entry} scope={triviaRoom.scope}>
                    {(seat) => <TriviaSeat seat={seat} />}
                </SeatedGame>
            )}
        </GuestEntry>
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
