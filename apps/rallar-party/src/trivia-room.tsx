import { useMemo } from 'react';

import { RoomMatchNotices, type RoomMatchWords } from '@shared-react/temporary-game/room-match-notices.tsx';
import type { RoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import type { RoomPeople } from '@shared-react/temporary-game/use-room-people.ts';
import type { StartedRoomMatch } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';

import { replayTrivia } from './replay-trivia.ts';
import { TriviaLobby } from './trivia-lobby.tsx';
import { TriviaQuestion } from './trivia-question.tsx';
import { toDueMoveNotices } from './use-due-move.ts';

export interface TriviaRoomProps extends RoomMatch {
    /** Undefined while the page does not know its room. */
    readonly people: RoomPeople | undefined;
    /** A court plays one quiz. Another room plays again. */
    readonly isCourt: boolean;
}

const waitingForReports = 'Waiting for the other players’ pages to confirm the result.';

/** The lobby, the quiz or its result, with what the page waits for. */
export function TriviaRoom(room: TriviaRoomProps) {
    const { view, reconnect, seatEnd } = room;
    const words: RoomMatchWords = {
        game: 'Trivia',
        away: null,
        endings: {
            reporting: view.seat === null ? waitingForReports : 'Saving the result…',
            'report-missing': waitingForReports,
            agreed: 'The players’ pages agree on this result.',
            disputed: 'The players’ pages have different results, so this quiz has none.'
        }
    };
    return (
        <>
            <RoomMatchNotices view={toDueMoveNotices(view)} reconnect={reconnect} seatEnd={seatEnd} words={words} />
            <TriviaStage {...room} />
        </>
    );
}

function TriviaStage(room: TriviaRoomProps) {
    const { status, list } = room.view;
    switch (status) {
        case 'waiting-for-players':
        case 'waiting-for-start':
        case 'opening':
            return room.seatEnd ? null : <TriviaLobby {...room} />;
        case 'rules-differ':
            return null;
        default:
            return list && <StartedTrivia room={room} list={list} />;
    }
}

interface StartedTriviaProps {
    readonly room: TriviaRoomProps;
    readonly list: StartedRoomMatch;
}

function StartedTrivia({ room, list }: StartedTriviaProps) {
    const { view, people, isCourt, seatEnd, playAgain } = room;
    const quiz = useMemo(() => replayTrivia(view.moves, list), [view.moves, list]);
    const isLate = view.seat === null && !seatEnd && people?.isWatching === false;
    return (
        <>
            {isLate
                ? (
                    <p role="status">
                        {isCourt
                            ? 'This quiz started without you. Return to Game Night to follow the evening and play the next one.'
                            : 'Waiting for the next game'}
                    </p>
                )
                : <TriviaQuestion key={list.listId + ':' + quiz.question.position} room={room} quiz={quiz} />}
            {view.canPlayAgain && <button disabled={!view.isConnected} onClick={playAgain}>Play again</button>}
        </>
    );
}
