import {
    expect,
    test,
    type Page,
    type Response
} from '@playwright/test';

import { renewRoomAfterDelayedCallbacks } from '../delayed-room-heartbeat.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { roomRotationReturnJourney, roomSharingCacheRecoveryJourney } from '../room-sharing-recovery-journey.ts';

test(
    'diagnoses a mismatched WebSocket host at login and recovers after configuration repair',
    async ({ page }, testInfo) => {
        test.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local full-stack server.');
        const transportAttempts: string[] = [];
        page.on('request', (request) => {
            if (request.url().includes('/api/auth/ws-ticket/requests/')) {
                transportAttempts.push('ticket');
            }
        });
        page.on('websocket', (socket) => {
            if (new URL(socket.url()).pathname.startsWith('/api/ws/')) {
                transportAttempts.push('socket');
            }
        });
        await page.route('**/api/config', async (route) => {
            const response = await route.fetch();
            await route.fulfill({
                response,
                json: { ...await response.json(), wsBaseUrl: 'ws://unrelated.example.test' }
            });
        });
        const operations = await openOperations(page, '/');
        await signIn(page, 'alice');
        const diagnostic = page.getByText(
            'WebSocket host "unrelated.example.test" does not match API host "127.0.0.1:8080". ' +
                'Check RALLAR_API_BASE_URL and RALLAR_WS_BASE_URL.',
            { exact: true }
        ).first();
        await expect(diagnostic).toBeVisible();
        await diagnostic.scrollIntoViewIfNeeded();
        await expect(diagnostic).toBeInViewport();
        expect(transportAttempts).toEqual([]);
        await page.screenshot({ path: testInfo.outputPath('websocket-host-mismatch.png'), fullPage: true });

        await page.unroute('**/api/config');
        await page.reload();
        await openOperationsPanel(page);
        await expect(operations.getByRole('button', { name: 'New Arena', exact: true })).toBeEnabled();
        await operations.getByRole('button', { name: 'New Arena', exact: true }).click();
        await expect(operations.getByLabel('Room link', { exact: true })).toHaveValue(/#rallar-room\?/);
        await expect(diagnostic).toHaveCount(0);
        expect(transportAttempts).toContain('ticket');
        expect(transportAttempts).toContain('socket');
        await page.getByLabel('Room link', { exact: true }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath('websocket-host-recovered.png'), fullPage: true });
    }
);

test(
    'recovers a private arena after delayed browser callbacks and can still start a match',
    async ({ page }, testInfo) => {
        test.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture.');
        const operations = await openOperations(page, '/');
        await signIn(page, 'alice');
        await operations.getByRole('button', { name: 'New invite-only arena', exact: true }).click();
        const roomLink = operations.getByLabel('Room link', { exact: true });
        await expect(roomLink).toHaveValue(/#rallar-room\?/);
        const selected = await roomLink.inputValue();
        await renewRoomAfterDelayedCallbacks(page, selected);
        await expect(roomLink).toHaveValue(selected);
        await expect(operations.getByRole('button', { name: '1m', exact: true })).toBeEnabled();
        await operations.getByRole('button', { name: '1m', exact: true }).click();
        await expect(operations.locator('.match-panel strong')).toHaveText(/^[01]:\d{2}$/);
        await roomLink.scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath('delayed-heartbeat-arena.png'), fullPage: true });
    }
);

test('keeps manual private-room entry through signed-out reload and allows cancellation', async ({ page }) => {
    const operations = await openOperations(page, '/');
    await operations.getByLabel('Room reference', { exact: true }).fill('friends-arena');
    await operations.getByLabel('Room code', { exact: true }).fill('friends-code');
    await operations.getByRole('button', { name: 'Enter room', exact: true }).click();

    await expect(operations.getByText('Sign in to enter friends-arena.', { exact: true })).toBeVisible();
    await page.reload();
    await openOperationsPanel(page);
    await expect(operations.getByText('Sign in to enter friends-arena.', { exact: true })).toBeVisible();
    await operations.getByRole('button', { name: 'Cancel room entry', exact: true }).click();

    await expect(operations.getByText('Sign in to enter friends-arena.', { exact: true })).toHaveCount(0);
    await page.reload();
    await openOperationsPanel(page);
    await expect(operations.getByText('Sign in to enter friends-arena.', { exact: true })).toHaveCount(0);
});

