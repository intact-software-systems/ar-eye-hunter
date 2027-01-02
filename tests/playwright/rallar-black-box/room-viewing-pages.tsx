import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { RoomViewer } from '@shared-react/room-viewing/room-viewer.tsx';
import { RoomViewingPanel } from '@shared-react/room-viewing/room-viewing-panel.tsx';
import { useRoomViewing } from '@shared-react/room-viewing/use-room-viewing.ts';
import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import type { PageRallar } from './room-player-page.ts';

interface ShownGame {
    readonly subjectId: string;
    readonly score: string;
    /** Only its player may see it. */
    readonly hand: string;
}

interface PlayerPageProps {
    readonly rallar: PageRallar;
    readonly room: GroupRef;
    readonly game: ShownGame;
}

/** Draws a player's page with the shared parts. Answers what shows another state of the game on it. */
export function mountPlayerPage(rallar: PageRallar, room: GroupRef): (game: ShownGame) => void {
    const root = createRoot(document.body);
    return (game) =>
        root.render(
            <StrictMode>
                <PlayerPage rallar={rallar} room={room} game={game} />
            </StrictMode>
        );
}

function PlayerPage({ rallar, room, game }: PlayerPageProps) {
    const viewing = useRoomViewing({ browser: rallar, room, toView, subjectId: game.subjectId, state: game });
    return (
        <RoomViewingPanel
            viewing={viewing}
            whatViewersSee="Viewers see the score. They see no hands."
            viewerPage={location.pathname}
        />
    );
}

function toView({ score }: ShownGame): ApiJsonObject {
    return { score };
}

export function mountViewerPage(apiBaseUrl: string): void {
    configureApiClient({ apiBaseUrl });
    createRoot(document.body).render(
        <StrictMode>
            <RoomViewer decodeView={decodeScore} renderView={(score) => <output>Score {score}</output>} />
        </StrictMode>
    );
}

function decodeScore({ score }: ApiJsonObject): string {
    if (typeof score !== 'string') {
        throw new TypeError('A view without a score');
    }
    return score;
}
