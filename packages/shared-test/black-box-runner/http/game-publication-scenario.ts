import assert from 'node:assert/strict';

import {
    decodeGamePublications,
    decodeGamePublicationSettingsResponse,
    type GamePublicationIntent
} from '@shared/api/discovery/game-publication.ts';

interface Credential {
    readonly clientId: string;
    readonly accessToken: string;
}

export interface GamePublicationScenario {
    readonly request: (path: string, init?: RequestInit) => Promise<Response>;
    readonly gamePath: string;
    readonly room: string;
    readonly host: Credential;
    readonly player: Credential;
    readonly firstAccount: Credential;
    readonly secondAccount: Credential;
    readonly viewer: Credential;
}

export async function runGamePublicationScenario(scenario: GamePublicationScenario) {
    const { host, player, firstAccount, secondAccount, viewer, gamePath, request } = scenario;
    const list = gamePath + '/publications';
    const anonymous = await request(list);
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.headers.get('cache-control'), 'private, no-store');
    assert.equal((await request(list, { headers: headers(host) })).status, 401);
    assert.deepEqual(await listings(scenario), []);
    const initial = await settings(scenario, host);
    assert.equal(initial.consented, false);
    const consent = { action: 'consent', alias: 'Fox', version: initial.version } as const;
    const grant = { guest: host, account: firstAccount, intent: consent, requestId: crypto.randomUUID() };
    assert.equal((await submit(scenario, { ...grant, account: null })).status, 401);
    assert.deepEqual(await (await submit(scenario, grant)).json(), { error: null });
    assert.deepEqual(await (await submit(scenario, grant)).json(), { error: null });
    const stale = await submit(scenario, { ...grant, requestId: crypto.randomUUID() });
    assert.ok((await stale.json()).error);
    await change(scenario, player, {
        account: secondAccount,
        intent: { action: 'consent', alias: null, version: (await settings(scenario, player)).version }
    });
    assert.deepEqual(await listings(scenario), []);
    await change(scenario, host, {
        account: firstAccount,
        intent: { action: 'publish', watch: false, exhibition: true, version: (await settings(scenario, host)).version }
    });
    const publications = await listings(scenario);
    assert.equal(publications.length, 1);
    const { id } = publications[0];
    assert.deepEqual(publications, [{ id, aliases: ['Fox'], watch: false, exhibition: true }]);
    const url = list + '/' + id;
    assert.equal((await request(url + '/watch', { headers: headers(viewer) })).status, 403);
    assert.equal((await request(url + '/exhibition')).status, 401);
    const display = await request(url + '/exhibition', { headers: headers(viewer) });
    assert.equal(display.status, 200);
    assert.equal(display.headers.get('cache-control'), 'private, no-store');
    return { view: await display.json(), url };
}

export async function withdrawGamePublication(scenario: GamePublicationScenario, url: string) {
    const { host, player, viewer, request } = scenario;
    await change(scenario, host, {
        account: null,
        intent: { action: 'remove-alias', version: (await settings(scenario, host)).version }
    });
    const visible = await listings(scenario);
    assert.equal(visible.length, 1);
    assert.deepEqual(visible[0].aliases, []);
    await change(scenario, player, {
        account: null,
        intent: { action: 'withdraw', version: (await settings(scenario, player)).version }
    });
    assert.deepEqual(await listings(scenario), []);
    assert.equal((await request(url + '/exhibition', { headers: headers(viewer) })).status, 403);
}

function headers(session: Credential) {
    return { 'x-client-id': session.clientId, authorization: 'Bearer ' + session.accessToken };
}

async function listings(scenario: GamePublicationScenario) {
    const response = await scenario.request(scenario.gamePath + '/publications', { headers: headers(scenario.viewer) });
    assert.equal(response.status, 200);
    return decodeGamePublications(await response.json()).publications;
}

async function settings(scenario: GamePublicationScenario, guest: Credential) {
    const response = await scenario.request(scenario.gamePath + '/' + scenario.room + '/publication', {
        headers: headers(guest)
    });
    assert.equal(response.status, 200);
    const { settings } = decodeGamePublicationSettingsResponse(await response.json());
    assert.ok(settings);
    return settings;
}

interface Choice {
    readonly account: Credential | null;
    readonly intent: GamePublicationIntent;
}

async function change(scenario: GamePublicationScenario, guest: Credential, choice: Choice) {
    const response = await submit(scenario, { guest, ...choice, requestId: crypto.randomUUID() });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { error: null });
}

function submit(scenario: GamePublicationScenario, choice: Choice & { guest: Credential; requestId: string; }) {
    const { account, guest, requestId, intent } = choice;
    const path = scenario.gamePath + '/' + scenario.room + '/publication/requests/' + requestId;
    return scenario.request(path, {
        method: 'POST',
        headers: {
            ...headers(guest),
            'content-type': 'application/json',
            ...account &&
                { 'x-account-client-id': account.clientId, 'x-account-authorization': 'Bearer ' + account.accessToken }
        },
        body: JSON.stringify(intent)
    });
}
