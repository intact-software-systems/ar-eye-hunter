import { OnlineMatch, type FriendMatchProps } from '../online/online-match.tsx';
import { HnefataflBoard } from './hnefatafl-board.tsx';
import { colours, hnefatafl } from './hnefatafl.ts';
import { isAction, isPosition } from './is-position.ts';

export function FriendMatch(props: FriendMatchProps) {
    return (
        <OnlineMatch
            {...props}
            rules={hnefatafl}
            isAction={isAction}
            isPosition={isPosition}
            colours={colours}
            Board={HnefataflBoard}
        />
    );
}