test('shows a wrong-scope invitation without sending an admission request', async ({ page }) => {
    const admissions: string[] = [];
    page.on('request', (request) => {
        if (request.method() === 'POST' && request.url().includes('/join/requests/')) {
            admissions.push(request.url());
        }
    });
    const operations = await openOperations(
        page,
        '/#rallar-room?applicationId=other-app&workspaceId=default&groupId=friends-arena'
    );

    await expect(operations.getByText('This room belongs to a different application or workspace.', { exact: true }))
        .toBeVisible();
    expect(admissions).toEqual([]);
    await operations.getByRole('button', { name: 'Cancel room entry', exact: true }).click();
    await expect(operations.getByText('This room belongs to a different application or workspace.', { exact: true }))
        .toHaveCount(0);
});

test('switches accounts through Logout and keeps the replacement arena after reload', async ({ page }, testInfo) => {
    test.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture.');
    const operations = await openOperations(page, '/');
    await signIn(page, 'alice');
    await expect(operations.getByLabel('Account reference', { exact: true })).toHaveValue('alice');
    await operations.getByRole('button', { name: 'New unlisted arena', exact: true }).click();
    const roomLink = operations.getByLabel('Room link', { exact: true });
    await expect(roomLink).toHaveValue(/#rallar-room\?/);
    const previousRoomLink = await roomLink.inputValue();

    await operations.getByRole('button', { name: 'Logout', exact: true }).click();
    await expect(operations.getByRole('button', { name: 'Enter Arena', exact: true })).toBeVisible();
    await expect(operations.getByRole('button', { name: 'New Arena', exact: true })).toHaveCount(0);
    await expect(roomLink).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem('auth.session') === null)).toBe(true);

    await signIn(page, 'bob');
    await expect(operations.getByLabel('Account reference', { exact: true })).toHaveValue('bob');
    await operations.getByRole('button', { name: 'New Arena', exact: true }).click();
    await expect(roomLink).toHaveValue(/#rallar-room\?/);
    await expect(roomLink).not.toHaveValue(previousRoomLink);
    const replacementRoomLink = await roomLink.inputValue();
    await page.reload();
    await openOperationsPanel(page);
    await expect(operations.getByLabel('Account reference', { exact: true })).toHaveValue('bob');
    await expect(roomLink).toHaveValue(replacementRoomLink);
    await expect(operations.getByRole('button', { name: 'Logout', exact: true })).toBeVisible();
    await operations.getByLabel('Account reference', { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('replacement-account-arena.png'), fullPage: true });
});

