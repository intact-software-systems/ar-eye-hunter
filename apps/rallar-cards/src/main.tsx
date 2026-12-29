import { createRoot } from 'react-dom/client';

import { TemporaryGame } from '@shared-react/temporary-game/temporary-game.tsx';

import { readCourtLaunch } from '@shared-web/browser/rooms/events/court-launch.ts';

import { publicDescription } from '../public-description.ts';
import { HeartsPractice } from './hearts-practice.tsx';
import { HeartsRoom } from './hearts-room.tsx';
import { Rules } from './hearts/hand-controls.tsx';
import { decodeHeartsView, scope } from './hearts/hearts-view.ts';
import './cards.css';

function readLaunch() {
    try {
        const launch = readCourtLaunch();
        return launch ? { ...launch, kind: 'court' as const } : undefined;
    }
    catch {
        return null;
    }
}
const court = readLaunch();
createRoot(document.getElementById('root')!).render(
    court === null
        ? <main role="alert">This link is invalid. Reopen Hearts from Game Night.</main>
        : new URLSearchParams(location.search).has('practice')
        ? <HeartsPractice />
        : (
            <div className="cards">
                <header>
                    <strong>Rallar Cards</strong>
                    <a href="/?practice">Solo practice</a>
                </header>
                <section className="intro">
                    <h1>{publicDescription.name}</h1>
                    <span>Private · {publicDescription.capacity} players</span>
                </section>
                <TemporaryGame
                    court={court}
                    scope={scope}
                    capacity={publicDescription.capacity}
                    hostLabel={'Host ' + publicDescription.name}
                    decodeView={decodeHeartsView}
                >
                    {(play) => <HeartsRoom {...play} />}
                </TemporaryGame>
                <Rules />
            </div>
        )
);
