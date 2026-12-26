import { expect, test } from 'vitest';

import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

import { startTable } from '../game-night/round-table.ts';

const host = 'organizer';
const create = { type: 'create', title: 'Friday cup' };
const read = { type: 'read' };
const add = { type: 'add', name: 'Bea', publicName: false };
const register = { ...add, type: 'register' };
const refused = { error: expect.any(String) };

test('only the current organizer opens registration and every request requires live event access', async () => {
    const { tournament, event } = await startTable();
    expect(await tournament('visitor', 0, read)).toEqual({ error: null, view: null });
    expect(await tournament('visitor', 0, create)).toEqual({ ...refused, view: null });
    expect(await tournament(host, 0, create)).toEqual({
        error: null,
        view: {
            title: 'Friday cup',
            revision: 1,
            entrants: [],
            format: 'knockout',
            mixedGames: false,
            mode: 'auto',
            showingInvitation: false,
            stations: [],
            cup: null,
            preview: null
        }
    });
    expect(await tournament(host, 1, create)).toMatchObject(refused);
    event.admitted.delete(host);
    expect(await tournament(host, 1, add)).toEqual({ ...refused, view: null });
    event.workspaceId = 'other';
    expect(await tournament('visitor', 1, read)).toEqual({ ...refused, view: null });
    event.workspaceId = 'default';
    event.closesAt += 1000;
    expect(await tournament('visitor', 1, read)).toEqual({ ...refused, view: null });
});

test('namesakes stay distinct, private unless opted in, and withdrawn numbers are never reassigned', async () => {
    const { tournament } = await startTable();
    await tournament(host, 0, create);
    await tournament(host, 1, add);
    await tournament('visitor', 2, register);
    const first = {
        id: 1,
        label: 'Bea',
        personal: false,
        mine: false,
        publicName: false,
        present: true,
        claim: null,
        requestedByMe: false
    };
    const second = { ...first, id: 2, personal: true };
    expect(await tournament(host, 0, read)).toEqual({
        error: null,
        view: {
            format: 'knockout',
            mixedGames: false,
            mode: 'auto',
            showingInvitation: false,
            stations: [],
            cup: null,
            preview: null,
            revision: 3,
            title: create.title,
            entrants: [first, second]
        }
    });
    expect(await tournament('visitor', 3, register)).toMatchObject(refused);
    const rename = { type: 'rename', id: 1, name: 'Beatrice', publicName: true };
    expect(await tournament(host, 3, { ...rename, id: 2 })).toMatchObject(refused);
    await tournament(host, 3, rename);
    await tournament(host, 4, { type: 'attendance', id: 2, present: false });
    expect(await tournament('player-b', 0, read)).toEqual({
        error: null,
        view: {
            format: 'knockout',
            mixedGames: false,
            mode: 'auto',
            showingInvitation: false,
            stations: [],
            cup: null,
            preview: null,
            revision: 5,
            title: create.title,
            entrants: [
                { ...first, label: 'Beatrice', publicName: true },
                { ...second, label: 'Player 2', present: false }
            ]
        }
    });
    await tournament('visitor', 5, { ...rename, id: 2 });
    await tournament(host, 6, { type: 'withdraw', id: 2 });
    expect(await tournament(host, 7, add)).toMatchObject({ view: { entrants: [{ id: 1 }, { id: 3 }] } });
});

test('only an approved phone can act as the original entrant', async () => {
    const { tournament } = await startTable();
    await tournament(host, 0, create);
    await tournament(host, 1, add);
    const claim = { type: 'claim', id: 1 };
    const approve = { type: 'approve', id: 1 };
    const pending = { id: 1, personal: false, mine: false, claim: expect.stringMatching(/^#[A-Z0-9]+$/) };
    expect(await tournament('visitor', 2, claim)).toMatchObject({
        view: { entrants: [{ ...pending, label: 'Player 1', requestedByMe: true }] }
    });
    expect(await tournament(host, 0, read)).toMatchObject({
        view: { entrants: [{ ...pending, label: 'Bea', requestedByMe: false }] }
    });
    expect(await tournament('player-a', 0, read)).toMatchObject({ view: { entrants: [{ claim: null }] } });
    expect(await tournament('player-a', 3, claim)).toMatchObject(refused);
    expect(await tournament('visitor', 3, register)).toMatchObject(refused);
    expect(await tournament('visitor', 3, approve)).toMatchObject(refused);
    await tournament(host, 3, { type: 'reject', id: 1 });
    expect(await tournament(host, 4, approve)).toMatchObject(refused);
    await tournament('player-a', 4, claim);
    expect(await tournament(host, 3, approve)).toMatchObject(refused);
    await tournament(host, 5, approve);
    expect(await tournament('player-a', 0, read)).toMatchObject({
        view: { revision: 6, entrants: [{ id: 1, label: 'Bea', personal: true, mine: true, claim: null }] }
    });
    expect(await tournament('visitor', 6, claim)).toMatchObject(refused);
});

test('overlapping writes and retries cannot duplicate entrants or exceed eight people', async () => {
    const { tournament } = await startTable();
    await tournament(host, 0, create);
    const replies = await Promise.all([tournament(host, 1, add), tournament(host, 1, add)]);
    expect(replies.filter((reply) => reply.error === null)).toHaveLength(1);
    expect(await tournament(host, 1, add)).toMatchObject({ ...refused, view: { revision: 2 } });
    for (let revision = 2; revision <= 8; ++revision) {
        expect(await tournament(host, revision, add)).toMatchObject({ error: null });
    }
    expect(await tournament('visitor', 9, register)).toMatchObject({ ...refused, view: { revision: 9 } });
});

test('malformed commands, stale identifiers and unauthorized edits leave the roster unchanged', async () => {
    const { tournament } = await startTable();
    await tournament(host, 0, create);
    await tournament(host, 1, add);
    const invalid: ApiJsonObject[] = [
        { ...add, name: ' ' },
        { ...add, publicName: 'yes' },
        { ...add, principalId: 'visitor' },
        { type: 'withdraw', id: 7 },
        { type: 'attendance', id: 1, present: 1 },
        { type: 'invent' }
    ];
    for (const command of invalid) {
        expect(await tournament(host, 2, command)).toMatchObject(refused);
    }
    const restricted: ApiJsonObject[] = [add, { type: 'withdraw', id: 1 }, { type: 'attendance', id: 1, present: false }];
    for (const command of restricted) {
        expect(await tournament('visitor', 2, command)).toMatchObject(refused);
    }
    expect(await tournament(host, 0, read)).toMatchObject({ view: { revision: 2, entrants: [{ label: 'Bea' }] } });
});
