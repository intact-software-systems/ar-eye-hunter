import { AL_CONTROL_NACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import postgres from 'postgres';

import { runManagedClusterProof, type ManagedClusterProof } from '../run-managed-cluster-proof.mts';
import {
    openGuestRoom,
    openMemberRoom,
    PlayerSocket,
    PROOF_DOCUMENT_TYPE,
    PROOF_SCOPE,
    sendDocumentEdit,
    toRoomDocument,
    type ConnectedPlayer,
    type PlayedRoom
} from './room-retirement-rooms.mts';

const ARCHIVED_LIFETIME_MS = 604_800_000;
const PLAYER_PLACES = ['client-state:instances', 'client-state:principals', 'friends:profiles'];
const LAYOUT_TIMEOUT_MS = 30_000;
const TWO_SCANS_TIMEOUT_MS = 200_000;

/** One table or namespace whose rows do not expire, with the number of its rows that name a room or a player. */
interface LastingRows {
    readonly place: string;
    readonly count: number;
}

/** Guests play in one temporary room and signed-in players draw in another; both are archived and retire. */
async function proveRoomRetirement({ plans, databaseUrl }: ManagedClusterProof.ScenarioInput): Promise<void> {
    const [primary] = plans;
    assert.ok(primary);
    const guestRoom = await openGuestRoom(primary.baseUrl);
    const memberRoom = await openMemberRoom(primary.baseUrl);
    const sql = postgres(databaseUrl, { max: 1 });
    try {
        for (const [index, player] of memberRoom.players.entries()) {
            await storeEdit({ sql, player, roomRef: memberRoom.roomRef, text: `drawing-${index}` });
        }
        await waitForLayout(sql, guestRoom.roomRef);
        await waitForLayout(sql, memberRoom.roomRef);
        [...guestRoom.players, ...memberRoom.players].forEach(({ socket }) => socket.close());
        await proveArchivedRoomsKeepTheirRows(sql, guestRoom, memberRoom);
        await proveRetiredRoomsLeaveTheirMarker(sql, guestRoom, memberRoom);
        await proveLateEditStoresNothing(sql, memberRoom);
    }
    finally {
        [...guestRoom.players, ...memberRoom.players].forEach(({ socket }) => socket.close());
        await sql.end();
    }
}

async function proveArchivedRoomsKeepTheirRows(
    sql: postgres.Sql,
    guestRoom: PlayedRoom,
    memberRoom: PlayedRoom
): Promise<void> {
    for (const { roomRef } of [guestRoom, memberRoom]) {
        await waitForRoomStatus(sql, roomRef, 'archived');
        const places = (await readLastingRows(sql, roomRef.groupId)).map(({ place }) => place);
        assert.ok(places.includes('rtc-topology:snapshots'), `The layout of ${roomRef.groupId} went too early`);
    }
    const rows = await readLastingRows(sql, memberRoom.roomRef.groupId);
    assert.equal(rows.find(({ place }) => place === 'crdt_documents')?.count, 1);
    assert.equal(rows.find(({ place }) => place === 'crdt_updates')?.count, memberRoom.players.length);
    for (const { session } of [...guestRoom.players, ...memberRoom.players]) {
        assert.deepEqual(await readPlayerPlaces(sql, session.clientId), PLAYER_PLACES);
    }
}

async function proveRetiredRoomsLeaveTheirMarker(
    sql: postgres.Sql,
    guestRoom: PlayedRoom,
    memberRoom: PlayedRoom
): Promise<void> {
    const rooms = [guestRoom, memberRoom];
    for (const { roomRef } of rooms) {
        await ageArchivedRoom(sql, roomRef);
    }
    for (const { roomRef } of rooms) {
        await waitForRoomStatus(sql, roomRef, 'retired-group');
        assert.deepEqual(await readLastingRows(sql, roomRef.groupId), [{ place: 'group-state:groups', count: 1 }]);
    }
    for (const { session } of guestRoom.players) {
        await assert.rejects(PlayerSocket.open(session), 'A guest connected after the room was removed');
        assert.deepEqual(await readLastingRows(sql, session.clientId), []);
    }
    for (const { session } of memberRoom.players) {
        assert.deepEqual(await readPlayerPlaces(sql, session.clientId), PLAYER_PLACES);
    }
}

/** A player who is still signed in comes back with an edit that was never sent. */
async function proveLateEditStoresNothing(sql: postgres.Sql, { roomRef, players }: PlayedRoom): Promise<void> {
    const [{ session }] = players;
    const socket = await PlayerSocket.open(session);
    try {
        const editId = sendDocumentEdit({ session, socket }, toRoomDocument(roomRef, 'drawing'), 'late-drawing');
        await socket.waitForFrame(({ payload }) =>
            payload.typeId === AL_CONTROL_NACK_TYPE_ID && payload.resource.includes(editId) &&
            payload.resource.includes('"reason":"unauthorized"')
        );
        assert.deepEqual(await readLastingRows(sql, roomRef.groupId), [{ place: 'group-state:groups', count: 1 }]);
    }
    finally {
        socket.close();
    }
}

interface StoreEditInput {
    readonly sql: postgres.Sql;
    readonly player: ConnectedPlayer;
    readonly roomRef: GroupRef;
    readonly text: string;
}

/** The server refuses an edit until it knows the player's new presence, so the edit is sent again. */
async function storeEdit({ sql, player, roomRef, text }: StoreEditInput): Promise<void> {
    for (let attempt = 0; attempt < 20; attempt++) {
        sendDocumentEdit(player, toRoomDocument(roomRef, 'drawing'), text);
        await delay(500);
        const stored = await sql`select 1 from crdt_updates where update_envelope like ${`%${text}%`}`;
        if (stored.length > 0) {
            return;
        }
    }
    assert.fail(`The edit ${text} was not stored`);
}

async function waitForLayout(sql: postgres.Sql, roomRef: GroupRef): Promise<void> {
    await waitFor('the connection layout', LAYOUT_TIMEOUT_MS, async () => {
        const rows = await sql`
            select 1 from runtime_state_store
            where store_namespace = 'rtc-topology:snapshots' and store_key like ${`%${roomRef.groupId}`}`;
        return rows.length > 0;
    });
}

async function waitForRoomStatus(sql: postgres.Sql, roomRef: GroupRef, status: string): Promise<void> {
    await waitFor(`the room to be ${status}`, TWO_SCANS_TIMEOUT_MS, async () => {
        const [row] = await sql<{ status: string | null; }[]>`
            select coalesce(store_value::jsonb ->> 'kind', '') || ' ' || coalesce(store_value::jsonb ->> 'status', '') as status
            from runtime_state_store
            where store_namespace = 'group-state:groups' and store_key like ${`%${roomRef.groupId}`}`;
        return row?.status?.split(' ').includes(status) ?? false;
    });
}

async function waitFor(awaited: string, timeoutMs: number, isReached: () => Promise<boolean>): Promise<void> {
    const deadlineEpochMs = Date.now() + timeoutMs;
    while (Date.now() < deadlineEpochMs) {
        if (await isReached()) {
            return;
        }
        await delay(500);
    }
    throw new Error(`The proof timed out while it waited for ${awaited}`);
}

/** The seven days a room stays archived are a constant, so the proof moves the moment of the archive. */
async function ageArchivedRoom(sql: postgres.Sql, roomRef: GroupRef): Promise<void> {
    await sql`
        update runtime_state_store
        set store_value = jsonb_set(store_value::jsonb, '{archived,atEpochMs}',
            to_jsonb((store_value::jsonb #>> '{archived,atEpochMs}')::bigint - ${ARCHIVED_LIFETIME_MS}::bigint))::text
        where store_namespace = 'group-state:groups' and store_key like ${`%${roomRef.groupId}`}`;
}

async function readPlayerPlaces(sql: postgres.Sql, clientId: string): Promise<readonly string[]> {
    return (await readLastingRows(sql, clientId))
        .map(({ place }) => place)
        .filter((place) => PLAYER_PLACES.includes(place));
}

async function readLastingRows(sql: postgres.Sql, name: string): Promise<readonly LastingRows[]> {
    const rows = await sql<LastingRows[]>`
        select place, count(*)::int as count
        from (
            select store_namespace as place, store_key || store_value::text as content from runtime_state_store
            where expire_at_ts > now() + interval '1 year'
            union all select 'crdt_documents', d::text from crdt_documents d
            union all select 'crdt_updates', u::text from crdt_updates u
            union all select 'crdt_snapshots', s::text from crdt_snapshots s
            union all select 'app_data_store', a::text from app_data_store a
        ) stored
        where strpos(content, ${name}) > 0
        group by place order by place`;
    return rows.map(({ place, count }) => ({ place, count }));
}

await runManagedClusterProof({
    applicationNamePrefix: 'room-retirement',
    queueWorkers: 'every-process',
    environmentOverrides: {
        RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
            [PROOF_SCOPE.applicationId]: { emptyReturnWindowMs: 1_000 }
        }),
        RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON: JSON.stringify([
            { documentType: PROOF_DOCUMENT_TYPE, rollout: 'production' }
        ])
    },
    runScenario: proveRoomRetirement
});
