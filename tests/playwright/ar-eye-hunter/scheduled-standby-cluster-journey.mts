import { expect as playwrightExpect, type Browser, type Page } from '@playwright/test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
    ApiV1RtcTopologyProofApi,
    requestJson,
    type ProofSession
} from '../../../packages/shared-test/black-box-runner/topology-replay/api-v1-rtc-topology-proof-api.mts';
import { decodeSeriesView } from '../../../packages/shared/api/group-sessions/decode-session-series-view.ts';
import { toApiMutationRequestPath } from '../../../packages/shared/api/mutation/api-mutation-request.ts';
import { assertIdleViewReads } from '../assert-idle-view-reads.ts';
import { openArenaOperations } from '../room-player-journey.ts';

const expect = playwrightExpect.configure({ timeout: 25_000 });

interface BrowserNode {
    readonly origin: string;
    readonly browser: Browser;
    readonly api: string;
}

async function signIn(page: Page, origin: string, username: string, password: string) {
    await page.goto(origin);
    await openArenaOperations(page);
    await page.getByLabel('Username', { exact: true }).fill(username);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Enter Arena', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Scheduled sessions', exact: true })).toBeVisible({
        timeout: 25_000
    });
}

/** Both game clients remain mounted on distinct API nodes across acceptance, expiry and host handover. */
export async function proveScheduledStandby({ first, second, owner, users }: {
    readonly first: BrowserNode;
    readonly second: BrowserNode;
    readonly owner: ProofSession;
    readonly users: ApiV1RtcTopologyProofApi;
}) {
    await using resources = new AsyncDisposableStack();
    async function pageFor(node: BrowserNode) {
        const page = await node.browser.newPage();
        resources.defer(() => page.close());
        return page;
    }
    const [host, deputy, earlier, later] = await Promise.all([
        pageFor(first),
        pageFor(second),
        pageFor(first),
        pageFor(second)
    ]);
    const login = (principal: 'alice' | 'bob') =>
        users.login({
            principal,
            label: principal,
            apiBaseUrl: second.api,
            wsBaseUrl: second.api.replace(/^http/, 'ws')
        });
    const [alice, bob] = await Promise.all([login('alice'), login('bob')]);
    await Promise.all([
        signIn(host, first.origin, 'admin', 'admin'),
        signIn(deputy, second.origin, 'bob', 'secret'),
        signIn(earlier, first.origin, 'alice', 'secret')
    ]);
    const scope = '/api/state/apps/ar-eye-hunter/workspaces/default';
    const query = 'applicationId=ar-eye-hunter&workspaceId=default&groupId=';
    const seriesId = crypto.randomUUID();
    const title = 'AR Eye Hunter Arena: Standby ' + seriesId;
    const createPath = (path: string) => toApiMutationRequestPath(path, crypto.randomUUID());
    const roomB = crypto.randomUUID();
    await requestJson(first.api, createPath(scope + '/groups'), {
        method: 'POST',
        session: owner,
        expectedStatus: 201,
        body: {
            groupId: roomB,
            displayName: 'Other arena',
            kind: 'room',
            joinMode: 'open',
            createdByPrincipalId: owner.clientId,
            maxMembers: 4,
            retention: { mode: 'temporary' }
        }
    });
    await earlier.getByLabel('Room reference', { exact: true }).fill(roomB);
    await earlier.getByRole('button', { name: 'Enter room', exact: true }).click();
    const inB = earlier.getByRole('region', { name: 'Members of ' + roomB, exact: true });
    await expect(inB).toContainText('alice · Present');

    // A real weekly date opens ten minutes before its start. Allow time to book the full room before opening.
    const start = new Date(Math.ceil((Date.now() + 635_000) / 60_000) * 60_000);
    const day = start.toISOString().slice(0, 10);
    const seriesPath = scope + '/series/' + seriesId;
    await requestJson(first.api, createPath(seriesPath), {
        method: 'POST',
        session: owner,
        body: {
            action: 'publish',
            displayName: title,
            capacity: 4,
            liveStandby: true,
            schedule: { firstDate: day, endDate: day, localTime: start.toISOString().slice(11, 16), timeZone: 'UTC' }
        }
    });
    const view = decodeSeriesView(await requestJson(second.api, seriesPath, { method: 'GET' }));
    const room = view.occurrences[0]!.roomRef;
    const sessionPath = scope + '/groups/' + room.groupId + '/session';
    const reserve = (who: ProofSession, action: 'reserve' | 'wait') =>
        requestJson(who.apiBaseUrl, createPath(sessionPath), {
            session: who,
            method: 'POST',
            body: { action, startsAtEpochMs: null, expectedScheduleRevision: 1 }
        });
    function guestSeat(secret: string, action: 'reserve' | 'withdraw') {
        return requestJson(second.api, createPath(sessionPath + '/guest'), {
            method: 'POST',
            body: { guestSecret: secret, expectedScheduleRevision: 1, action }
        });
    }
    const heldSeats = [randomBytes(32).toString('hex'), randomBytes(32).toString('hex')];
    await reserve(bob, 'reserve');
    for (const seat of heldSeats) {
        await guestSeat(seat, 'reserve');
    }
    await reserve(alice, 'wait');
    const invitation = '?series=' + seriesId + '&date=1#rallar-session?' + query + room.groupId;
    await Promise.all(
        ([[host, first.origin], [deputy, second.origin], [later, second.origin]] as const).map(
            async ([page, origin]) => {
                await page.goto(origin + invitation);
                await openArenaOperations(page);
            }
        )
    );
    const late = later.getByRole('region', { name: 'Guest reservation', exact: true });
    await late.getByRole('button', { name: 'Join waitlist' }).click();
    await expect(late).toContainText('You are on the waitlist.');
    const earlierPanel = earlier.getByRole('region', { name: 'Scheduled sessions', exact: true });
    await earlierPanel.getByRole('button', { name: new RegExp(title) }).click();
    const early = earlierPanel.getByRole('article', { name: 'Session details' });
    await expect(early).toContainText('You are on the waitlist.');
    const deputyPanel = deputy.getByRole('region', { name: 'Scheduled sessions', exact: true });
    await expect(late.getByRole('button', { name: 'Confirm standby' })).toBeEnabled({ timeout: 120_000 });
    await late.getByRole('button', { name: 'Confirm standby' }).click();
    await expect(late).toContainText('You are on standby.');
    await early.getByRole('button', { name: 'Confirm standby' }).click();
    await expect(early).toContainText('You are on standby.');
    await expect(inB).toContainText('alice · Present');
    await deputyPanel.getByRole('button', { name: 'Enter lobby', exact: true }).click();
    await expect(deputy.getByText('Entered ' + room.groupId + '.', { exact: true })).toBeVisible({ timeout: 30_000 });
    await deputyPanel.getByRole('button', { name: new RegExp(title) }).click();

    await guestSeat(heldSeats[0]!, 'withdraw');
    await expect(early.getByRole('button', { name: 'Accept seat', exact: true })).toBeEnabled();
    await expect(late.getByRole('button', { name: 'Accept seat', exact: true })).toHaveCount(0);
    await later.goto('about:blank');
    await guestSeat(heldSeats[1]!, 'withdraw');
    await later.goto(second.origin + invitation);
    await openArenaOperations(later);
    await expect(late.getByRole('button', { name: 'Accept seat', exact: true })).toBeEnabled();
    await early.getByRole('button', { name: 'Accept seat', exact: true }).click();
    await expect(early).toContainText('Your standby seat is held for entry until');
    await expect(inB).toContainText('alice · Present');

    const hostAttendance = host.getByRole('region', { name: 'Live attendance', exact: true });
    const deputyAttendance = deputy.getByRole('region', { name: 'Live attendance', exact: true });
    const count = (attendance: typeof hostAttendance, term: string) =>
        attendance.locator('dt').filter({ hasText: term }).locator('+ dd');
    await expect(count(hostAttendance, 'Awaiting entry')).toHaveText('1');
    await expect(count(hostAttendance, 'Outstanding offers')).toHaveText('1');
    const totals = await hostAttendance.locator('dd').allTextContents();
    const expiry = await hostAttendance.locator('time').getAttribute('datetime');
    assert.ok(expiry);
    await expect(deputyAttendance).toHaveCount(0);
    await host.getByLabel('Present participant ID').fill(bob.clientId);
    await host.getByRole('button', { name: 'Offer hosting for this date' }).click();
    const [handover] = await Promise.all([
        deputy.waitForResponse((response) =>
            response.request().method() === 'POST' &&
            new URL(response.url()).pathname.startsWith(seriesPath + '/requests/') &&
            response.request().postDataJSON()?.action === 'accept-host'
        ),
        deputy.getByRole('button', { name: 'Accept hosting for this date' }).click()
    ]);
    expect(handover.ok()).toBe(true);
    const [currentHost, formerHost] = await Promise.all([
        requestJson(second.api, sessionPath, { session: bob, method: 'GET' }),
        requestJson(first.api, sessionPath, { session: owner, method: 'GET' })
    ]);
    expect(currentHost.attendance).toMatchObject({ awaitingEntry: 1, offered: 1 });
    expect(formerHost.attendance).toBeUndefined();
    await expect(deputyAttendance.locator('dd')).toHaveText(totals, { timeout: 20_000 });
    await expect(deputyAttendance.locator('time')).toHaveAttribute('datetime', expiry);
    await expect(hostAttendance).toHaveCount(0);
    await early.getByRole('button', { name: 'Enter lobby', exact: true }).click();
    const destination = earlier.getByRole('region', { name: 'Members of ' + room.groupId, exact: true });
    await expect(destination).toContainText('alice · Present', { timeout: 30_000 });
    await expect(count(deputyAttendance, 'Awaiting entry')).toHaveText('0');
    await expect(count(deputyAttendance, 'Checked in')).toHaveText(String(Number(totals[0]) + 1));
    await assertIdleViewReads(deputy, 'sessions');
    await expect(count(deputyAttendance, 'Outstanding offers')).toHaveText('0', { timeout: 90_000 });
    await expect(deputyAttendance.locator('time')).toHaveCount(0);
}
