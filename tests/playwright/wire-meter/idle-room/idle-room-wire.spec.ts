import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

import {
    startCaddyContainer,
    type CaddyContainer
} from '../../../../packages/shared-test/hosted-caddy/start-caddy-container.ts';
import { writeHostedApiCaddyfile } from '../../../../packages/shared-test/hosted-caddy/write-hosted-api-caddyfile.ts';
import {
    IDLE_ROOM_MEMBER_COUNT,
    IDLE_ROOM_WORKLOAD
} from '../../../../packages/shared-test/wire-meter/wire-budgets.ts';
import { TlsMeteredConnections } from '../metered-connections.ts';
import { IDLE_ROOM_API, IDLE_ROOM_API_BASE_URL, IDLE_ROOM_PAGE_ORIGIN } from '../wire-meter-services.ts';
import { WireMeter } from '../wire-meter.ts';
import type {} from './idle-room-page-contract.ts';
import { openIdleRoomPageServer, type IdleRoomPageServer } from './open-idle-room-page-server.ts';

/** What a joining member receives beside its renewals is over after about 5 s. */
const SETTLE_MS = 15_000;
/** Two or three renewals of the client session fall into it, and one more adds 1 to 3% to a member's figures. */
const WINDOW_MS = 60_000;

let caddy: CaddyContainer | undefined;
let pageServer: IdleRoomPageServer | undefined;

// The hosted api role's own Caddyfile, except that Caddy signs the certificate itself and leaves the machine's ports free.
test.beforeAll(async ({ playwright }, testInfo) => {
    const caddyfile = testInfo.outputPath('Caddyfile');
    const { listenPort, advertisedPort, caddyHttpPort } = IDLE_ROOM_API;
    await writeHostedApiCaddyfile({
        destination: caddyfile,
        apiHost: `localhost:${advertisedPort}`,
        apiReplicaPorts: [listenPort]
    });
    const ports = `\thttp_port ${caddyHttpPort}\n\thttps_port ${advertisedPort}\n`;
    const globalOptions = `{\n\tadmin off\n\tlocal_certs\n\tskip_install_trust\n${ports}}\n`;
    await writeFile(caddyfile, globalOptions + await readFile(caddyfile, 'utf8'));
    caddy = await startCaddyContainer({
        caddyfile,
        network: ['--network', 'host'],
        hostPorts: [advertisedPort, caddyHttpPort]
    });

    const request = await playwright.request.newContext({ ignoreHTTPSErrors: true });
    await expect(async () => expect((await request.get(`${IDLE_ROOM_API_BASE_URL}/api/config`)).ok()).toBe(true))
        .toPass({ timeout: 20_000 });
    await request.dispose();
    pageServer = await openIdleRoomPageServer(Number(new URL(IDLE_ROOM_PAGE_ORIGIN).port));
});

test.afterAll(async () => {
    await Promise.all([pageServer?.close(), caddy?.stop()]);
});

test('a room of two whose members only renew their presence', async ({ browser }) => {
    const meter = await WireMeter.open(IDLE_ROOM_API, new TlsMeteredConnections(browser, IDLE_ROOM_API));
    try {
        const creator = await openMember(await meter.openMemberContext('creator'));
        const room = await creator.evaluate(
            (maxMembers) => window.idleRoomPage.createRoom(maxMembers),
            IDLE_ROOM_MEMBER_COUNT
        );
        const joiner = await openMember(await meter.openMemberContext('joiner'));
        await joiner.evaluate((roomRef) => window.idleRoomPage.joinRoom(roomRef), room);
        await creator.waitForTimeout(SETTLE_MS);
        await meter.writeWindow({ workload: IDLE_ROOM_WORKLOAD, windowMs: WINDOW_MS, pacingTopicId: null });
    }
    finally {
        await meter.close();
    }
});

async function openMember(context: BrowserContext): Promise<Page> {
    const page = await context.newPage();
    await page.goto(IDLE_ROOM_PAGE_ORIGIN);
    await page.evaluate(
        (input) => window.idleRoomPage.signIn(input),
        { apiBaseUrl: IDLE_ROOM_API_BASE_URL, username: `idle-${randomUUID().slice(0, 12)}` }
    );
    return page;
}
