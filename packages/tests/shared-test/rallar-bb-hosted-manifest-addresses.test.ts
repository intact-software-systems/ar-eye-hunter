import { expect, test } from 'vitest';

import { createCommandAddressCheck } from '@shared-test/rallar-bb-test/own-addresses/create-own-address-check.ts';
import type { RallarBlackBoxTestRecord } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { RALLAR_BLACK_BOX_RECIPE_FIXTURES } from '@shared-test/rallar-bb-test/recipe-fixtures.ts';

import { createHetznerDistributedManifestCatalog } from '../../../apps/rallar-black-box/src/create-hetzner-distributed-manifest-catalog.ts';

const HOSTED_API = 'https://api.rallar.intactss.com';
/** The fields of a command that name a server, and the ones a request or a socket is opened with. */
const ADDRESS_FIELDS = ['apiBaseUrl', 'wsBaseUrl', 'url', 'path'];

/** Each address a value names under one of the fields, with what the page fills in for its own configuration. */
function readAddresses(value: RallarBlackBoxTestRecord[string], field = ''): readonly string[] {
    if (typeof value === 'string') {
        const text = value.replace(/\{config\.apiBaseUrl\}/g, HOSTED_API).replace(/\{config\.wsBaseUrl\}/g, HOSTED_API.replace('https', 'wss'));
        return ADDRESS_FIELDS.includes(field) ? [URL.parse(text, HOSTED_API)?.toString() ?? text] : [];
    }
    if (Array.isArray(value)) {
        return value.flatMap((item) => readAddresses(item));
    }
    return typeof value === 'object' && value !== null
        ? Object.entries(value).flatMap(([key, item]) => readAddresses(item, key))
        : [];
}

test('the page of the hosted runs is built with every address its manifests and the catalog recipes name', () => {
    const isOwnAddress = createCommandAddressCheck({
        env: { VITE_RALLAR_API_BASE_URL: HOSTED_API, VITE_RALLAR_CONTROL_URL: 'wss://control.rallar.intactss.com/control' },
        hostname: 'blackbox.rallar.intactss.com'
    });
    const manifests = createHetznerDistributedManifestCatalog();
    const sources = [
        ...manifests.map(({ filePath, manifest }) => ({ name: filePath.split('/').at(-1)!, commands: JSON.parse(JSON.stringify(manifest)) })),
        ...RALLAR_BLACK_BOX_RECIPE_FIXTURES.map(({ fixtureId, recipe }) => ({
            name: fixtureId,
            commands: JSON.parse(JSON.stringify(recipe.commands))
        }))
    ];
    const addresses = sources.flatMap(({ name, commands }) => readAddresses(commands).map((address) => ({ name, address })));

    expect(manifests.length).toBeGreaterThan(20);
    // The relative paths of requests are the many; a few name a server themselves.
    expect(addresses.length).toBeGreaterThan(1_000);
    expect(addresses.map(({ name }) => name)).toEqual(
        expect.arrayContaining(['04-provider-parity-2-agent.json', '24-view-push-2-agent.json', 'ws-http-smoke'])
    );
    expect(addresses.filter(({ address }) => !isOwnAddress(address))).toEqual([]);
});
