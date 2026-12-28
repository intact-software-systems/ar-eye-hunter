import { OnlineMatch, type FriendMatchProps } from '../online/online-match.tsx';
import { HexBoard } from './hex-board.tsx';
import { colours, hex } from './hex.ts';
import { isAction, isPosition } from './is-position.ts';

export function FriendMatch(props: FriendMatchProps) {
    return (
        <OnlineMatch
            {...props}
            rules={hex}
            isAction={isAction}
            isPosition={isPosition}
            colours={colours}
            Board={HexBoard}
        />
    );
}
