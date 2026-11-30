import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { build, preview } from 'vite';
import { toApiMutationRequestPath } from '../../../packages/shared/api/mutation/api-mutation-request.ts';
import { runManagedClusterProof } from '../../../packages/shared-test/black-box-runner/cluster-proofs/run-managed-cluster-proof.mts';
import { ApiV1RtcTopologyProofApi, requestJson } from '../../../packages/shared-test/black-box-runner/topology-replay/api-v1-rtc-topology-proof-api.mts';
import { assertIdleViewReads } from '../assert-idle-view-reads.ts';
import { openArenaOperations } from '../room-player-journey.ts';

await runManagedClusterProof({
    applicationNamePrefix: 'vacancy',
    async runScenario({ plans, artifactDir }) {
        const [, first, second] = plans;
        assert.ok(first && second && first.port !== second.port);
        const users = new ApiV1RtcTopologyProofApi({
            admin: { username: 'admin', password: 'admin' }, alice: { username: 'alice', password: 'secret' },
            bob: { username: 'bob', password: 'secret' }
        });
        const owner = await users.login({ principal: 'admin', label: 'organizer', apiBaseUrl: first.baseUrl,
            wsBaseUrl: first.baseUrl.replace(/^http/, 'ws') });
        const groupId = crypto.randomUUID();
        await requestJson(first.baseUrl, toApiMutationRequestPath('/api/state/apps/ar-eye-hunter/workspaces/default/groups', crypto.randomUUID()), {
            method: 'POST', session: owner, expectedStatus: 201,
            body: { groupId, displayName: 'One available seat', kind: 'room', joinMode: 'open', createdByPrincipalId: owner.clientId,
                maxMembers: 2, retention: { mode: 'temporary' }, scheduledStartAtEpochMs: Date.now() + 300_000, guestBooking: true }
        });
        const outDir = resolve(artifactDir, 'arena');
        const root = resolve('apps/ar-eye-hunter-v1');
        await build({ root, build: { outDir }, logLevel: 'warn' });
        await using resources = new AsyncDisposableStack();
        const pages = [];
        for (const node of [first, second]) {
            const site = await preview({ root, configFile: false, build: { outDir },
                preview: { host: '127.0.0.1', port: 0, proxy: { '/api': { target: node.baseUrl, ws: true, changeOrigin: true } } } });
            resources.defer(() => site.close());
            const browser = await chromium.launch();
            resources.defer(() => browser.close());
            const page = await browser.newPage();
            const origin = site.resolvedUrls?.local[0];
            assert.ok(origin);
            const clock = await page.request.get(new URL('/api/time', origin).href);
            expect(await clock.json()).toMatchObject({ serverPeerId: 'vacancy-' + node.port });
            pages.push({ page, link: origin + '#rallar-session?applicationId=ar-eye-hunter&workspaceId=default&groupId=' + groupId });
        }
        const [holder, visitor] = pages;
        assert.ok(holder && visitor);
        await holder.page.goto(holder.link);
        await openArenaOperations(holder.page);
        const reservation = holder.page.getByRole('region', { name: 'Guest reservation' });
        await reservation.getByRole('button', { name: 'Reserve as a guest' }).click();
        await expect(reservation).toContainText('Your lobby seat is reserved.');

        let ready = false;
        let changed = false;
        visitor.page.on('websocket', socket => {
            if (new URL(socket.url()).pathname.endsWith('/session/guest/watch')) {
                socket.on('framereceived', ({ payload }) => {
                    if (payload === 'ready') ready = true;
                    if (payload === 'changed') changed = true;
                });
            }
        });
        const readySnapshot = visitor.page.waitForRequest(request =>
            ready && request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/session/guest/preview'));
        await visitor.page.goto(visitor.link);
        await openArenaOperations(visitor.page);
        const previewPanel = visitor.page.getByRole('region', { name: 'Guest reservation' });
        const reserve = previewPanel.getByRole('button', { name: 'Reserve as a guest' });
        await expect(reserve).toBeDisabled();
        const initial = await (await readySnapshot).response();
        assert.ok(initial?.ok());
        await initial.finished();
        await assertIdleViewReads(visitor.page, 'guest-booking');
        changed = false;
        await reservation.getByRole('button', { name: 'Withdraw guest reservation' }).click();
        await expect(reservation.getByRole('button', { name: 'Reserve as a guest' })).toBeEnabled();
        await expect.poll(() => changed, { timeout: 10_000, message: 'waiting guest receives a vacancy frame from the other node' }).toBe(true);
        await expect(reserve).toBeEnabled();
        await reserve.click();
        await expect(previewPanel).toContainText('Your lobby seat is reserved.');

        const racingGroup = crypto.randomUUID();
        await requestJson(first.baseUrl, toApiMutationRequestPath('/api/state/apps/ar-eye-hunter/workspaces/default/groups', crypto.randomUUID()), {
            method: 'POST', session: owner, expectedStatus: 201,
            body: { groupId: racingGroup, displayName: 'Last seat race', kind: 'room', joinMode: 'open', createdByPrincipalId: owner.clientId,
                maxMembers: 2, retention: { mode: 'temporary' }, scheduledStartAtEpochMs: Date.now() + 300_000, guestBooking: true }
        });
        const competing = await Promise.all(pages.map(async ({ page, link }) => {
            await page.goto(link.replace(groupId, racingGroup));
            await openArenaOperations(page);
            const panel = page.getByRole('region', { name: 'Guest reservation' });
            await expect(panel.getByRole('button', { name: 'Reserve as a guest' })).toBeEnabled();
            return { page, panel };
        }));
        const requestsReady = Promise.withResolvers<void>();
        let requests = 0;
        await Promise.all(competing.map(async ({ page, panel }) => {
            await page.route('**/groups/' + racingGroup + '/session/guest/requests/*', async route => {
                if (++requests === 2) requestsReady.resolve();
                await requestsReady.promise;
                await route.continue();
            }, { times: 1 });
            await panel.getByRole('button', { name: 'Reserve as a guest' }).click();
        }));
        await expect.poll(async () => Promise.all(competing.map(({ panel }) => panel.getByText('Your lobby seat is reserved.').isVisible()))
            .then(states => states.filter(Boolean).length)).toBe(1);
        const winnerIndex = await competing[0].panel.getByText('Your lobby seat is reserved.').isVisible() ? 0 : 1;
        const winner = competing[winnerIndex];
        const waiter = competing[1 - winnerIndex];
        await waiter.panel.getByRole('button', { name: 'Join waitlist' }).click();
        await expect(waiter.panel).toContainText('You are on the waitlist.');
        await assertIdleViewReads(waiter.page, 'guest-booking');
        await winner.panel.getByRole('button', { name: 'Withdraw guest reservation' }).click();
        await expect(waiter.panel.getByRole('button', { name: 'Accept seat offer' })).toBeEnabled();
        await expect(winner.panel.getByRole('button', { name: 'Reserve as a guest' })).toBeDisabled();
        await waiter.panel.getByRole('button', { name: 'Accept seat offer' }).click();
        await expect(waiter.panel).toContainText('Your lobby seat is reserved.');
        await expect(winner.panel.getByRole('button', { name: 'Reserve as a guest' })).toBeDisabled();
    }
});
