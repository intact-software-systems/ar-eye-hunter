import { catalogue, playerCounts } from '../catalogue.ts';
import { isClassic, type FriendAuthority } from '../private/private-table-rules.ts';
import type { TurnState } from '../table-match.ts';
import type { TableRoom } from '../table-room.ts';
import type { PartyUpdate } from './party-game.ts';

export interface GroupUpdate extends PartyUpdate<TurnState<number>> {
    readonly game: string;
    readonly authority: FriendAuthority;
    readonly serverClassics: boolean;
    readonly series: string;
    readonly proposal?: {
        readonly authority: FriendAuthority;
        readonly id: string;
        readonly game: string;
        readonly version: number;
        readonly matchId: string;
        readonly revision: number;
        readonly agreed: boolean;
        readonly votes: number;
    };
}

export interface ConfirmedView extends GroupUpdate {
    readonly title: TableRoom['game'];
}

export function confirmSeries(
    table: TableRoom,
    previous: ConfirmedView | undefined,
    view: GroupUpdate
): ConfirmedView | undefined {
    const title = catalogue.find((game) => game.id === view?.game);
    if (
        !title || !playerCounts(title).includes(table.count) || typeof view.series !== 'string' ||
        !Number.isInteger(view.seat) || view.seat < 0 || view.seat >= table.count ||
        typeof view.serverClassics !== 'boolean'
    ) {
        return;
    }
    if (!supportsReferee(title.id, view.authority) || view.authority === 'host' && view.match) {
        return;
    }
    if (!previous && table.resuming && table.resuming.series !== view.series) {
        return;
    }
    if (!view.series && (title.id !== table.game.id || view.authority !== table.authority)) {
        return;
    }
    if (previous?.series === view.series && (title.id !== previous.game || view.authority !== previous.authority)) {
        return;
    }
    return { ...view, title };
}

export function supportsReferee(gameId: string, authority: FriendAuthority) {
    return authority === 'server' || authority === 'host' && isClassic(gameId);
}
