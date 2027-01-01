import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import postgres from 'postgres';

import type { RallarCrdtDocumentRef } from '@shared/crdt/crdt-types.ts';

import { runManagedClusterProof, type ManagedClusterProof } from '../run-managed-cluster-proof.mts';
import {
    AccountRemovalPeople,
    PROOF_DOCUMENT_TYPE,
    PROOF_SCOPE,
    sendDocumentEdit,
    type ConnectedPerson,
    type ProofPerson
} from './account-removal-people.mts';
import { proveNamelessSharedEdits, readLastingTablesNaming } from './prove-nameless-shared-edits.mts';
import { proveOverlappingRemovals } from './prove-overlapping-removals.mts';

const ROOMS_PATH = `/api/state/apps/${PROOF_SCOPE.applicationId}/workspaces/${PROOF_SCOPE.workspaceId}/groups`;
const PARTY_PATH = `/api/parties/apps/${PROOF_SCOPE.applicationId}/workspaces/${PROOF_SCOPE.workspaceId}`;
const SHARED_TEXT = 'text-in-a-shared-document';
const PERSONAL_TEXT = 'text-in-a-personal-document';

/** Rooms and their connection layouts keep the bare id, without a name: who made, owned or left them. */
const ROWS_THAT_KEEP_THE_ID = [
    'group-state:groups',
    'group-state:members',
    'group-state:presence-admissions',
    'group-state:presence-summaries',
    'rtc-topology:accepted-snapshots',
    'rtc-topology:snapshots'
];

interface PreparedPeople {
    readonly leaver: ConnectedPerson;
    readonly friend: ConnectedPerson;
    readonly blocker: ProofPerson;
}

/** A person with friends, a party, owned rooms and documents is removed on three processes; every table is searched. */
async function proveAccountRemoval({ plans, databaseUrl }: ManagedClusterProof.ScenarioInput): Promise<void> {
    const [primary, secondary] = plans;
    assert.ok(primary && secondary);
    const people = new AccountRemovalPeople(primary.baseUrl, 'request');
    const { leaver, friend, blocker } = await preparePeople(people);
    const sql = postgres(databaseUrl, { max: 1 });
    try {
        const document = await editDocuments(sql, leaver, friend);
        assert.ok((await readKeptNamespaces(sql, leaver.clientId)).includes('friends:profiles'));
        assert.ok((await readKeptNamespaces(sql, leaver.username)).includes('client-state:principals'));

        const admin = await people.signIn('admin', 'admin');
        await people.change(admin, '/api/crdt/admin/documents/compact', { document, reason: 'account-removal-proof' });
        assert.deepEqual(await readLastingTablesNaming(sql, leaver.username), ['crdt_updates', 'runtime_state_store']);
        await assertRefusals(people, admin, leaver);
        const answer = await removeTwice(secondary.baseUrl, admin, leaver.username);

        assert.equal(answer.clientId, leaver.clientId);
        assert.deepEqual(answer.keptRooms, []);
        assert.equal(await leaver.closed, '1000 auth-logout');
        assert.equal(await people.readSignInStatus(leaver.username), 401);
        // A late write of the closed connection would bring a row back.
        await delay(3_000);
        await assertNothingNamesThePerson(sql, leaver);
        await assertOthersKeepTheirs(sql, friend, blocker);
        await proveNamelessSharedEdits({ sql, people, admin, leaver, friend, document });
        assert.notEqual((await people.register(leaver.username)).clientId, leaver.clientId);
        await proveOverlappingRemovals({ sql, admin, baseUrls: [primary.baseUrl, secondary.baseUrl] });
        console.log(JSON.stringify({ outcome: 'proved', keptIds: await readKeptNamespaces(sql, leaver.clientId) }));
    }
    finally {
        await sql.end();
        leaver.socket.close();
        friend.socket.close();
    }
}

async function preparePeople(people: AccountRemovalPeople): Promise<PreparedPeople> {
    const leaver = await people.connect(await people.register('leaving-player'));
    const friend = await people.connect(await people.register('staying-friend'));
    const blocker = await people.register('one-sided-blocker');
    await people.change(leaver, '/api/friends', { action: 'request', username: friend.username });
    await people.change(friend, '/api/friends', { action: 'accept', principalId: leaver.clientId });
    await people.change(blocker, '/api/friends', { action: 'block', principalId: leaver.clientId });
    await formParty(people, leaver, friend);
    await fillRooms(people, leaver, friend);
    return { leaver, friend, blocker };
}

/** Answers the document that both of them edited. */
async function editDocuments(sql: postgres.Sql, leaver: ConnectedPerson, friend: ConnectedPerson) {
    const base = { ...PROOF_SCOPE, documentType: PROOF_DOCUMENT_TYPE };
    const roomRef = { ...PROOF_SCOPE, groupId: 'owned-shared' };
    const shared = { ...base, documentId: 'shared', scope: 'room', roomRef } as const;
    const personal = { ...base, documentId: 'personal', scope: 'principal', principalId: leaver.clientId } as const;
    await storeEdit(sql, { person: leaver, document: shared, text: SHARED_TEXT });
    await storeEdit(sql, { person: friend, document: shared, text: 'text-of-the-friend' });
    await storeEdit(sql, { person: leaver, document: personal, text: PERSONAL_TEXT });
    return shared;
}

async function formParty(people: AccountRemovalPeople, leader: ProofPerson, member: ProofPerson): Promise<void> {
    const ref = { ...PROOF_SCOPE, partyId: 'party' };
    const invitationId = 'party-invitation';
    await people.change(leader, PARTY_PATH, { ref, expectedRosterRevision: null, intent: { action: 'create' } });
    await people.change(leader, PARTY_PATH, {
        ref,
        expectedRosterRevision: 0,
        intent: { action: 'invite', principalId: member.clientId, invitationId }
    });
    await people.change(member, PARTY_PATH, {
        ref,
        expectedRosterRevision: null,
        intent: { action: 'accept', invitationId }
    });
}

