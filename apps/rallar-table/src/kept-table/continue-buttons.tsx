import type { FriendVisit } from '../game-night/game-night-navigation.ts';
import { checkersGame } from '../games.ts';

interface ContinueButtonsProps {
    readonly tables: readonly FriendVisit[];
    open(table: FriendVisit): void;
}

export function ContinueButtons({ tables, open }: ContinueButtonsProps) {
    return tables.map((table, index) => (
        <button
            key={table.groupId}
            className={index === 0 ? 'primary' : undefined}
            onClick={() => open(table)}
        >
            {'Continue ' + checkersGame.name + (index === 0 ? '' : ' · earlier game ' + index)}
        </button>
    ));
}
