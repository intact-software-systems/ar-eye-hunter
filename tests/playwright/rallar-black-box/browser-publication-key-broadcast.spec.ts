import { expect, test } from '@playwright/test';
import path from 'node:path';

import type { ReceivedPublicationKeyPair } from './browser-publication-key-broadcast-fixture.ts';

type Fixture = typeof import('./browser-publication-key-broadcast-fixture.ts');

const FIXTURE_URL = `/@fs${
    path.resolve('tests/playwright/rallar-black-box/browser-publication-key-broadcast-fixture.ts')
}`;

test('hands another page of the origin a non-extractable session key pair over BroadcastChannel that still signs', async ({ context }) => {
    const [announcing, receiving] = [await context.newPage(), await context.newPage()];
    await Promise.all([announcing.goto('/'), receiving.goto('/')]);
    const channelName = `publication-key-${crypto.randomUUID()}`;

    await receiving.evaluate(async ([url, name]) => {
        const fixture: Fixture = await import(url);
        fixture.listenForPublicationKeyPair(name);
    }, [FIXTURE_URL, channelName] as const);
    const keyId = await announcing.evaluate(async ([url, name]) => {
        const fixture: Fixture = await import(url);
        return await fixture.announcePublicationKeyPair(name);
    }, [FIXTURE_URL, channelName] as const);
    const received = await receiving.evaluate<ReceivedPublicationKeyPair, string>(async (url) => {
        const fixture: Fixture = await import(url);
        return await fixture.readReceivedPublicationKeyPair();
    }, FIXTURE_URL);
    const verified = await announcing.evaluate(async ([url, signature]) => {
        const fixture: Fixture = await import(url);
        return await fixture.verifyWithAnnouncedPublicKey(signature);
    }, [FIXTURE_URL, received.signature] as const);

    expect(received).toEqual({
        keyId,
        privateKeyType: 'private',
        privateKeyExtractable: false,
        privateKeyUsages: ['sign'],
        signature: expect.stringMatching(/^[A-Za-z0-9_-]{86}$/)
    });
    expect(verified).toBe('verified');
});
