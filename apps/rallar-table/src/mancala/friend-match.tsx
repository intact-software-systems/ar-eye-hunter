import { OnlineMatch, type FriendMatchProps } from '../online/online-match.tsx';
import { isAction, isPosition } from './is-position.ts';
import { MancalaBoard } from './mancala-board.tsx';
import { colours, mancala } from './mancala.ts';

export function FriendMatch(props: FriendMatchProps) {
    return (
        <OnlineMatch
            {...props}
            rules={mancala}
            colours={colours}
            Board={MancalaBoard}
            isAction={isAction}
            isPosition={isPosition}
        />
    );
}
