import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { build, preview } from 'vite';
import { runManagedClusterProof } from '../../../packages/shared-test/black-box-runner/cluster-proofs/run-managed-cluster-proof.mts';
import {
    ApiV1RtcTopologyProofApi,
    requestJson
} from '../../../packages/shared-test/black-box-runner/topology-replay/api-v1-rtc-topology-proof-api.mts';
import { toApiMutationRequestPath } from '../../../packages/shared/api/mutation/api-mutation-request.ts';
import { assertIdleViewReads } from '../assert-idle-view-reads.ts';
import { openArenaOperations } from '../room-player-journey.ts';
import { proveScheduledStandby } from './scheduled-standby-cluster-journey.mts';

/** Clear of the replica links, which listen 100 ports above the three API processes. */
const PAGE_PORTS = [19491, 19492] as const;

await runManagedClusterProof({
    applicationNamePrefix: 'vacancy',
    environmentOverrides: { CORS_ORIGINS: PAGE_PORTS.map((port) => `http://127.0.0.1:${port}`).join() },
    async runScenario({ plans, artifactDir }) {
        const [, first, second] = plans;
        assert.ok(first && second && first.port !== second.port);
        const users = new ApiV1RtcTopologyProofApi({
            admin: { username: 'admin', password: 'admin' },
            alice: { username: 'alice', password: 'secret' },
            bob: { username: 'bob', password: 'secret' }
        });
        const owner = await users.login({
            principal: 'admin',
            label: 'organizer',
            apiBaseUrl: first.baseUrl,
            wsBaseUrl: first.baseUrl.replace(/^http/, 'ws')
        });
        async function createSession(displayName: string) {
            const groupId = crypto.randomUUID();
            await requestJson(
                first.baseUrl,
                toApiMutationRequestPath(
                    '/api/state/apps/ar-eye-hunter/workspaces/default/groups',
                    crypto.randomUUID()
                ),
                {
                    method: 'POST',
                    session: owner,
                    expectedStatus: 201,
                    body: {
                        groupId,
                        displayName,
                        kind: 'room',
                        joinMode: 'open',
                        createdByPrincipalId: owner.clientId,
                        maxMembers: 2,
                        retention: { mode: 'temporary' },
                        scheduledStartAtEpochMs: Date.now() + 300_000,
                        guestBooking: true
                    }
                }
            );
            return groupId;
        }
        const groupId = await createSession('One available seat');
        const root = resolve('apps/ar-eye-hunter-v1');
        await using resources = new AsyncDisposableStack();
        const pages = [];
        for (const [index, node] of [first, second].entries()) {
            const outDir = resolve(artifactDir, 'arena-' + node.port);
            await build({
                root,
                define: { 'import.meta.env.API_BASE_URL': JSON.stringify(node.baseUrl) },
                build: { outDir },
                logLevel: 'warn'
            });
            const site = await preview({
                root,
                configFile: false,
                build: { outDir },
                preview: {
                    host: '127.0.0.1',
                    port: PAGE_PORTS[index],
                    strictPort: true,
                    proxy: { '/api': { target: node.baseUrl, ws: true, changeOrigin: true } }
                }
            });
            resources.defer(() => site.close());
            const browser = await chromium.launch();
            resources.defer(() => browser.close());
            const page = await browser.newPage();
            const origin = site.resolvedUrls?.local[0];
            assert.ok(origin);
            const clock = await page.request.get(new URL('/api/time', origin).href);
            expect(await clock.json()).toMatchObject({ serverPeerId: 'vacancy-' + node.port });
            pages.push({
                page,
                link: origin + '#rallar-session?applicationId=ar-eye-hunter&workspaceId=default&groupId=' + groupId
            });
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
        visitor.page.on('websocket', (socket) => {
            if (new URL(socket.url()).pathname.endsWith('/session/guest/watch')) {
                socket.on('framereceived', ({ payload }) => {
                    if (payload === 'ready') {
                        ready = true;
                    }
                    if (payload === 'changed') {
                        changed = true;
                    }
                });
            }
        });
        const readySnapshot = visitor.page.waitForRequest((request) =>
            ready && request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/session/guest/preview')
        );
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
        await expect.poll(() => changed, {
            timeout: 10_000,
            message: 'waiting guest receives a vacancy frame from the other node'
        }).toBe(true);
        await expect(reserve).toBeEnabled();
        await reserve.click();
        await expect(previewPanel).toContainText('Your lobby seat is reserved.');

        const racingGroup = await createSession('Last seat race');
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
            await page.route('**/groups/' + racingGroup + '/session/guest/requests/*', async (route) => {
                if (++requests === 2) {
                    requestsReady.resolve();
                }
                await requestsReady.promise;
                await route.continue();
            }, { times: 1 });
            await panel.getByRole('button', { name: 'Reserve as a guest' }).click();
        }));
        await expect.poll(async () =>
            Promise.all(competing.map(({ panel }) => panel.getByText('Your lobby seat is reserved.').isVisible()))
                .then((states) => states.filter(Boolean).length)
        ).toBe(1);
        const winnerIndex = await competing[0].panel.getByText('Your lobby seat is reserved.').isVisible() ? 0 : 1;
        const winner = competing[winnerIndex];
        const waiter = competing[1 - winnerIndex];
        await waiter.panel.getByRole('button', { name: 'Join waitlist' }).click();
        await expect(waiter.panel).toContainText('You are on the waitlist.');
        // The private revision and the HTTP acknowledgement can arrive in either order.
        await expect(() => assertIdleViewReads(waiter.page, 'guest-booking')).toPass({ timeout: 20_000 });
        await winner.panel.getByRole('button', { name: 'Withdraw guest reservation' }).click();
        await expect(waiter.panel.getByRole('button', { name: 'Accept seat offer' })).toBeEnabled();
        await expect(winner.panel.getByRole('button', { name: 'Reserve as a guest' })).toBeDisabled();
        await waiter.panel.getByRole('button', { name: 'Accept seat offer' }).click();
        await expect(waiter.panel).toContainText('Your lobby seat is reserved.');
        await expect(winner.panel.getByRole('button', { name: 'Reserve as a guest' })).toBeDisabled();

        // The direct applicant reviewed a vacancy before the holder booked. Deliver that request at withdrawal.
        const heldGroup = await createSession('Exclusive waitlist offer');
        await holder.page.goto(holder.link.replace(groupId, heldGroup));
        await openArenaOperations(holder.page);
        const held = Promise.withResolvers<void>();
        const send = Promise.withResolvers<void>();
        await holder.page.route('**/groups/' + heldGroup + '/session/guest/requests/*', async (route) => {
            held.resolve();
            await send.promise;
            await route.continue();
        }, { times: 1 });
        await reservation.getByRole('button', { name: 'Reserve as a guest' }).click();
        await held.promise;
        const signedHolder = await users.login({
            principal: 'alice',
            label: 'seat-holder',
            apiBaseUrl: first.baseUrl,
            wsBaseUrl: first.baseUrl.replace(/^http/, 'ws')
        });
        async function holderDecision(action: 'reserve' | 'withdraw') {
            const path = '/api/state/apps/ar-eye-hunter/workspaces/default/groups/' + heldGroup + '/session';
            return requestJson(first.baseUrl, toApiMutationRequestPath(path, crypto.randomUUID()), {
                method: 'POST',
                session: signedHolder,
                body: { action, expectedScheduleRevision: 1, startsAtEpochMs: null }
            });
        }
        try {
            await holderDecision('reserve');
            await visitor.page.goto(visitor.link.replace(groupId, heldGroup));
            await openArenaOperations(visitor.page);
            await previewPanel.getByRole('button', { name: 'Join waitlist' }).click();
            await expect(previewPanel).toContainText('You are on the waitlist.');
            const directResult = holder.page.waitForResponse((response) =>
                new URL(response.url()).pathname.includes('/groups/' + heldGroup + '/session/guest/requests/')
            );
            const released = holderDecision('withdraw');
            send.resolve();
            await released;
            expect((await directResult).ok()).toBe(false);
            const expiry = await previewPanel.getByText(/^Your seat is held until /).innerText();
            await previewPanel.getByRole('button', { name: 'Get transfer code' }).click();
            const code = await previewPanel.getByLabel('Your transfer code', { exact: true }).innerText();
            await reservation.getByLabel('Enter transfer code', { exact: true }).fill(code);
            const gate = Promise.withResolvers<void>();
            let received = 0;
            const path = '**/groups/' + heldGroup + '/session/guest/requests/*';
            for (const actor of [holder.page, visitor.page]) {
                await actor.route(path, async (route) => {
                    if (++received === 2) {
                        gate.resolve();
                    }
                    await gate.promise;
                    await route.continue();
                }, { times: 1 });
            }
            const responses = [holder.page, visitor.page].map((actor) =>
                actor.waitForResponse((response) =>
                    new URL(response.url()).pathname.includes('/groups/' + heldGroup + '/session/guest/requests/')
                )
            );
            await Promise.all([
                previewPanel.getByRole('button', { name: 'Accept seat offer' }).click(),
                reservation.getByRole('button', { name: 'Transfer my place' }).click()
            ]);
            const [moved, accepted] = await Promise.all(responses);
            expect(Number(moved.ok()) + Number(accepted.ok())).toBe(1);
            if (moved.ok()) {
                await expect(previewPanel).toContainText('Your place moved to another browser.');
                await expect(reservation.getByText(/^Your seat is held until /)).toHaveText(expiry);
                await reservation.getByRole('button', { name: 'Accept seat offer' }).click();
            }
            const allocated = moved.ok() ? reservation : previewPanel;
            const other = moved.ok() ? previewPanel : reservation;
            await expect(allocated).toContainText('Your lobby seat is reserved.');
            await expect(other.getByRole('button', { name: 'Reserve as a guest' })).toBeDisabled();
        }
        finally {
            send.resolve();
        }
        const browsers = [holder.page.context().browser()!, visitor.page.context().browser()!];
        await Promise.all([holder.page.close(), visitor.page.close()]);
        await proveScheduledStandby({
            first: { api: first.baseUrl, origin: new URL(holder.link).origin + '/', browser: browsers[0]! },
            second: { api: second.baseUrl, origin: new URL(visitor.link).origin + '/', browser: browsers[1]! },
            owner,
            users
        });
    }
});
