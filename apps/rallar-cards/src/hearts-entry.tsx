import { hasPublicGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';
import { TemporaryGame } from '@shared-react/temporary-game/temporary-game.tsx';
import { readTemporaryGameCourt } from '@shared-web/game/temporary-game-seat.ts';

import { publicDescription } from '../public-description.ts';
import { HeartsPractice } from './hearts-practice.tsx';
import { HeartsRoom, renderPublicHearts } from './hearts-room.tsx';
import { Rules } from './hearts/hand-controls.tsx';
import { decodeHeartsView, scope } from './hearts/hearts-view.ts';

const watching = hasPublicGameLink(location.search);
const court = watching ? undefined : readTemporaryGameCourt();

export default function HeartsEntry({ eightsEnabled }: { readonly eightsEnabled: boolean; }) {
    return (
        court === null
            ? <main role="alert">This link is invalid. Reopen Hearts from Game Night.</main>
            : !watching && new URLSearchParams(location.search).has('practice')
            ? <HeartsPractice />
            : (
                <div className="cards">
                    <header>
                        <strong>Rallar Cards</strong>
                        {eightsEnabled && !watching && !court && <a href="/eights">Crazy Eights</a>}
                        <a href="/?practice">Solo practice</a>
                    </header>
                    <section className="intro">
                        <h1>{publicDescription.name}</h1>
                        {!watching && <span>Private by default · {publicDescription.capacity} players</span>}
                    </section>
                    <TemporaryGame
                        court={court}
                        scope={scope}
                        capacity={publicDescription.capacity}
                        gameTitle={publicDescription.name}
                        hostLabel={'Host ' + publicDescription.name}
                        decodeView={decodeHeartsView}
                        renderPublic={import.meta.env.VITE_GAME_PUBLICATION === 'true' ? renderPublicHearts : undefined}
                    >
                        {(play) => <HeartsRoom {...play} />}
                    </TemporaryGame>
                    <Rules />
                </div>
            )
    );
}
