import { OnlineMatch, type FriendMatchProps } from '../online/online-match.tsx';
import { CheckersBoard } from './checkers-board.tsx';
import { checkers, colours } from './checkers-game.tsx';
import { isPath, isPosition } from './is-position.ts';

export function FriendMatch(props: FriendMatchProps) {
    return (
        <OnlineMatch
            {...props}
            rules={checkers}
            isAction={isPath}
            isPosition={isPosition}
            colours={colours}
            Board={CheckersBoard}
        />
    );
}
