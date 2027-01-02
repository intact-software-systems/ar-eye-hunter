import { CatalogueBrand } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { RoomViewer } from '@shared-react/room-viewing/room-viewer.tsx';

import { ShownCheckersBoard } from './checkers-board.tsx';
import { CheckersHelp } from './checkers-help.tsx';
import { colours } from './checkers.ts';
import { decodePublicCheckers, type PublicCheckers } from './public-checkers.ts';

/** Shows a match to somebody outside its room. It loads nothing of the room and needs no account. */
export function CheckersViewer() {
    return (
        <>
            <CatalogueBrand name="Rallar Table" />
            <main className="page">
                <RoomViewer decodeView={decodePublicCheckers} renderView={(match) => <WatchedBoard match={match} />} />
            </main>
        </>
    );
}

function WatchedBoard({ match }: { readonly match: PublicCheckers; }) {
    return (
        <div className="table">
            <div className="play">
                <ShownCheckersBoard board={match.board} />
            </div>
            <aside>
                <div className="table-head">
                    <h1>Checkers</h1>
                </div>
                <p role="status">{toMatchLabel(match)}</p>
                <CheckersHelp />
            </aside>
        </div>
    );
}

function toMatchLabel({ turn, winner }: PublicCheckers): string {
    if (winner === null) {
        return colours[turn] + ' to move';
    }
    return winner === 'draw' ? 'Draw' : colours[winner] + ' won';
}