roomBrowserTest(
    'shares a code arena through sign-in, participation, rotation, and member reload',
    { annotation: [{ type: 'room-journey', description: 'entry' }, { type: 'room-journey', description: 'recovery' }] },
    async ({ page: host, guest }, testInfo) => {
        roomBrowserTest.skip(
            process.env.RALLAR_ARENA_FULL_STACK !== '1',
            'Requires the local API-v1 memory fixture on port 8080.'
        );
        const hostOperations = await openOperations(host, '/');
        await signIn(host, 'alice');
        const create = hostOperations.getByRole('button', { name: 'New code arena', exact: true });
        await expect(create).toBeVisible();
        await create.click();
        const linkField = hostOperations.getByLabel('Room link', { exact: true });
        await expect(linkField).toHaveValue(/#rallar-room\?.*joinCode=/);
        const originalLink = await linkField.inputValue();
        const reference = new URLSearchParams(new URL(originalLink).hash.slice('#rallar-room?'.length)).get(
            'groupId'
        );
        expect(reference).toBeTruthy();
        const guestOperations = await roomBrowserTest.step('room-journey:entry', async () => {
            const guestOperations = await openOperations(guest, originalLink);
            await expect(guestOperations.getByText(`Sign in to enter ${reference}.`, { exact: true })).toBeVisible();
            await signIn(guest, 'bob');
            await expect(guestOperations.getByText(`Entered ${reference}.`, { exact: true })).toBeVisible();

            await expect(hostOperations.getByRole('button', { name: '1m', exact: true })).toBeEnabled({
                timeout: 20_000
            });
            await hostOperations.getByRole('button', { name: '1m', exact: true }).click();
            await expect(guestOperations.locator('.match-panel strong')).toHaveText(/^[01]:\d{2}$/, {
                timeout: 20_000
            });
            return guestOperations;
        });
        await guest.screenshot({ path: testInfo.outputPath('private-arena-participating.png'), fullPage: true });
        await hostOperations.getByRole('button', { name: 'Rotate room code', exact: true }).click();
        await expect(linkField).toHaveValue(/#rallar-room\?.*joinCode=/);
        await expect(linkField).not.toHaveValue(originalLink);
        await roomBrowserTest.step('room-journey:recovery', async () => {
            await guest.reload();
            await openOperationsPanel(guest);
            await expect(guestOperations.getByText(`Entered ${reference}.`, { exact: true })).toBeVisible();
            await expect(guestOperations.locator('.match-panel strong')).toHaveText(/^[01]:\d{2}$/, {
                timeout: 20_000
            });
        });
    }
);

roomBrowserTest(
    'requires an account invitation, honors revocation, and accepts a reissued invitation',
    async ({ page: host, guest }, testInfo) => {
        roomBrowserTest.skip(
            process.env.RALLAR_ARENA_FULL_STACK !== '1',
            'Requires the local API-v1 memory fixture on port 8080.'
        );
        const hostOperations = await openOperations(host, '/');
        await signIn(host, 'alice');
        await openOperations(guest, '/');
        await signIn(guest, 'bob');
        const guestAccountReference = await guest.getByLabel('Account reference', { exact: true }).inputValue();
        await hostOperations.getByRole('button', { name: 'New invite-only arena', exact: true }).click();
        const linkField = hostOperations.getByLabel('Room link', { exact: true });
        await expect(linkField).toHaveValue(/#rallar-room\?/);
        const link = await linkField.inputValue();
        expect(link).not.toContain('joinCode=');
        const reference = new URLSearchParams(new URL(link).hash.slice('#rallar-room?'.length)).get('groupId');
        const guestOperations = await openOperations(guest, link);
        await expect(guestOperations.getByRole('alert')).toContainText('Room entry was denied.');
        await hostOperations.getByLabel('Invite account reference', { exact: true }).fill(guestAccountReference);
        await hostOperations.getByRole('button', { name: 'Invite account', exact: true }).click();
        await hostOperations.getByRole('button', { name: 'Revoke invitation', exact: true }).click();
        await expect(hostOperations.getByRole('button', { name: 'Revoke invitation', exact: true })).toHaveCount(0);
        await guestOperations.getByRole('button', { name: 'Retry room entry', exact: true }).click();
        await expect(guestOperations.getByRole('alert')).toContainText('Room entry was denied.');
        await hostOperations.getByRole('button', { name: 'Invite account', exact: true }).click();
        await expect(hostOperations.getByRole('button', { name: 'Revoke invitation', exact: true })).toHaveCount(1);
        await guestOperations.getByRole('button', { name: 'Retry room entry', exact: true }).click();
        await expect(guestOperations.getByText(`Entered ${reference}.`, { exact: true })).toBeVisible();
        await guest.screenshot({ path: testInfo.outputPath('private-arena-invited.png'), fullPage: true });
    }
);

roomBrowserTest(
    'rejects a rotated code after registration, accepts correction, and prioritizes a new invitation',
    async ({ page: host, guest }) => {
        roomBrowserTest.skip(
            process.env.RALLAR_ARENA_FULL_STACK !== '1',
            'Requires the local API-v1 memory fixture on port 8080.'
        );
        const hostOperations = await openOperations(host, '/');
        await signIn(host, 'alice');
        await hostOperations.getByRole('button', { name: 'New code arena', exact: true }).click();
        const linkField = hostOperations.getByLabel('Room link', { exact: true });
        await expect(linkField).toHaveValue(/#rallar-room\?.*joinCode=/);
        const oldLink = await linkField.inputValue();
        await hostOperations.getByRole('button', { name: 'Rotate room code', exact: true }).click();
        await expect(linkField).toHaveValue(/#rallar-room\?.*joinCode=/);
        await expect(linkField).not.toHaveValue(oldLink);
        const currentLink = await linkField.inputValue();
        const fields = new URLSearchParams(new URL(currentLink).hash.slice('#rallar-room?'.length));
        const reference = fields.get('groupId');
        const code = fields.get('joinCode');
        if (!reference || !code) {
            throw new Error('The generated private-room link must contain its reference and code.');
        }
        const guestOperations = await openOperations(guest, oldLink);
        await guestOperations.getByRole('button', { name: 'Register', exact: true }).click();
        await guestOperations.getByLabel('Username', { exact: true }).fill(`guest-${crypto.randomUUID().slice(0, 8)}`);
        await guestOperations.getByLabel('Password', { exact: true }).fill('private-room-test-password');
        await guestOperations.getByRole('button', { name: 'Create Hunter', exact: true }).click();
        await expect(guestOperations.getByRole('alert')).toContainText('Room entry was denied.');
        await guestOperations.getByLabel('Room reference', { exact: true }).fill(reference);
        await guestOperations.getByLabel('Room code', { exact: true }).fill(code);
        await guestOperations.getByRole('button', { name: 'Enter room', exact: true }).click();
        await expect(guestOperations.getByText(`Entered ${reference}.`, { exact: true })).toBeVisible();
        await hostOperations.getByRole('button', { name: 'New code arena', exact: true }).click();
        await expect(linkField).not.toHaveValue(currentLink);
        // Creating while connected also settles the previous room before rotating the new code.
        await expect(linkField).toHaveValue(/#rallar-room\?.*joinCode=/, { timeout: 30_000 });
        const nextLink = await linkField.inputValue();
        const nextReference = new URLSearchParams(new URL(nextLink).hash.slice('#rallar-room?'.length)).get('groupId');
        await openOperations(guest, nextLink);
        await expect(guestOperations.getByText(`Entered ${nextReference}.`, { exact: true })).toBeVisible();
        await expect(guestOperations.getByText(`Entered ${reference}.`, { exact: true })).toHaveCount(0);
        await expect(guest).not.toHaveURL(/joinCode=/);
    }
);

roomBrowserTest(
    'shares an unlisted arena, retries listing, and keeps its guest through hiding',
    async ({ page: host, guest }, testInfo) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture.');
        const hostOperations = await openOperations(host, '/');
        const ticketRequested = Promise.withResolvers<void>();
        const releaseTicket = Promise.withResolvers<void>();
        await host.route('**/api/auth/ws-ticket/requests/*', async (route) => {
            ticketRequested.resolve();
            await releaseTicket.promise;
            await route.continue();
        }, { times: 1 });
        const create = hostOperations.getByRole('button', { name: 'New unlisted arena', exact: true });
        try {
            await signIn(host, 'alice');
            await ticketRequested.promise;
            expect(await create.isDisabled()).toBe(true);
        }
        finally {
            releaseTicket.resolve();
        }
        await create.click();
        await expect(hostOperations.getByRole('button', { name: 'List room', exact: true })).toBeEnabled();
        const link = await hostOperations.getByLabel('Room link', { exact: true }).inputValue();
        expect(link).toContain('#rallar-room?');
        expect(link).not.toContain('joinCode=');
        const reference = new URLSearchParams(new URL(link).hash.slice('#rallar-room?'.length)).get('groupId');
        const roomName = await hostOperations.locator('.room-row.active span').innerText();
        const guestOperations = await openOperations(guest, '/');
        await signIn(guest, 'bob');
        await guestOperations.getByRole('button', { name: 'Refresh', exact: true }).click();
        await expect(guestOperations.locator('.room-row').filter({ hasText: roomName })).toHaveCount(0);
        await host.route('**/groups/*/requests/*', async (route) => {
            if (route.request().method() === 'PUT' && route.request().postDataJSON().directoryListing) {
                await route.fulfill({ status: 403, json: { error: 'Listing unavailable' } });
            }
            else {
                await route.continue();
            }
        });
        await hostOperations.getByRole('button', { name: 'List room', exact: true }).click();
        await expect(hostOperations.getByRole('alert')).toContainText('Could not change room listing');
        await expect(hostOperations.getByRole('button', { name: 'List room', exact: true })).toBeEnabled();
        await host.unroute('**/groups/*/requests/*');
        await hostOperations.getByRole('button', { name: 'List room', exact: true }).click();
        await expect(hostOperations.getByRole('button', { name: 'Unlist room', exact: true })).toBeEnabled();
        await guestOperations.getByRole('button', { name: 'Refresh', exact: true }).click();
        await expect(guestOperations.locator('.room-row').filter({ hasText: roomName })).toHaveCount(1);
        await hostOperations.getByRole('button', { name: 'Unlist room', exact: true }).click();
        await expect(hostOperations.getByRole('button', { name: 'List room', exact: true })).toBeEnabled();
        await guestOperations.getByRole('button', { name: 'Refresh', exact: true }).click();
        await expect(guestOperations.locator('.room-row').filter({ hasText: roomName })).toHaveCount(0);
        await openOperations(guest, link);
        await expect(guestOperations.getByText(`Entered ${reference}.`, { exact: true })).toBeVisible();
        await hostOperations.getByRole('button', { name: 'List room', exact: true }).click();
        await hostOperations.getByRole('button', { name: 'Unlist room', exact: true }).click();
        await expect(guestOperations.locator('.room-row.active span')).toHaveText(roomName);
        await expect(hostOperations.getByRole('button', { name: '1m', exact: true })).toBeEnabled({ timeout: 20_000 });
        await hostOperations.getByRole('button', { name: '1m', exact: true }).click();
        await expect(guestOperations.locator('.match-panel strong')).toHaveText(/^[01]:\d{2}$/, { timeout: 20_000 });
        await guest.screenshot({ path: testInfo.outputPath('unlisted-arena-participating.png'), fullPage: true });
    }
);

roomBrowserTest(
    'recovers recent arenas after reload and forgets shortcuts without leaving',
    async ({ page: host, guest }, testInfo) => {
        // Two browsers, fresh invitations, denial/retry, and two reloads share this journey budget.
        roomBrowserTest.setTimeout(180_000);
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture.');
        const hostOperations = await openOperations(host, '/');
        await signIn(host, 'alice');
        await hostOperations.getByRole('button', { name: 'New unlisted arena', exact: true }).click();
        const linkField = hostOperations.getByLabel('Room link', { exact: true });
        await expect(linkField).toHaveValue(/#rallar-room\?/);
        const firstLink = await linkField.inputValue();
        const firstRef = new URLSearchParams(new URL(firstLink).hash.slice('#rallar-room?'.length)).get('groupId');
        if (!firstRef) {
            throw new Error('The first arena must have a scoped share reference.');
        }
        const guestOperations = await openOperations(guest, firstLink);
        await signIn(guest, 'bob');
        const history = guestOperations.getByRole('region', { name: 'Recent rooms', exact: true });
        await expect(history.getByRole('button', { name: `Return to ${firstRef}`, exact: true })).toBeVisible();
        await hostOperations.getByRole('button', { name: 'New code arena', exact: true }).click();
        await expect(linkField).not.toHaveValue(firstLink);
        await expect(linkField).toHaveValue(/joinCode=/, { timeout: 30_000 });
        const secondLink = await linkField.inputValue();
        const secondRef = new URLSearchParams(new URL(secondLink).hash.slice('#rallar-room?'.length)).get('groupId');
        if (!secondRef) {
            throw new Error('The second arena must have a scoped share reference.');
        }
        await openOperations(guest, secondLink);
        await expect(guestOperations.getByText(`Entered ${secondRef}.`, { exact: true })).toBeVisible();
        await expect(history.getByRole('button', { name: `Return to ${firstRef}`, exact: true })).toBeVisible();
        await host.goto('about:blank');
        await guest.reload();
        await openOperationsPanel(guest);
        await expect(guestOperations.getByText(`Entered ${secondRef}.`, { exact: true })).toBeVisible();
        const admissionPath = `**/groups/${firstRef}/join/requests/*`;
        await guest.route(
            admissionPath,
            (route) => route.fulfill({ status: 403, json: { error: 'Room no longer available' } })
        );
        await history.getByRole('button', { name: `Return to ${firstRef}`, exact: true }).click();
        await expect(guestOperations.getByRole('alert')).toContainText('Room entry was denied');
        await guest.unroute(admissionPath);
        await history.getByRole('button', { name: `Return to ${firstRef}`, exact: true }).click();
        await expect(guestOperations.getByText(`Entered ${firstRef}.`, { exact: true })).toBeVisible();
        await expect(guestOperations.getByLabel('Room code', { exact: true })).toHaveValue('');
        await history.getByRole('button', { name: `Forget ${secondRef}`, exact: true }).click();
        await expect(history.getByRole('button', { name: `Return to ${secondRef}`, exact: true })).toHaveCount(0);
        await expect(guestOperations.getByText(`Entered ${firstRef}.`, { exact: true })).toBeVisible();
        await guest.reload();
        await openOperationsPanel(guest);
        await expect(history.getByRole('button', { name: `Return to ${firstRef}`, exact: true })).toBeVisible();
        await expect(history.getByRole('button', { name: `Return to ${secondRef}`, exact: true })).toHaveCount(0);
        await guest.screenshot({ path: testInfo.outputPath('recent-arena-recovery.png'), fullPage: true });
    }
);

test(
    'recovers from an unavailable temporary arena through Recent rooms and creates another room',
    async ({ page }, testInfo) => {
        test.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture.');
        const operations = await openOperations(page, '/');
        await signIn(page, 'alice');
        const created = page.waitForResponse((response) =>
            response.request().method() === 'POST' && /\/groups\/(?:[^/]+\/)?requests\//.test(response.url())
        );
        await operations.getByRole('button', { name: 'New Arena', exact: true }).click();
        const response = await created;
        expect(response.ok()).toBe(true);
        expect(response.request().postDataJSON().retention).toEqual({ mode: 'temporary', reconnectGraceMs: 600_000 });
        expect((await response.json()).group.metadata.rallarRetention).toEqual({
            mode: 'temporary',
            reconnectGraceMs: 600_000,
            emptyPresenceFingerprint: null
        });
        await expect(operations.getByLabel('Room link', { exact: true })).toHaveValue(/#rallar-room\?/);
        await page.screenshot({ path: testInfo.outputPath('temporary-arena-created.png'), fullPage: true });
        const linkField = operations.getByLabel('Room link', { exact: true });
        const firstLink = await linkField.inputValue();
        const reference = new URLSearchParams(new URL(firstLink).hash.slice('#rallar-room?'.length)).get('groupId');
        if (!reference) {
            throw new Error('The temporary room must have a scoped share reference.');
        }
        const history = operations.getByRole('region', { name: 'Recent rooms', exact: true });
        await expect(history.getByRole('button', { name: `Return to ${reference}`, exact: true })).toBeVisible();
        await operations.getByRole('button', { name: 'New Arena', exact: true }).click();
        await expect(linkField).not.toHaveValue(firstLink);
        await expect(linkField).toHaveValue(/#rallar-room\?/);
        const currentLink = await linkField.inputValue();
        const currentName = await operations.locator('.room-row.active span').innerText();
        const createBody = response.request().postDataJSON();
        const authorization = await response.request().headerValue('authorization');
        if (!authorization) {
            throw new Error('The owner room mutation must be authenticated.');
        }
        // The public owner API arranges unavailability; it does not simulate seven days or physical purge.
        const archived = await page.request.put(
            response.url().replace(/\/groups\/.*$/, `/groups/${reference}/requests/${crypto.randomUUID()}`),
            {
                headers: {
                    authorization,
                    'x-client-id': await response.request().headerValue('x-client-id') ?? '',
                    'x-session-id': await response.request().headerValue('x-session-id') ?? ''
                },
                data: {
                    status: 'archived',
                    actorPrincipalId: createBody.actorPrincipalId,
                    actorSessionId: createBody.actorSessionId
                }
            }
        );
        expect(archived.ok(), await archived.text()).toBe(true);
        expect((await archived.json()).group.status).toBe('archived');
        await history.getByRole('button', { name: `Return to ${reference}`, exact: true }).click();
        // Another alert says that the previous arena, whose only owner is this player, could not be left.
        const denial = operations.getByRole('alert').filter({ hasText: 'Room entry was denied' });
        await expect(denial).toBeVisible();
        await expect(operations.getByText(`Entered ${reference}.`, { exact: true })).toHaveCount(0);
        await expect(linkField).toHaveValue(currentLink);
        await expect(operations.locator('.room-row.active span')).toHaveText(currentName);
        await denial.scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath('temporary-arena-unavailable.png'), fullPage: true });
        await operations.getByRole('button', { name: 'Cancel room entry', exact: true }).click();
        await operations.getByRole('button', { name: 'New Arena', exact: true }).click();
        await expect(linkField).not.toHaveValue(currentLink);
        await expect(linkField).not.toHaveValue(firstLink);
        await expect(linkField).toHaveValue(/#rallar-room\?/);
        await expect(operations.locator('.room-row.active')).toHaveCount(1);
        await page.screenshot({ path: testInfo.outputPath('temporary-arena-recovered.png'), fullPage: true });
    }
);

async function signIn(page: Page, username: string): Promise<void> {
    const operations = page.getByRole('region', { name: 'Arena operations' });
    await operations.getByLabel('Username', { exact: true }).fill(username);
    await operations.getByLabel('Password', { exact: true }).fill('secret');
    await operations.getByRole('button', { name: 'Enter Arena', exact: true }).click();
    await expect(operations.getByRole('button', { name: 'New Arena', exact: true })).toBeVisible();
}

async function openOperations(page: Page, url: string) {
    await page.goto(url);
    await expect(page.getByRole('main')).toBeVisible();
    await openOperationsPanel(page);
    return page.getByRole('region', { name: 'Arena operations' });
}

async function openOperationsPanel(page: Page): Promise<void> {
    const button = page.getByRole('button', { name: 'Ops', exact: true });
    if (await button.isVisible()) {
        await button.click();
    }
}

roomBrowserTest(
    'refuses an extra player by row and link, watches a live arena, keeps the role after reload, promotes explicitly and leaves',
    async ({ page: host, guest: watcher }, testInfo) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local full-stack server.');
        const hostOperations = await openOperations(host, '/');
        await signIn(host, 'alice');
        const creation = host.waitForResponse((response) =>
            response.request().method() === 'POST' && /\/groups\/requests\//.test(response.url())
        );
        await hostOperations.getByRole('button', { name: 'New Arena', exact: true }).click();
        const created = await creation;
        expect((await created.json()).group.maxMembers).toBe(16);
        const link = hostOperations.getByLabel('Room link', { exact: true });
        await expect(link).toHaveValue(/#rallar-room\?/);
        const roomName = await hostOperations.locator('.room-row.active span').innerText();
        const startMatch = hostOperations.getByRole('button', { name: '5m', exact: true });
        await expect(startMatch).toBeEnabled();
        await startMatch.click();
        const hostCanvas = host.getByLabel('AR Eye Hunter gameplay canvas');
        await expect(hostCanvas).toHaveAttribute('data-arena-match-id', /^match:/);
        const matchId = await hostCanvas.getAttribute('data-arena-match-id');
        if (!matchId) {
            throw new Error('The host must publish an accepted match.');
        }
        const watcherOperations = await openOperations(watcher, '/');
        await signIn(watcher, 'bob');
        const refresh = watcherOperations.getByRole('button', { name: 'Refresh', exact: true });
        await refresh.click();
        const row = watcherOperations.locator('button.room-row').filter({ hasText: roomName });
        await expect(row).toBeEnabled();
        // The arena fills up while the watcher's list still offers it: a page reads the list one read at a time, so
        // a held read keeps every later one, the automatic ones too, from showing the arena as full before the click.
        const releaseDirectory = Promise.withResolvers<void>();
        let directoryHeld = false;
        await watcher.route('**/group-directory?*', async (route) => {
            directoryHeld = true;
            await releaseDirectory.promise;
            await route.continue();
        });
        await expect(async () => {
            await refresh.click();
            expect(directoryHeld).toBe(true);
        }).toPass();
        await setSpectatingArenaCapacity(host, created, 1);
        const watcherErrors: string[] = [];
        watcher.on('pageerror', (error) => void watcherErrors.push(error.message));
        const full = watcherOperations.getByText('This room is full. Choose another one or start your own.', {
            exact: true
        });
        await row.click();
        releaseDirectory.resolve();
        await expect(full).toBeVisible();
        await expect(row).toContainText('Full');
        await expect(row).toBeDisabled();
        const shareLink = new URL(await link.inputValue());
        await watcher.evaluate((hash) => {
            window.location.hash = hash;
        }, shareLink.hash);
        const roomEntry = watcherOperations.getByRole('region', { name: 'Shared room entry', exact: true });
        await expect(roomEntry.getByRole('alert')).toHaveText(
            'This room is full. Choose another one or start your own.'
        );
        await watcher.screenshot({ path: testInfo.outputPath('full-arena-by-link.png'), fullPage: true });
        await watcherOperations.getByRole('button', { name: `Watch ${roomName}`, exact: true }).click();
        const canvas = watcher.getByLabel('AR Eye Hunter gameplay canvas');
        await expect(canvas).toHaveAttribute('data-arena-participation', 'spectator');
        await expect(canvas).toHaveAttribute('data-arena-match-id', matchId);
        await expect(watcherOperations.getByText('Watching', { exact: true })).toBeVisible();
        await expect(full).toHaveCount(0);
        await expect(canvas).toHaveAttribute('data-arena-shot-sequence', '0');
        await canvas.click({ position: { x: 400, y: 200 }, force: true });
        await expect(canvas).toHaveAttribute('data-arena-shot-sequence', '0');
        await expect(canvas).toHaveAttribute('data-arena-avatar-count', /^[1-9]\d*$/, { timeout: 20_000 });
        await watcher.reload();
        await openOperationsPanel(watcher);
        await expect(canvas).toHaveAttribute('data-arena-participation', 'spectator');
        await expect(canvas).toHaveAttribute('data-arena-match-id', matchId);
        await expect(watcherOperations.getByRole('button', { name: 'Join as player', exact: true })).toBeVisible();
        await watcher.screenshot({ path: testInfo.outputPath('watching-arena.png'), fullPage: true });
        await watcherOperations.getByRole('button', { name: 'Join as player', exact: true }).click();
        await expect(full).toBeVisible();
        expect(watcherErrors).toEqual([]);
        await expect(canvas).toHaveAttribute('data-arena-participation', 'spectator');
        await setSpectatingArenaCapacity(host, created, 2);
        await watcherOperations.getByRole('button', { name: 'Join as player', exact: true }).click();
        await expect(canvas).toHaveAttribute('data-arena-participation', 'player');
        await watcherOperations.getByRole('button', { name: 'Leave arena', exact: true }).click();
        await expect(watcher.locator('.arena-shell')).toHaveAttribute('data-room-ready', 'false');
    }
);

async function setSpectatingArenaCapacity(page: Page, created: Response, maxMembers: number): Promise<void> {
    const snapshot = await created.json();
    const request = created.request();
    const authorization = await request.headerValue('authorization');
    if (!authorization) {
        throw new Error('The room owner request must be authenticated.');
    }
    const body = request.postDataJSON();
    const response = await page.request.put(
        created.url().replace(/\/groups\/.*$/, `/groups/${snapshot.group.groupId}/requests/${crypto.randomUUID()}`),
        {
            headers: {
                authorization,
                'x-client-id': await request.headerValue('x-client-id') ?? '',
                'x-session-id': await request.headerValue('x-session-id') ?? ''
            },
            data: { maxMembers, actorPrincipalId: body.actorPrincipalId, actorSessionId: body.actorSessionId }
        }
    );
    expect(response.ok(), await response.text()).toBe(true);
}

test('preserves the share code through a room-cache gap', async ({ page }) => {
    test.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires local full-stack services.');
    await roomSharingCacheRecoveryJourney(page, 'arena');
});

test('recovers rotation controls after leaving and returning before a response arrives', async ({ page }) => {
    test.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires local full-stack services.');
    await roomRotationReturnJourney(page, 'arena');
});
