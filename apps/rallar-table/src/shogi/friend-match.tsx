import { OnlineMatch, type FriendMatchProps } from '../online/online-match.tsx';
import { isAction, isPosition } from './is-position.ts';
import { ShogiBoard } from './shogi-board.tsx';
import { colours, shogi } from './shogi.ts';

export function FriendMatch(props: FriendMatchProps) {
    return (
        <OnlineMatch
            {...props}
            rules={shogi}
            isAction={isAction}
            isPosition={isPosition}
            colours={colours}
            Board={ShogiBoard}
        />
    );
}
