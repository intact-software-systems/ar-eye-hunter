import type { GamePublication } from '@shared/api/discovery/game-publication.ts';

import type { RoomGuestRequest } from '@shared/api/room-guests/room-guest-seat.ts';
import { authorizationDenied } from '../http/request-auth-service.ts';
import type { PSqlSql } from '../postgres/p-sql-sql.ts';
import {
    computeRuntimeStateObservations,
    type RuntimeStateObservation
} from '../runtime-state/observation/runtime-state-observation.ts';
import { readRuntimeStateObservationsCurrent } from '../runtime-state/postgres/read-runtime-state-observations-current.ts';
import type { RuntimeStateEntry, RuntimeStateRepositoryLike } from '../runtime-state/runtime-state-repository.ts';
import {
    readPublicationAudience,
    type PublicationAccount,
    type PublicationAudienceDependencies
} from './game-publication-audience.ts';
import { toPublicationSettings, type PublicationRecord } from './game-publication-policy.ts';
import {
    decodePublicationRecord,
    GAME_PUBLICATION_PAGE_SIZE,
    GAME_PUBLICATIONS_NAMESPACE,
    readListedGames,
    type StoredPublication
} from './persistence/game-publication-record.ts';
import { readPublicationMatch, type PublicationMatchRead } from './read-publication-match.ts';
import type { TemporaryGameService } from './temporary-game.ts';

export interface PublicationReaderDependencies extends PublicationAudienceDependencies {
    readonly database: PSqlSql;
    readonly game: Pick<TemporaryGameService<never>, 'readPublication'>;
    readonly runtime: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch' | 'findEntry'>;
}

interface AuthorizedGame {
    readonly publication: GamePublication;
    readonly view: object;
    readonly deadline: number;
    readonly observations: readonly RuntimeStateObservation[];
}

interface PlayerPublication {
    readonly game: PublicationMatchRead;
    readonly entry: RuntimeStateEntry | null;
    readonly record: PublicationRecord | null;
}

export async function readPlayerPublication(
    dependencies: PublicationReaderDependencies,
    guest: RoomGuestRequest
): Promise<PlayerPublication | null> {
    const game = await readPublicationMatch(dependencies.game, guest.roomRef, guest);
    if (!game) {
        return null;
    }
    const { key } = game.match;
    const entry = await dependencies.runtime.findEntry(GAME_PUBLICATIONS_NAMESPACE, key) ?? null;
    const record = entry && entry.expireAtTimestamp > dependencies.now()
        ? decodePublicationRecord(guest.roomRef, entry)
        : null;
    return { game, entry, record };
}

export async function readGamePublicationSettings(
    dependencies: PublicationReaderDependencies,
    guest: RoomGuestRequest
) {
    const read = await readPlayerPublication(dependencies, guest);
    if (!read) {
        return null;
    }
    const { game, entry, record } = read;
    const observations = computeRuntimeStateObservations([
        ...game.observations,
        { namespace: GAME_PUBLICATIONS_NAMESPACE, key: game.match.key, entry }
    ]);
    if (
        !await readRuntimeStateObservationsCurrent(dependencies.database, observations) ||
        dependencies.now() >= game.deadline
    ) {
        return null;
    }
    return toPublicationSettings(game.match, record, guest.sessionId);
}

export async function readGamePublications(dependencies: PublicationReaderDependencies, viewer: PublicationAccount) {
    const visible: AuthorizedGame[] = [];
    let afterKey: string | null = null;
    // The display limit applies to live authorized matches, not to retained approval records.
    while (visible.length < GAME_PUBLICATION_PAGE_SIZE && dependencies.now() < viewer.expiresAtEpochMs) {
        const rows = await readListedGames(dependencies.database, dependencies.scope, { afterKey });
        const games = await Promise.all(rows.map((row) => readAuthorizedGame(dependencies, viewer, row)));
        visible.push(...games.filter((game) => game !== null).slice(0, GAME_PUBLICATION_PAGE_SIZE - visible.length));
        if (rows.length < GAME_PUBLICATION_PAGE_SIZE) {
            break;
        }
        afterKey = rows[rows.length - 1].entry.key;
    }
    if (!visible.length || !await stillAuthorized(dependencies, visible)) {
        return { publications: [] };
    }
    return { publications: visible.map((game) => game.publication) };
}

export async function readGamePublicationView(
    dependencies: PublicationReaderDependencies,
    viewer: PublicationAccount,
    request: { id: string; mode: 'watch' | 'exhibition'; }
) {
    const [row] = await readListedGames(dependencies.database, dependencies.scope, { id: request.id });
    const game = row && row.record[request.mode] && await readAuthorizedGame(dependencies, viewer, row);
    if (!game || !await stillAuthorized(dependencies, [game])) {
        throw authorizationDenied('Game unavailable');
    }
    return { view: game.view };
}

async function readAuthorizedGame(
    dependencies: PublicationReaderDependencies,
    viewer: PublicationAccount,
    stored: StoredPublication
): Promise<AuthorizedGame | null> {
    const { ref, entry, record } = stored;
    const game = await readPublicationMatch(dependencies.game, ref, null);
    if (
        !game?.match.online || !record.id || game.match.occurrence !== record.occurrence ||
        !toPublicationSettings(game.match, record, game.match.host).published
    ) {
        return null;
    }
    const audience = await readPublicationAudience(dependencies, viewer, record.consents.map((row) => row.principalId));
    if (!audience.permitted) {
        return null;
    }
    const aliases = record.consents.flatMap((row) => row.alias ? [row.alias] : []).sort();
    return {
        publication: { id: record.id, aliases, watch: record.watch, exhibition: record.exhibition },
        view: game.view,
        deadline: Math.min(entry.expireAtTimestamp, game.deadline, audience.deadline),
        observations: [...game.observations, ...audience.observations, {
            namespace: GAME_PUBLICATIONS_NAMESPACE,
            key: record.key,
            entry
        }]
    };
}

// A change during any pending read must also invalidate earlier results on this page.
async function stillAuthorized(dependencies: PublicationReaderDependencies, games: readonly AuthorizedGame[]) {
    const rows = new Map<string, RuntimeStateObservation>();
    for (const row of games.flatMap((game) => game.observations)) {
        const slot = JSON.stringify([row.namespace, row.key]);
        const previous = rows.get(slot);
        if (
            previous &&
            (previous.entry?.revision !== row.entry?.revision || previous.entry?.value !== row.entry?.value ||
                previous.entry?.expireAtTimestamp !== row.entry?.expireAtTimestamp)
        ) {
            return false;
        }
        rows.set(slot, row);
    }
    const observations = computeRuntimeStateObservations([...rows.values()]);
    return await readRuntimeStateObservationsCurrent(dependencies.database, observations) &&
        dependencies.now() < Math.min(...games.map((game) => game.deadline));
}
