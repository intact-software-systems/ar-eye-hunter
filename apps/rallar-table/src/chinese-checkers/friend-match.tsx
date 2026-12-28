import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { ChineseCheckersBoard } from './chinese-checkers-board.tsx';
import { chineseCheckers } from './chinese-checkers.ts';

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={chineseCheckers} Board={ChineseCheckersBoard} />;
}
