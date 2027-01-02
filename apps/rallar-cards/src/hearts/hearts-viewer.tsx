import { CatalogueBrand } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { RoomViewer } from '@shared-react/room-viewing/room-viewer.tsx';

import { publicDescription } from '../../public-description.ts';
import { Rules } from './hand-controls.tsx';
import { HandTable } from './hand-table.tsx';
import { decodePublicHearts, type PublicHearts } from './public-hearts.ts';

/** Shows a match to somebody outside its room. It loads nothing of the room and needs no account. */
export function HeartsViewer() {
    return (
        <div className="game-catalogue">
            <CatalogueBrand name="Rallar Cards" />
            <main className="cards">
                <section className="intro">
                    <h1>{publicDescription.name}</h1>
                </section>
                <RoomViewer decodeView={decodePublicHearts} renderView={(match) => <WatchedHand match={match} />} />
                <Rules />
            </main>
        </div>
    );
}

function WatchedHand({ match }: { readonly match: PublicHearts; }) {
    return match.handNumber === 0
        ? <p role="status">The cards are not dealt yet.</p>
        : <HandTable match={match} role="Watching" />;
}