async function fillRooms(
    people: AccountRemovalPeople,
    leaver: ConnectedPerson,
    friend: ConnectedPerson
): Promise<void> {
    const create = async (owner: ProofPerson, groupId: string) =>
        await people.change(owner, ROOMS_PATH, {
            groupId,
            displayName: groupId,
            kind: 'room',
            joinMode: 'open',
            createdByPrincipalId: owner.clientId
        });
    await create(leaver, 'owned-alone');
    await create(leaver, 'owned-shared');
    await create(friend, 'joined');
    await people.change(friend, `${ROOMS_PATH}/owned-shared/join`, {});
    await people.change(leaver, `${ROOMS_PATH}/joined/join`, {});
    const generation = await people.readConnectionGeneration(leaver);
    for (const groupId of ['owned-alone', 'owned-shared', 'joined']) {
        await people.enterRoom(leaver, groupId, generation);
    }
    await people.enterRoom(friend, 'owned-shared', await people.readConnectionGeneration(friend));
}

async function assertRefusals(people: AccountRemovalPeople, admin: ProofPerson, leaver: ProofPerson): Promise<void> {
    const path = '/api/admin/operations/accounts/remove';
    const { username } = leaver;
    const refusals = [
        await people.post(leaver, path, { username, confirmUsername: username }),
        await people.post(admin, path, { username, confirmUsername: 'another-name' }),
        await people.post(admin, path, { username: 'nobody-here', confirmUsername: 'nobody-here' })
    ];
    assert.deepEqual(refusals.map(({ status }) => status), [403, 409, 404]);
}

/** The repeat runs on the same request id, as the console's retry does. */
async function removeTwice(baseUrl: string, admin: ProofPerson, username: string) {
    const answers = [];
    for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetch(
            `${baseUrl}/api/admin/operations/accounts/remove/requests/account-removal-proof-removal`,
            {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    authorization: `Bearer ${admin.accessToken}`,
                    'x-client-id': admin.clientId
                },
                body: JSON.stringify({ username, confirmUsername: username })
            }
        );
        const answer = await response.json();
        assert.equal(response.status, 200, JSON.stringify(answer));
        answers.push(answer);
    }
    assert.deepEqual(answers[1], answers[0]);
    return answers[0];
}

async function assertNothingNamesThePerson(sql: postgres.Sql, leaver: ProofPerson): Promise<void> {
    const unexpected = (await readKeptNamespaces(sql, leaver.clientId))
        .filter((namespace) => !ROWS_THAT_KEEP_THE_ID.includes(namespace));
    assert.deepEqual(unexpected, []);
    const documents = await sql`select document_id from crdt_documents order by document_id`;
    assert.deepEqual(documents.map(({ document_id: id }) => id), ['shared']);
    const personal = await sql`select 1 from crdt_updates where update_envelope like ${`%${PERSONAL_TEXT}%`}`;
    assert.equal(personal.length, 0);
}

async function assertOthersKeepTheirs(sql: postgres.Sql, friend: ProofPerson, blocker: ProofPerson): Promise<void> {
    const rows = await sql<{ store_key: string; store_value: string; }[]>`
        select store_key, store_value::text from runtime_state_store
        where store_namespace in ('friends:profiles', 'parties:records', 'group-state:groups')`;
    const readRow = (key: string) => JSON.parse(rows.find((row) => row.store_key.endsWith(key))?.store_value ?? 'null');
    assert.deepEqual(readRow(`principal=${friend.clientId}`).contacts, []);
    assert.deepEqual(readRow(`principal=${blocker.clientId}`).contacts, []);
    assert.equal(readRow(':party=party').leaderPrincipalId, friend.clientId);
    assert.equal(readRow(':group=owned-shared').ownerPrincipalId, friend.clientId);
    assert.equal(readRow(':group=owned-shared').status, 'active');
    assert.equal(readRow(':group=joined').status, 'active');
    assert.equal(readRow(':group=owned-alone').status, 'archived');
}

/** The namespaces of rows without an end that contain the text; rows with an end go by themselves within days. */
async function readKeptNamespaces(sql: postgres.Sql, text: string): Promise<readonly string[]> {
    const rows = await sql<{ store_namespace: string; }[]>`
        select distinct store_namespace from runtime_state_store
        where (store_key || store_value::text) like ${`%${text}%`} and expire_at_ts > now() + interval '1 year'
        order by store_namespace`;
    return rows.map((row) => row.store_namespace);
}

interface DocumentEdit {
    readonly person: ConnectedPerson;
    readonly document: RallarCrdtDocumentRef;
    readonly text: string;
}

/** The server refuses an edit until it knows the person's new presence, so the edit is sent again. */
async function storeEdit(sql: postgres.Sql, { person, document, text }: DocumentEdit): Promise<void> {
    for (let attempt = 0; attempt < 20; attempt++) {
        sendDocumentEdit(person, document, text);
        await delay(500);
        const stored = await sql`select 1 from crdt_updates where update_envelope like ${`%${text}%`}`;
        if (stored.length > 0) {
            return;
        }
    }
    assert.fail(`The edit of ${document.documentId} was not stored`);
}

await runManagedClusterProof({
    applicationNamePrefix: 'account-removal-proof',
    runScenario: proveAccountRemoval,
    environmentOverrides: {
        RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON: JSON.stringify([
            { documentType: PROOF_DOCUMENT_TYPE, rollout: 'production' }
        ])
    }
});
