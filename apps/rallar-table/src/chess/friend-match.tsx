import { OnlineMatch, type FriendMatchProps } from '../online/online-match.tsx';
import { ChessBoard } from './chess-board.tsx';
import { chess, colours } from './chess.ts';
import { isAction, isPosition } from './is-position.ts';

export function FriendMatch(props: FriendMatchProps) {
    return (
        <OnlineMatch
            {...props}
            rules={chess}
            isAction={isAction}
            isPosition={isPosition}
            colours={colours}
            Board={ChessBoard}
        />
    );
}
