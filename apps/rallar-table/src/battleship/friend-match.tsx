import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { BattleshipBoard } from './battleship-board.tsx';
import { battleship } from './battleship.ts';

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={battleship} Board={BattleshipBoard} />;
}
