import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';

import { publicDescription } from '../../public-description.ts';
import { playerNames } from '../../trivia.ts';
import type { TriviaRoomProps } from './trivia-room.tsx';

const { name, objective, capacity, minimumPlayers } = publicDescription;

/** Before a quiz: who is here, and the start. */
export function TriviaLobby({ view, start, isCourt }: TriviaRoomProps) {
    const players = view.presentPlayerIds;
    return (
        <main>
            <h1>{name}</h1>
            <p>
                {isCourt
                    ? 'Game Night · ' + minimumPlayers + ' to ' + capacity + ' players'
                    : 'Private · Invitation only · Up to ' + capacity + ' players'}
            </p>
            <p>{objective}</p>
            <p>Five questions · 20 seconds each</p>
            <h2>Players ({players.length})</h2>
            <ul>{players.map((id, index) => <li key={id}>{playerNames[index]}</li>)}</ul>
            <p role="status">{toStartNotice(view.status === 'opening', players, isCourt)}</p>
            {view.refusal && view.status === 'waiting-for-start' && (
                <p role="alert">The quiz did not start. Try again.</p>
            )}
            {!view.isWatching && (
                <button className="confirm" disabled={!view.canStart} onClick={start}>Start game</button>
            )}
        </main>
    );
}

function toStartNotice(
    isOpening: boolean,
    players: RoomMatchView['presentPlayerIds'],
    isCourt: boolean
): string {
    const playersNeeded = minimumPlayers - players.length;
    if (isOpening) {
        return 'Starting the quiz…';
    }
    if (playersNeeded > 0) {
        return playersNeeded + ' more ' + (playersNeeded === 1 ? 'player' : 'players') + ' must ' +
            (isCourt ? 'open Trivia' : 'join') + ' before the quiz can start.';
    }
    return isCourt ? 'Anyone here can start. Nobody can join after the quiz starts.' : 'Any player here can start.';
}
