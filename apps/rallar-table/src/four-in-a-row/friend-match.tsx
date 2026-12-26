import { OnlineMatch, type FriendMatchProps } from '../online/online-match.tsx';
import { FourInARowBoard } from './four-in-a-row-board.tsx';
import { colours, fourInARow } from './four-in-a-row.ts';
import { isAction, isPosition } from './is-position.ts';

export function FriendMatch(props: FriendMatchProps) {
    return (
        <OnlineMatch
            {...props}
            rules={fourInARow}
            isAction={isAction}
            isPosition={isPosition}
            colours={colours}
            Board={FourInARowBoard}
        />
    );
}
