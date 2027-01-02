import type { FriendVisit } from '../game-night/game-night-navigation.ts';
import { checkersGame } from '../games.ts';
import type { RunningTable } from './running-tables.ts';

interface ContinueButtonsProps {
    readonly tables: readonly RunningTable[];
    open(table: FriendVisit): void;
}

export function ContinueButtons({ tables, open }: ContinueButtonsProps) {
    return tables.map((table, index) => (
        <button
            key={table.visit.groupId}
            className={index === 0 ? 'primary' : undefined}
            onClick={() => open(table.visit)}
        >
            {toLabel(table)}
        </button>
    ));
}

function toLabel({ friend, openedAtEpochMs }: RunningTable): string {
    const opened = openedAtEpochMs !== undefined &&
        new Date(openedAtEpochMs).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    return 'Continue ' + checkersGame.name + (friend ? ' with ' + friend : '') + (opened ? ' · opened ' + opened : '');
}
