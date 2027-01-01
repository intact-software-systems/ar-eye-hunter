import * as Playwright from '@playwright/test';
import {
    expect,
    type Browser,
    type Page
} from '@playwright/test';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

import { createWorldOfParts } from '../../../packages/tests/fjordfall/multiplayer/shared-room/large-world.ts';
import { slowServerMessages } from '../slow-server-messages.ts';
import { withholdDirectMessages } from '../withhold-direct-messages.ts';
import { loseGraphicsContext } from './rendering-checks.ts';
import {
    leave,
    share,
    startPlayer,
    together
} from './room-session.ts';
import { button, place, placementPrecision, worldFile } from './studio-controls.ts';

// Two simultaneous WebGL games can stall one another for seconds on the same software renderer.
const test = Playwright.test.extend<{ peer: Browser; }>({
    peer: async ({ playwright, launchOptions }, use) => {
        const browser = await playwright.chromium.launch(launchOptions);
        try {
            await use(browser);
        }
        finally {
            await browser.close();
        }
    }
});

async function exported(page: Page) {
    const { world } = await worldFile(page);
    await page.keyboard.press('Escape');
    return world;
}

async function chooseTrout(page: Page) {
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
}

async function drawDot(page: Page, offset: number) {
    const canvas = page.getByLabel('Drawing canvas');
    const bounds = (await canvas.boundingBox())!;
    await canvas.click({ position: { x: bounds.width / 2 + offset, y: bounds.height / 2 - 100 } });
}

/** Nothing reaches the page, from the server or straight from another browser. */
async function simulateOutage(visitor: Page) {
    let disconnected = false;
    const direct = await withholdDirectMessages(visitor);
    await visitor.routeWebSocket(/\/api\/ws\//, (socket) => {
        const server = socket.connectToServer();
        server.onMessage((message) => {
            if (!disconnected) {
                socket.send(message);
            }
        });
    });
    return async (value: boolean) => {
        disconnected = value;
        await direct.setWithheld(value);
    };
}

/** Lets a server fall behind: its answers reach the page only once it has caught up. */
async function slowServer(page: Page) {
    let behind = false;
    const held: (() => void)[] = [];
    await page.routeWebSocket(/\/api\/ws\//, (socket) => {
        socket.connectToServer().onMessage((message) => {
            const answer = () => socket.send(message);
            if (behind) {
                held.push(answer);
            }
            else {
                answer();
            }
        });
    });
    return {
        fallBehind() {
            behind = true;
        },
        catchUp() {
            behind = false;
            held.splice(0).forEach((answer) => answer());
        }
    };
}

/** Closes the page's server socket, as a server that restarts does, and lets the page open the next one. */
async function followServerSocket(page: Page) {
    let current: Playwright.WebSocketRoute | undefined;
    await page.routeWebSocket(/\/api\/ws\//, (socket) => {
        socket.connectToServer();
        current = socket;
    });
    return () => current!.close({ code: 1012 });
}

/** A device that slept: its clock is ahead of the page's measured server time, so the platform ends the connection (D1199). */
async function sleepDevice(page: Page) {
    const returned = page.waitForEvent('websocket', (socket) => new URL(socket.url()).pathname.startsWith('/api/ws/'));
    await page.evaluate(() => {
        const now = Date.now.bind(Date);
        Date.now = () => now() + 3000;
    });
    await returned;
}

test('default invitation shares placed creations but keeps the drawing canvas private', async ({ page, browser, baseURL }) => {
    const host = await startPlayer(page);
    const guest = await startPlayer(await browser.newPage({ baseURL }));
    await chooseTrout(page);
    await place(page);
    await page.getByRole('banner').getByRole('button', { name: 'Draw', exact: true }).click();
    await drawDot(page, 0);
    await expect(button(page, 'Saved')).toBeVisible();
    const original = await exported(page);
    expect(original.sketch.grid.some(Boolean)).toBe(true);
    expect(original.objects).toHaveLength(1);
    await together(guest, await share(host, 'Default'));
    await expect(button(guest.page, 'Guest · 1')).toBeVisible();
    const shared = await exported(guest.page);
    expect(shared.objects).toEqual(original.objects);
    expect(shared.sketch.grid.some(Boolean)).toBe(false);
    await leave(guest.page);
    await leave(page);
    expect(await exported(page)).toEqual(original);
});

test('independent edits converge, stay in one room and survive rejoining without replacing solo worlds', async ({ page, browser, baseURL }) => {
    const host = await startPlayer(page);
    const visitor = await browser.newPage({ baseURL });
    const dropMessages = await simulateOutage(visitor);
    const guest = await startPlayer(visitor);
    const other = await startPlayer(await browser.newPage({ baseURL }));
    await drawDot(page, 0);
    await chooseTrout(guest.page);
    await expect(button(page, 'Saved')).toBeVisible();
    await expect(button(guest.page, 'Saved')).toBeVisible();
    const original = await exported(page);
    const privateWorld = await exported(guest.page);
    const code = await share(host);
    expect(await share(other)).not.toBe(code);
    await together(guest, code);
    await expect(button(guest.page, 'Guest · 1')).toBeVisible();
    await button(guest.page, 'More tools').click();
    await expect(button(guest.page, 'Clear')).toBeVisible();
    await Promise.all([drawDot(page, -80), drawDot(guest.page, 80)]);
    await expect(button(page, 'Host · 3')).toBeVisible();
    await expect(button(guest.page, 'Guest · 3')).toBeVisible();
    const merged = await exported(page);
    expect(merged.sketch.grid.filter(Boolean)).toHaveLength(3);
    expect((await exported(guest.page)).sketch).toEqual(merged.sketch);
    await expect(button(other.page, 'Host · 1')).toBeVisible();
    expect((await exported(other.page)).sketch.grid.some(Boolean)).toBe(false);
    await leave(other.page);
    await dropMessages(true);
    await expect(guest.page.getByRole('alert')).toContainText('Connection lost');
    await expect(visitor.getByRole('alert')).toContainText(/Worlds.*Save local copy.*Export.*rejoin/i);
    await drawDot(page, 150);
    await expect(button(page, 'Host · 4')).toBeVisible();
    await button(visitor, 'Worlds').press('Enter');
    await expect(visitor.getByRole('dialog')).toContainText(/accepted version 3/i);
    await expect(button(visitor, 'Save local copy')).toBeEnabled();
    await visitor.keyboard.press('Escape');
    await dropMessages(false);
    await leave(guest.page);
    expect(await exported(guest.page)).toEqual(privateWorld);
    await together(guest, code, { register: false });
    await expect(button(guest.page, 'Guest · 4')).toBeVisible();
    const recovered = await exported(guest.page);
    expect(recovered.sketch.grid.filter(Boolean)).toHaveLength(4);
    expect(recovered.sketch).toEqual((await exported(page)).sketch);
    await leave(page);
    await expect(guest.page.getByRole('alert')).toContainText('Connection lost');
    expect((await exported(guest.page)).sketch).toEqual(recovered.sketch);
    await leave(guest.page);
    await page.reload();
    await guest.page.reload();
    expect(await exported(page)).toEqual(original);
    expect(await exported(guest.page)).toEqual(privateWorld);
});

test('a short connection drop of the guest, then of the host, leaves both building in the same room', async ({ page, peer, baseURL }) => {
    const visitor = await peer.newPage({ baseURL });
    const drops = [await followServerSocket(visitor), await followServerSocket(page)];
    const host = await startPlayer(page);
    const guest = await startPlayer(visitor);
    await together(guest, await share(host));
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    let revision = 1;
    for (const [index, drop] of drops.entries()) {
        const player = index === 0 ? visitor : page;
        await drop();
        await expect(player.getByRole('alert')).toContainText('You are back in the room.');
        for (const [artist, offset] of [[page, -120], [visitor, 60]] as const) {
            await drawDot(artist, offset + index * 40);
            revision++;
            await expect(button(page, 'Host · ' + revision)).toBeVisible();
            await expect(button(visitor, 'Guest · ' + revision)).toBeVisible();
        }
    }
    expect((await exported(visitor)).sketch).toEqual((await exported(page)).sketch);
    await leave(visitor);
    await leave(page);
});

test('two players meet, draw, play and talk although everything from the server is late', async ({ page, peer, baseURL }) => {
    const visitor = await peer.newPage({ baseURL });
    for (const player of [page, visitor]) {
        await slowServerMessages(player, 2500);
    }
    const host = await startPlayer(page);
    const guest = await startPlayer(visitor);
    await together(guest, await share(host), { openedWithinMs: 30_000 });
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    await drawDot(visitor, 60);
    for (const [player, name] of [[page, 'Host · 2'], [visitor, 'Guest · 2']] as const) {
        await expect(button(player, name)).toBeVisible();
    }
    await button(page, 'Enter world').click();
    await expect(button(visitor, 'Leave room')).toBeVisible();
    await button(visitor, 'Quick messages').click();
    await button(visitor, 'Wave').click();
    for (const player of [page, visitor]) {
        await expect(player.getByRole('status', { name: 'Room message' })).toContainText('Wave');
    }
    await button(page, 'Edit world').click();
    await expect(button(visitor, 'Guest · 2')).toBeVisible();
    await leave(visitor);
    await leave(page);
});

test('a guest stays in the room, talks and plays although nothing arrives over the open direct links', async ({ page, peer, baseURL }) => {
    const visitor = await peer.newPage({ baseURL });
    const links = await Promise.all([page, visitor].map(withholdDirectMessages));
    const host = await startPlayer(page);
    const guest = await startPlayer(visitor);
    await button(page, 'Help').click();
    await button(page, 'Start collaboration').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await together(guest, await share(host, 'Play together'));
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    await Promise.all(links.map((link) => link.setWithheld(true)));
    // A guest that hears nothing of its host for six seconds is told that the connection is lost.
    const connectionLost = visitor.getByRole('alert').filter({ hasText: 'Connection lost' });
    await expect(connectionLost.waitFor({ timeout: 9000 })).rejects.toThrow('Timeout');
    await button(visitor, 'Quick messages').click();
    await button(visitor, 'Wave').click();
    for (const player of [page, visitor]) {
        await expect(player.getByRole('status', { name: 'Room message' })).toContainText('Wave', { timeout: 3000 });
    }
    await button(page, 'Enter world').click();
    await expect(visitor.getByText(/Built 0 \/ 2/)).toBeVisible();
    await expect(visitor.getByText('Waiting for host').waitFor({ timeout: 5000 })).rejects.toThrow('Timeout');
    // The host sees the guest walk to the first place to build on.
    await visitor.keyboard.down('w');
    await expect(page.getByText(/Built 1 \/ 2/)).toBeVisible({ timeout: 40_000 });
    await visitor.keyboard.up('w');
    await expect(connectionLost).toHaveCount(0);
    for (const link of links) {
        expect(await link.countLost()).toBeGreaterThan(0);
    }
    await button(page, 'Edit world').click();
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    await leave(visitor);
    await leave(page);
});

test('guest and host return to the same room after the platform ended their connection', async ({ page, peer, baseURL }) => {
    const visitor = await peer.newPage({ baseURL });
    const host = await startPlayer(page);
    const guest = await startPlayer(visitor);
    await together(guest, await share(host));
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    let revision = 1;
    for (const player of [visitor, page]) {
        await sleepDevice(player);
        await expect(player.getByRole('alert')).toContainText('You are back in the room.');
        for (const [artist, offset] of [[page, -120], [visitor, 60]] as const) {
            await drawDot(artist, offset + revision * 20);
            revision++;
            await expect(button(page, 'Host · ' + revision)).toBeVisible();
            await expect(button(visitor, 'Guest · ' + revision)).toBeVisible();
        }
    }
    expect((await exported(visitor)).sketch).toEqual((await exported(page)).sketch);
    await leave(visitor);
    await leave(page);
});

test('simultaneous seat claims produce one driver and ending play restores the authored creation', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const guest = await startPlayer(await peer.newPage({ baseURL }));
    await chooseTrout(page);
    await place(page);
    await button(page, 'Drive').click();
    await button(page, 'Keep ability').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const original = await exported(page);
    await together(guest, await share(host));
    await expect(button(guest.page, 'Guest · 1')).toBeVisible();
    await button(page, 'Enter world').click();
    const players = [page, guest.page];
    for (const player of players) {
        await expect(button(player, 'Drive Creation 1')).toBeVisible();
        await expect(button(player, 'Free flight')).toHaveCount(0);
        await expect(player.getByRole('combobox', { name: 'Play speed' })).toHaveCount(0);
    }
    await button(page, 'Pause').click();
    await page.getByText(/Host controls/).click();
    await page.getByLabel('Allow late joins').uncheck();
    await button(page, 'Resume').click();
    await Promise.all(players.map((player) => player.keyboard.press('e')));
    for (const player of players) {
        await expect(button(player, 'Drive Creation 1')).toBeHidden();
    }
    const drivers = await Promise.all(players.map((player) => button(player, 'Exit Creation 1').isVisible()));
    expect(drivers.filter(Boolean)).toHaveLength(1);
    await drive(players[drivers.indexOf(true)]);
    await button(page, 'Reset').click();
    await expect(button(guest.page, 'Drive Creation 1')).toBeVisible();
    await guest.page.keyboard.press('e');
    await expect(button(guest.page, 'Exit Creation 1')).toBeVisible();
    await expect(button(page, 'Drive Creation 1')).toBeHidden();
    await drive(guest.page);
    await button(page, 'Edit world').click();
    await expect(button(guest.page, 'Guest · 1')).toBeVisible();
    expect((await exported(guest.page)).objects).toEqual(original.objects);
    await leave(guest.page);
    await leave(page);
});

async function drive(driver: Page) {
    await driver.keyboard.down('w');
    await expect(driver.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await driver.keyboard.up('w');
}

test('four players including phone and tablet share one canvas and a fifth cannot join', async ({ page, browser, baseURL }) => {
    const host = await startPlayer(page);
    const code = await share(host);
    const guests: Page[] = [];
    for (const width of [390, 820, 1280]) {
        const guest = await browser.newPage({ baseURL, viewport: { width, height: 844 }, hasTouch: true });
        guests.push(guest);
        await together(await startPlayer(guest), code);
        await expect(button(guest, 'Guest · 1')).toBeVisible();
    }
    const extra = await browser.newPage({ baseURL });
    await together(await startPlayer(extra), code);
    await expect(extra.getByRole('alert')).toContainText('Cannot open room');
    const phone = guests[0];
    await button(phone, 'Draw mine').tap();
    await phone.getByLabel('Drawing canvas').tap();
    await expect(button(page, 'Host · 2')).toBeVisible();
    for (const guest of guests) {
        await expect(button(guest, 'Guest · 2')).toBeVisible();
    }
    await Promise.all(guests.map(leave));
    await leave(page);
});

test('a guest can leave during graphics loss without ending play for the host', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const guest = await startPlayer(await peer.newPage({ baseURL }));
    await chooseTrout(guest.page);
    await expect(button(guest.page, 'Saved')).toBeVisible();
    const original = await exported(guest.page);
    const shared = await exported(page);
    await together(guest, await share(host));
    await expect(button(guest.page, 'Guest · 1')).toBeVisible();
    await button(page, 'Enter world').click();
    await expect(button(guest.page, 'Leave room')).toBeVisible();
    const visitor = guest.page;
    await visitor.setViewportSize({ width: 390, height: 844 });
    const leavePlay = button(visitor, 'Leave room');
    const dialog = visitor.getByRole('dialog', { name: /leave room/i });
    await leavePlay.press('Enter');
    await expect(dialog).toBeVisible({ timeout: 2500 });
    await expect(dialog).toContainText(/solo world/i);
    await expect(dialog).toContainText(/accepted version 1/i);
    await expect(button(visitor, 'Cancel')).toBeFocused();
    await visitor.keyboard.press('Tab');
    await expect(button(visitor, 'Save local copy')).toBeFocused();
    await visitor.keyboard.press('Escape');
    await expect(leavePlay).toBeFocused();
    await visitor.keyboard.press('Enter');
    await button(visitor, 'Cancel').click();
    await expect(leavePlay).toBeFocused();
    await visitor.setViewportSize({ width: 568, height: 320 });
    await visitor.getByLabel('Fjordfall landscape').evaluate(loseGraphicsContext);
    await expect(button(guest.page, 'Retry graphics')).toBeVisible();
    await leavePlay.click();
    await expect(dialog).toBeVisible();
    const download = visitor.waitForEvent('download');
    await button(visitor, 'Export').click();
    const file = await (await download).path();
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(shared);
    await button(visitor, 'Save local copy').click();
    await expect(dialog).toContainText('Version 1 saved locally.');
    await dialog.getByRole('button', { name: 'Leave room' }).click();
    await expect(button(visitor, 'Saved')).toBeVisible();
    expect(await exported(guest.page)).toEqual(original);
    await button(page, 'Edit world').click();
    await leave(page);
});

test('view only invitation refuses edits until the owner grants builder access', async ({ page, browser, baseURL }) => {
    const host = await startPlayer(page);
    const guest = await startPlayer(await browser.newPage({ baseURL }));
    await drawDot(page, 0);
    await expect(button(page, 'Saved')).toBeVisible();
    const original = await exported(page);
    await together(guest, await share(host, 'View only'), { previewHost: true });
    await button(guest.page, 'More tools').press('Enter');
    await button(guest.page, 'Clear').press('Enter');
    await expect(guest.page.getByRole('alert')).toContainText('Spectator access');
    await drawDot(guest.page, 70);
    await expect(guest.page.getByRole('alert')).toContainText('Spectator access');
    await expect(button(page, 'Host · 1')).toBeVisible();
    expect(await exported(page)).toEqual(original);
    await button(page, 'Worlds').click();
    await page.getByText(/Host controls/).click();
    const role = page.getByRole('combobox', { name: 'Role', exact: true });
    await expect(role).toHaveValue('Spectator');
    await expect(role.getByRole('option', { name: /Builder.*drive.*carry/i })).toHaveCount(1, { timeout: 1500 });
    await role.selectOption('Builder');
    await page.keyboard.press('Escape');
    await drawDot(guest.page, -80);
    await expect(button(page, 'Host · 2')).toBeVisible();
    expect((await exported(page)).sketch.grid.filter(Boolean)).toHaveLength(2);
    await leave(guest.page);
    await leave(page);
});

test('a returning account keeps the role and team assigned by the host', async ({ page, browser, baseURL }) => {
    const host = await startPlayer(page);
    const guest = await startPlayer(await browser.newPage({ baseURL }));
    const code = await share(host);
    await together(guest, code);
    await button(page, 'Worlds').click();
    await page.getByText(/Host controls/).click();
    const role = page.getByRole('combobox', { name: 'Role', exact: true });
    const area = page.getByLabel('Build area');
    await expect(area).toHaveValue('Anywhere', { timeout: 2000 });
    await area.selectOption('West half');
    await role.selectOption('Spectator');
    await page.getByLabel('Team', { exact: true }).fill('Blue');
    await leave(guest.page);
    await expect(role).toHaveCount(0);
    await together(guest, code, { register: false });
    await expect(role).toHaveValue('Spectator');
    await expect(area).toHaveValue('West half');
    await expect(page.getByLabel('Team', { exact: true })).toHaveValue('Blue');
    await leave(guest.page);
    await button(page, 'Leave room').click();
});

test('exclusive workshop edits show previews without changing exports until apply', async ({ page, browser, baseURL }) => {
    const host = await startPlayer(page);
    const visitor = await browser.newPage({ baseURL });
    const guest = await startPlayer(visitor);
    await chooseTrout(page);
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    const code = await share(host);
    await together(guest, code);
    for (const profile of [page, visitor]) {
        await button(profile, 'Build').click();
        await button(profile, 'Creation 1').click();
    }
    await button(visitor, 'Edit creation').click();
    await expect(button(visitor, 'Apply changes')).toBeVisible();
    await expect(button(page, 'Edit creation')).toBeDisabled();
    await button(visitor, 'Shape').click();
    await visitor.getByRole('slider', { name: 'Thickness', exact: true }).press('End');
    await expect(page.getByText(/Live preview/)).toBeVisible();
    expect((await exported(page)).objects[0].sketch.depth).toBe(6);
    await button(visitor, 'Cancel').click();
    await expect(button(page, 'Edit creation')).toBeEnabled();
    await button(page, 'Edit creation').click();
    await expect(button(page, 'Apply changes')).toBeVisible();
    await expect(button(visitor, 'Edit creation')).toBeDisabled();
    await button(page, 'Shape').click();
    await page.getByRole('slider', { name: 'Thickness', exact: true }).press('Home');
    await button(page, 'Apply changes').click();
    await expect(button(visitor, 'Guest · 2')).toBeVisible();
    await expect(button(visitor, 'Edit creation')).toBeEnabled();
    expect((await exported(visitor)).objects[0].sketch.depth).toBe(1);
    await button(visitor, 'Edit creation').click();
    await expect(button(visitor, 'Apply changes')).toBeVisible();
    await button(visitor, 'Shape').click();
    await visitor.getByRole('slider', { name: 'Thickness', exact: true }).press('End');
    await button(visitor, 'Apply changes').click();
    await expect(button(page, 'Host · 3')).toBeVisible();
    expect((await exported(page)).objects[0].sketch.depth).toBe(16);
    await expect(button(page, 'Edit creation')).toBeEnabled();
    await visitor.close();
});

test('play together allows a designer promotion without giving placement authority', async ({ page, browser, baseURL }) => {
    const host = await startPlayer(page);
    const guest = await startPlayer(await browser.newPage({ baseURL }));
    await chooseTrout(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await placementPrecision(page);
    await page.getByRole('spinbutton', { name: 'Z', exact: true }).fill('4');
    await button(page, 'Place').click();
    await button(page, 'Build tools').click();
    await expect(button(page, 'Drive')).toBeAttached();
    await expect(button(page, 'Saved')).toBeVisible();
    await together(guest, await share(host, 'Play together'));
    await button(page, 'Worlds').click();
    await page.getByText(/Host controls/).click();
    const role = page.getByRole('combobox', { name: 'Role', exact: true });
    await expect(role).toHaveValue('Player');
    await expect(role.getByRole('option', { name: 'Designer' })).toHaveCount(1, { timeout: 2000 });
    await role.selectOption('Designer');
    await page.keyboard.press('Escape');
    await button(guest.page, 'Build').click();
    await button(guest.page, 'Creation 1').click();
    await button(guest.page, 'Edit creation').click();
    await expect(button(guest.page, 'Apply changes')).toBeVisible();
    await button(guest.page, 'Shape').click();
    await guest.page.getByRole('slider', { name: 'Thickness', exact: true }).press('Home');
    await button(guest.page, 'Apply changes').click();
    await expect(button(page, 'Host · 2')).toBeVisible();
    await expect(button(guest.page, 'Guest · 2')).toBeVisible();
    await button(guest.page, 'Shape').click();
    await button(guest.page, 'Rotate').click();
    await expect(guest.page.getByRole('alert')).toContainText('Designer access');
    const result = await exported(page);
    expect(result.objects[0].sketch.depth).toBe(1);
    expect(result.objects[0].turns).toBe(0);
    await leave(guest.page);
    await leave(page);
});

test('an owner can revoke carrying during play and grant it again', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const guest = await startPlayer(await peer.newPage({ baseURL }));
    await chooseTrout(page);
    await place(page);
    await button(page, 'Pick up').click();
    await button(page, 'Keep ability').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await together(guest, await share(host, 'Play together'));
    await expect(button(guest.page, 'Guest · 1')).toBeVisible();
    await button(page, 'Enter world').click();
    const carry = button(guest.page, 'Interact with Creation 1');
    const drop = button(guest.page, 'Drop Creation 1');
    const paused = guest.page.getByText('Paused by host');
    await expect(carry).toBeVisible();
    await guest.page.keyboard.press('e');
    await expect(drop).toBeVisible();
    await button(page, 'Pause').click();
    await expect(paused).toBeVisible({ timeout: 3000 });
    await page.getByText(/Host controls/).click();
    const possession = page.getByLabel('Can drive and carry');
    await expect(possession).toBeChecked({ timeout: 2000 });
    await possession.uncheck();
    await button(page, 'Resume').click();
    await expect(paused).toBeHidden();
    await expect(drop).toBeHidden();
    await expect(carry).toBeVisible();
    await button(page, 'Pause').click();
    await expect(paused).toBeVisible({ timeout: 3000 });
    await page.getByText(/Host controls/).click();
    await possession.check();
    const carrying = page.getByLabel('Allow carrying');
    await carrying.uncheck();
    await expect(page.getByLabel('Allow driving')).toBeChecked();
    await carrying.check();
    await button(page, 'Resume').click();
    await expect(paused).toBeHidden();
    await guest.page.keyboard.press('e');
    await expect(drop).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(button(guest.page, 'Guest · 1')).toBeVisible();
    await leave(guest.page);
    await leave(page);
});

test('personal undo and redo preserve another artist’s strokes across concurrent and later edits', async ({ page, browser, baseURL }) => {
    const host = await startPlayer(page);
    const guest = await startPlayer(await browser.newPage({ baseURL }));
    await drawDot(page, 0);
    await expect(button(page, 'Saved')).toBeVisible();
    const seed = await exported(page);
    await together(guest, await share(host));
    await expect(button(guest.page, 'Guest · 1')).toBeVisible();
    await Promise.all([drawDot(page, -80), drawDot(guest.page, 80)]);
    async function settled(revision: number) {
        await expect(button(page, 'Host · ' + revision)).toBeVisible();
        await expect(button(guest.page, 'Guest · ' + revision)).toBeVisible();
    }
    await settled(3);
    const togetherWorld = await exported(page);
    await expect(button(page, 'Undo')).toBeEnabled({ timeout: 2000 });
    await expect(button(guest.page, 'Undo')).toBeEnabled({ timeout: 2000 });
    await button(guest.page, 'Undo').click();
    await settled(4);
    const hostOnly = await exported(page);
    expect(hostOnly.sketch.grid.filter(Boolean)).toHaveLength(2);
    await button(page, 'Undo').click();
    await settled(5);
    expect((await exported(guest.page)).sketch).toEqual(seed.sketch);
    await button(guest.page, 'Redo').click();
    await settled(6);
    expect((await exported(page)).sketch).not.toEqual(hostOnly.sketch);
    await button(page, 'Redo').click();
    await settled(7);
    expect((await exported(guest.page)).sketch).toEqual(togetherWorld.sketch);
    await leave(guest.page);
    await leave(page);
});

test('only the owner restores a reviewed room version and both artists see the new revision', async ({ page, browser, baseURL }) => {
    const host = await startPlayer(page);
    const guest = await startPlayer(await browser.newPage({ baseURL }));
    await drawDot(page, 0);
    await expect(button(page, 'Saved')).toBeVisible();
    const seed = await exported(page);
    await together(guest, await share(host));
    await expect(button(guest.page, 'Guest · 1')).toBeVisible();
    await drawDot(guest.page, 80);
    await expect(button(page, 'Host · 2')).toBeVisible();
    await expect(button(guest.page, 'Guest · 2')).toBeVisible();
    await button(guest.page, 'Worlds').click();
    await expect(guest.page.getByText('Room versions')).toHaveCount(0);
    await guest.page.keyboard.press('Escape');
    await button(page, 'Worlds').click();
    const versions = page.getByText('Room versions');
    await expect(versions).toBeVisible({ timeout: 2000 });
    await versions.click();
    await button(page, 'Preview version 1').click();
    await expect(page.getByText(/1 painted cell/)).toBeVisible();
    await button(page, 'Cancel restore').click();
    await expect(button(page, 'Host · 2')).toBeAttached();
    await button(page, 'Preview version 1').click();
    await button(page, 'Restore version 1').click();
    await expect(page.getByText(/Restored as version 3/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(button(guest.page, 'Guest · 3')).toBeVisible();
    await expect(button(guest.page, 'Undo')).toBeDisabled();
    expect((await exported(guest.page)).sketch).toEqual(seed.sketch);
    await button(guest.page, 'Make 3D').click();
    await expect(guest.page.getByText(/private 3D draft/i)).toBeVisible({ timeout: 2000 });
    await leave(guest.page);
    await leave(page);
});

test('workshop approval keeps the submitted shape out of the shared export until approved', async ({ page, browser, baseURL }) => {
    const host = await startPlayer(page);
    const guest = await startPlayer(await browser.newPage({ baseURL }));
    await chooseTrout(page);
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    await together(guest, await share(host));
    await expect(button(guest.page, 'Guest · 1')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await button(page, 'Worlds').click();
    await page.getByText(/Host controls/).click();
    const review = page.getByLabel('Review workshop changes');
    await expect(review).toBeVisible({ timeout: 2000 });
    await review.check();
    await page.keyboard.press('Escape');
    await button(guest.page, 'Build').click();
    await button(guest.page, 'Creation 1').click();
    await button(guest.page, 'Edit creation').click();
    await expect(button(guest.page, 'Apply changes')).toBeVisible();
    await expect(guest.page.getByText(/room sees a live preview/i)).toBeVisible({ timeout: 1500 });
    await button(guest.page, 'Shape').click();
    await guest.page.setViewportSize({ width: 568, height: 320 });
    const depth = guest.page.getByRole('slider', { name: 'Thickness', exact: true });
    await depth.press('Home');
    const slider = await depth.boundingBox();
    const audience = await guest.page.getByText(/room sees a live preview/i).boundingBox();
    expect(audience!.y).toBeGreaterThanOrEqual(slider!.y + slider!.height);
    await guest.page.setViewportSize({ width: 390, height: 844 });
    await button(guest.page, 'Apply changes').click();
    await expect(button(guest.page, 'In review')).toBeVisible();
    await button(guest.page, 'Create').click();
    await expect(guest.page.getByRole('status').filter({ hasText: 'waiting for owner review' })).toBeVisible();
    await expect(guest.page.getByText(/Submitted.*owner review/i)).toBeVisible({ timeout: 1500 });
    await expect(button(page, 'Review 1')).toBeVisible();
    expect((await exported(page)).objects[0].sketch.depth).toBe(6);
    await button(page, 'Review 1').click();
    const comparison = page.getByText(/Depth 6 → 1/);
    await expect(comparison).toBeVisible();
    await expect(page.getByRole('group', { name: /Guest .*Creation 1/ })).toBeFocused({ timeout: 1500 });
    const heading = await page.getByRole('heading', { name: 'Shared world' }).boundingBox();
    expect((await comparison.boundingBox())!.y).toBeGreaterThan(heading!.y + heading!.height);
    await page.keyboard.press('Tab');
    await expect(button(page, 'Approve changes')).toBeFocused({ timeout: 1500 });
    await button(page, 'Return draft').click();
    await page.keyboard.press('Escape');
    await expect(guest.page.getByRole('alert').filter({ hasText: 'returned your draft' })).toBeVisible();
    await button(guest.page, 'Create').click();
    await button(guest.page, 'Shape').click();
    await expect(guest.page.getByRole('slider', { name: 'Thickness', exact: true })).toHaveValue('1');
    await button(guest.page, 'Apply changes').click();
    await button(page, 'Review 1').click();
    await button(page, 'Approve changes').click();
    await page.keyboard.press('Escape');
    await expect(button(page, 'Host · 2')).toBeVisible();
    await expect(button(guest.page, 'Guest · 2')).toBeVisible();
    await expect(guest.page.getByRole('status').filter({ hasText: /accepted in shared version 2/i })).toBeVisible({
        timeout: 2000
    });
    expect((await exported(page)).objects[0].sketch.depth).toBe(1);
    await leave(guest.page);
    await leave(page);
});

test('a phone artist can mark a cell or cancel without drawing, and receive a preset reply', async ({ page, browser, baseURL }) => {
    const host = await startPlayer(page);
    const phone = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
    const guest = await startPlayer(phone);
    await drawDot(page, 0);
    await expect(button(page, 'Saved')).toBeVisible();
    const seed = await exported(page);
    await together(guest, await share(host));
    await expect(button(phone, 'Guest · 1')).toBeVisible();
    await expect(button(phone, 'Quick messages')).toBeVisible({ timeout: 2000 });
    await button(phone, 'Quick messages').tap();
    await button(phone, 'Paint here').tap();
    await button(phone, 'Cancel marker').tap();
    await button(phone, 'Quick messages').tap();
    await button(phone, 'Paint here').tap();
    await phone.getByLabel('Drawing canvas').tap();
    await expect(page.getByRole('status', { name: 'Room message' })).toContainText('Paint here');
    await expect(page.getByRole('status', { name: 'Room message' })).toContainText('33, 33');
    await button(page, 'Quick messages').click();
    await button(page, 'Nice work').click();
    await expect(phone.getByRole('status', { name: 'Room message' })).toContainText('Nice work');
    await expect(button(page, 'Host · 1')).toBeVisible();
    expect((await exported(page)).sketch).toEqual(seed.sketch);
    await leave(phone);
    await leave(page);
});

test('drawing markers support keyboard placement and end on escape or changing workspaces', async ({ page }) => {
    const host = await startPlayer(page);
    await chooseTrout(page);
    await expect(button(page, 'Saved')).toBeVisible();
    await share(host);
    const mark = async () => {
        await button(page, 'Quick messages').click();
        await button(page, 'Check this').click();
    };
    await mark();
    await page.keyboard.press('Escape');
    await expect(button(page, 'Cancel marker')).toHaveCount(0, { timeout: 1500 });
    await mark();
    await button(page, 'Build').click();
    await page.locator('header').getByRole('button', { name: 'Draw', exact: true }).click();
    await expect(button(page, 'Cancel marker')).toHaveCount(0);
    await mark();
    const canvas = page.getByLabel('Drawing canvas');
    await canvas.hover();
    await page.mouse.down();
    await expect(button(page, 'Cancel marker')).toBeVisible({ timeout: 1500 });
    await canvas.dispatchEvent('pointercancel', { pointerId: 1 });
    await page.mouse.up();
    await expect(button(page, 'Cancel marker')).toBeVisible({ timeout: 1500 });
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status', { name: 'Room message' })).toContainText('32, 33');
    await expect(button(page, 'Host · 1')).toBeVisible();
    await leave(page);
});

test('a shared meeting point offers optional directions and clears on a new round', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const guest = await startPlayer(
        await peer.newPage({ baseURL, viewport: { width: 820, height: 1024 }, hasTouch: true })
    );
    await together(guest, await share(host, 'View only'));
    await expect(button(guest.page, 'Guest · 1')).toBeVisible();
    await button(page, 'Enter world').click();
    await expect(button(guest.page, 'Leave room')).toBeVisible();
    await button(page, 'Quick messages').click();
    await expect(button(page, 'Meet here')).toBeVisible({ timeout: 2000 });
    await button(page, 'Meet here').click();
    await expect(button(page, 'Show directions')).toBeVisible({ timeout: 2500 });
    const guide = guest.page.getByLabel('Waypoint directions');
    await expect(button(guest.page, 'Show directions')).toBeVisible();
    await expect(guide).toHaveCount(0);
    await button(guest.page, 'Show directions').tap();
    await expect(guide).toContainText('Meeting point');
    await button(guest.page, 'Quick messages').tap();
    await button(guest.page, 'Meet here').tap();
    await expect(page.getByLabel('Room message')).toContainText('Guest', { timeout: 5000 });
    await expect(guest.page.getByLabel('Room message')).toContainText('Guest');
    const note = await guest.page.getByLabel('Room message').boundingBox();
    const route = await button(guest.page, 'Clear waypoint').boundingBox();
    expect(note!.y).toBeGreaterThanOrEqual(route!.y + route!.height);
    await button(page, 'Reset').click();
    await expect(guide).toHaveCount(0);
    await button(page, 'Edit world').click();
    await expect(button(guest.page, 'Guest · 1')).toBeVisible();
    await leave(guest.page);
    await leave(page);
});

test('keep a shared project locally and reopen it after leaving and reloading', async ({ page, browser, baseURL }) => {
    const host = await startPlayer(page);
    const visitor = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
    const guest = await startPlayer(visitor);
    await drawDot(visitor, 0);
    await expect(button(visitor, 'Saved')).toBeVisible();
    const original = await exported(visitor);
    await chooseTrout(page);
    await expect(button(page, 'Saved')).toBeVisible();
    const source = await exported(page);
    await together(guest, await share(host));
    await button(visitor, 'Worlds').tap();
    await expect(button(visitor, 'Save local copy')).toBeVisible({ timeout: 2500 });
    const menu = visitor.getByRole('dialog', { name: 'Shared world' });
    await expect(menu).toContainText(/accepted version 1/i);
    await expect(menu).toContainText(/pending drafts/i);
    await expect(menu).toContainText(/anyone.*browser profile/i);
    await expect(menu).toContainText(/Export.*backup/i);
    // The world list, including Settings, mounts on the dialog's toggle event.
    await expect(button(visitor, 'Settings')).toBeVisible();
    await expect(button(visitor, 'Close')).toBeFocused();
    await visitor.keyboard.press('Tab');
    await expect(button(visitor, 'Settings')).toBeFocused();
    await button(visitor, 'Save local copy').tap();
    await expect(button(visitor, 'Saved locally')).toBeDisabled();
    await drawDot(page, -80);
    await expect(button(page, 'Host · 2')).toBeVisible();
    await expect(button(visitor, 'Save local copy')).toBeEnabled();
    await expect(visitor.getByText('Version 1 saved locally.')).toBeVisible({ timeout: 2000 });
    await button(visitor, 'Leave room').tap();
    await expect(button(visitor, 'Saved')).toBeVisible();
    expect(await exported(visitor)).toEqual(original);
    await visitor.reload();
    await expect(button(visitor, 'Saved')).toBeVisible();
    await button(visitor, 'Worlds').tap();
    await expect(visitor.getByRole('button', { name: /^Current world · Room copy 1 · / })).toBeDisabled();
    const copyName = 'Room copy 1 · ' + source.name;
    await expect(visitor.getByLabel('Name', { exact: true })).toHaveValue(copyName);
    await visitor.keyboard.press('Escape');
    const copy = await exported(visitor);
    expect(copy.name).toBe(copyName);
    expect(copy.sketch).toEqual(source.sketch);
    expect(copy.id).not.toBe(source.id);
    expect(copy.id).not.toBe(original.id);
    await leave(page);
});

test('a phone diver can read the depth, route and score together in a shared reef', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const phone = await peer.newPage({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
    const guest = await startPlayer(phone);
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Underwater adventure').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await together(guest, await share(host, 'Play together'));
    await button(page, 'Enter world').click();
    const depth = phone.getByText(/Underwater · 2.4 m deep/);
    await expect(depth).toBeVisible();
    await button(page, 'Quick messages').click();
    await button(page, 'Meet here').click();
    await button(phone, 'Show directions').tap();
    const route = phone.getByLabel('Waypoint directions');
    await expect(route).toContainText('Meeting point');
    const clear = button(phone, 'Clear waypoint');
    const box = (await clear.boundingBox())!;
    expect((await depth.boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height);
    await clear.tap();
    await expect(route).toHaveCount(0);
    await button(page, 'Edit world').click();
    await expect(button(phone, 'Guest · 1')).toBeVisible();
    await leave(phone);
    await leave(page);
});

test('builders see one gate as a guest builds first and the host finishes', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const visitor = await peer.newPage({ baseURL });
    const guest = await startPlayer(visitor);
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Cooperative building').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await together(guest, await share(host, 'Play together'));
    await button(page, 'Enter world').click();
    await expect(visitor.getByText(/Built 0 \/ 2/)).toBeVisible();
    await visitor.keyboard.down('w');
    await expect(page.getByText(/Built 1 \/ 2/)).toBeVisible({ timeout: 18000 });
    await expect(visitor.getByText(/Built 1 \/ 2/)).toBeVisible();
    await page.keyboard.down('w');
    for (const player of [page, visitor]) {
        await expect(player.getByText(/Together won/)).toBeVisible({ timeout: 18000 });
        await player.keyboard.up('w');
    }
    await button(page, 'Edit world').click();
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    await leave(visitor);
    await leave(page);
});

for (const timing of ['holding W before opening', 'holding W after saving a copy']) {
    test(
        'a guest can leave the dialog open and stay still while the host crafts with a separate inventory, ' + timing,
        async ({ page, peer, baseURL }) => {
            const host = await startPlayer(page);
            const visitor = await peer.newPage({ baseURL });
            const guest = await startPlayer(visitor);
            await button(page, 'Build').click();
            await button(page, 'Games').click();
            await button(page, 'Treasure').click();
            await page.getByLabel('Sunstone objective').selectOption('Craft');
            await page.getByLabel('Crafted item').fill('Sun charm');
            await expect(button(page, 'Saved')).toBeVisible();
            await together(guest, await share(host, 'Play together'));
            await button(page, 'Enter world').click();
            await expect(visitor.getByText(/Collect the three/)).toBeVisible();
            const departure = button(visitor, 'Leave room');
            await departure.focus();
            if (timing === 'holding W before opening') {
                await visitor.keyboard.down('w');
            }
            await visitor.keyboard.press('Enter');
            await expect(button(visitor, 'Cancel')).toBeFocused();
            if (timing === 'holding W after saving a copy') {
                await button(visitor, 'Save local copy').click();
                await expect(button(visitor, 'Saved locally')).toBeDisabled();
                await visitor.keyboard.down('w');
            }
            await page.keyboard.down('w');
            await expect(visitor.getByText(/won$/)).toBeVisible({ timeout: 20000 });
            await page.keyboard.up('w');
            await visitor.keyboard.up('w');
            await visitor.keyboard.press('Escape');
            await expect(departure).toBeFocused();
            await expect(page.getByText(/Sun charm/).first()).toBeVisible();
            await expect(visitor.getByText(/Sun charm/)).toHaveCount(0);
            await expect(visitor.getByText(/0 \/ 3/)).toBeVisible();
            await button(page, 'Edit world').click();
            await expect(button(visitor, 'Guest · 1')).toBeVisible();
            await leave(visitor);
            await leave(page);
        }
    );
}

test('quest dialogue stays personal as a host moves ahead of a phone guest', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const phone = await peer.newPage({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
    const guest = await startPlayer(phone);
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Rescue').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await together(guest, await share(host, 'Play together'));
    await button(page, 'Enter world').click();
    await expect(phone.getByText(/Stranded trout says/)).toBeVisible();
    await page.keyboard.down('w');
    await expect(page.getByText(/Bridge shelter says/)).toBeVisible({ timeout: 20000 });
    await page.keyboard.up('w');
    await expect(phone.getByText(/Quest 0 \/ 3/)).toBeVisible();
    await expect(phone.getByText(/Stranded trout says/)).toBeVisible();
    await expect(page.getByText(/Quest 2 \/ 3/)).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(button(phone, 'Guest · 1')).toBeVisible();
    await leave(phone);
    await leave(page);
});

test('a phone guest sees both rounds and the host total', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const phone = await peer.newPage({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
    const guest = await startPlayer(phone);
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Treasure').click();
    await page.getByLabel('Rounds').selectOption('2');
    await page.getByLabel('Winning score').fill('10');
    await expect(button(page, 'Saved')).toBeVisible();
    await together(guest, await share(host, 'Play together'));
    await button(page, 'Enter world').click();
    await expect(phone.getByText(/Round 1 of 2/)).toBeVisible();
    await page.keyboard.down('w');
    await expect(phone.getByText(/Next round in/)).toBeVisible({ timeout: 20000 });
    await expect(button(phone, 'Save as an app')).toBeHidden({ timeout: 800 });
    await page.keyboard.up('w');
    await expect(phone.getByText(/Round 2 of 2/)).toBeVisible({ timeout: 20000 });
    await phone.getByText('Leaderboard').click();
    await expect(phone.getByText(/ · 10$/)).toBeVisible();
    await page.keyboard.down('w');
    await expect(phone.getByText(/won the series/)).toBeVisible({ timeout: 20000 });
    await expect(button(phone, 'Save as an app')).toBeVisible();
    await page.keyboard.up('w');
    await expect(phone.getByText(/ · 20$/)).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(button(phone, 'Guest · 1')).toBeVisible();
    await leave(phone);
    await leave(page);
});

test('collaboration adventure needs a participating guest and keeps credit with the host', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const visitor = await peer.newPage({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
    const guest = await startPlayer(visitor);
    await button(page, 'Help').click();
    await expect(button(page, 'Start collaboration')).toBeVisible({ timeout: 2000 });
    await button(page, 'Start collaboration').click();
    const hint = page.getByTitle('Dismiss adventure');
    await expect(hint).toContainText('Together');
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Enter world').click();
    await expect(page.getByText(/Built 0 \/ 2/)).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(hint).not.toContainText('complete');
    await together(guest, await share(host, 'View only'));
    await expect(hint).toContainText('Player');
    await button(page, 'Enter world').click();
    await expect(button(visitor, 'Leave room')).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    await expect(hint).not.toContainText('complete');
    await button(page, 'Worlds').click();
    await page.getByText(/^Host controls/).click();
    await page.getByRole('combobox', { name: 'Role', exact: true }).selectOption('Player');
    await page.keyboard.press('Escape');
    await expect(hint).toContainText('Enter world');
    await button(page, 'Enter world').click();
    await expect(visitor.getByText(/Built 0 \/ 2/)).toBeVisible();
    await visitor.keyboard.down('w');
    await expect(page.getByText(/Built 1 \/ 2/)).toBeVisible({ timeout: 18000 });
    await visitor.keyboard.up('w');
    await page.keyboard.down('w');
    await expect(visitor.getByText(/Together won/)).toBeVisible({ timeout: 18000 });
    await page.keyboard.up('w');
    await button(page, 'Edit world').click();
    await expect(hint).toContainText('Collaboration complete');
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    await leave(visitor);
    await leave(page);
    await page.reload();
    await button(page, 'Help').click();
    await expect(page.getByText('Collaboration complete', { exact: true })).toBeVisible();
    await button(visitor, 'Help').click();
    await expect(visitor.getByText('Collaboration complete', { exact: true })).toHaveCount(0);
});

test('a shared day cycle follows the room and leaves the private world untouched', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const phone = await peer.newPage({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
    const guest = await startPlayer(phone);
    const original = await exported(phone);
    await button(page, 'Build').click();
    await button(page, 'Nature').click();
    await button(page, 'Create terrain').click();
    await button(page, 'Details').click();
    await page.getByRole('combobox', { name: 'Day cycle' }).selectOption('10');
    await expect(button(page, 'Saved')).toBeVisible();
    await together(guest, await share(host, 'Play together'));
    expect((await exported(phone)).terrain?.dayCycleMinutes).toBe(10);
    await button(page, 'Enter world').click();
    await expect(button(phone, 'Quick messages')).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(button(phone, 'Guest · 1')).toBeVisible();
    await leave(phone);
    expect(await exported(phone)).toEqual(original);
    await leave(page);
});

/** Adds a creation with so much painted detail that the room shares the player's world in 13 parts. */
async function importPaintedCreation(page: Page) {
    const [{ world }, large] = await Promise.all([worldFile(page), createWorldOfParts(13)]);
    await page.getByLabel('Import world').setInputFiles({
        name: 'large.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({
            ...world,
            objects: [...world.objects, { ...large.objects[0], name: 'Painted', x: 12, z: -10 }]
        }))
    });
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(button(page, 'Saved')).toBeVisible();
}

async function joinPainters(page: Page, visitor: Page, { largeWorld = false } = {}) {
    const host = await startPlayer(page);
    const guest = await startPlayer(visitor);
    await chooseTrout(page);
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    if (largeWorld) {
        await importPaintedCreation(page);
    }
    const original = (await exported(page)).objects[0];
    await together(guest, await share(host));
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    for (const artist of [page, visitor]) {
        await button(artist, 'Build').click();
        await button(artist, 'Creation 1').click();
        await button(artist, 'Shape').click();
        await button(artist, 'Paint').click();
        await button(artist, artist === page ? 'Colour #56e5b4' : 'Colour #ab74ce').click();
        await expect(artist.getByText('Tap a face to paint. Drag to orbit.')).toBeVisible();
    }
    return original;
}

async function sharedCreation(page: Page, visitor: Page, revision: number) {
    await expect(button(page, 'Host · ' + revision)).toBeVisible();
    await expect(button(visitor, 'Guest · ' + revision)).toBeVisible();
    const [first, second] = await Promise.all([exported(page), exported(visitor)]);
    expect(first.objects).toEqual(second.objects);
    return first.objects[0];
}

test('shared Build history preserves a guest repaint matching the host colour', async ({ page, browser, baseURL }) => {
    const visitor = await browser.newPage({ baseURL, viewport: { width: 1366, height: 768 } });
    const original = await joinPainters(page, visitor);
    await page.mouse.click(438, 427);
    const mint = await sharedCreation(page, visitor, 2);
    expect(mint.id).toBe(original.id);
    expect(Object.values(mint.sketch.overrides)).toEqual([8]);

    await visitor.mouse.click(438, 427);
    const violet = await sharedCreation(page, visitor, 3);
    expect(Object.keys(violet.sketch.overrides)).toEqual(Object.keys(mint.sketch.overrides));
    expect(Object.values(violet.sketch.overrides)).toEqual([5]);
    await button(visitor, 'Colour #56e5b4').click();
    await visitor.mouse.click(438, 427);
    expect(await sharedCreation(page, visitor, 4)).toEqual(mint);

    await button(page, 'Undo').click();
    expect((await exported(page)).objects[0].sketch.overrides).toEqual(mint.sketch.overrides);
    await expect(page.getByRole('alert')).toContainText(/skipped/i);
    await expect(button(page, 'Redo')).toBeDisabled();
    await expect(button(page, 'Host · 4')).toBeVisible();
    expect((await exported(visitor)).objects[0]).toEqual(mint);
    await leave(visitor);
    await leave(page);
});

test('shared Build history keeps taps on different blocks independently undoable', async ({ page, browser, baseURL }) => {
    const visitor = await browser.newPage({ baseURL, viewport: { width: 1366, height: 768 } });
    const original = await joinPainters(page, visitor);
    await Promise.all([page.mouse.click(438, 427), visitor.mouse.click(647, 465)]);
    const merged = await sharedCreation(page, visitor, 3);
    expect(merged.id).toBe(original.id);
    expect(Object.values(merged.sketch.overrides).sort()).toEqual([5, 8]);
    await button(page, 'Undo').click();
    expect(Object.values((await sharedCreation(page, visitor, 4)).sketch.overrides)).toEqual([5]);
    await button(visitor, 'Undo').click();
    expect(await sharedCreation(page, visitor, 5)).toEqual(original);
    await button(page, 'Redo').click();
    expect(Object.values((await sharedCreation(page, visitor, 6)).sketch.overrides)).toEqual([8]);
    await leave(visitor);
    await leave(page);
});

test('a host paints on without losing a stroke while a large world is being saved', async ({ page, browser, baseURL }) => {
    const visitor = await browser.newPage({ baseURL, viewport: { width: 1366, height: 768 } });
    const server = await slowServer(page);
    await joinPainters(page, visitor, { largeWorld: true });
    await button(page, 'Drag brush').press('Space');
    server.fallBehind();
    for (const [x, y] of [[438, 427], [540, 446], [647, 465]]) {
        await page.mouse.click(x, y);
    }
    server.catchUp();
    const paintedFaces = async (artist: Page) => Object.values((await exported(artist)).objects[0].sketch.overrides);
    expect(await paintedFaces(page)).toEqual([8, 8, 8]);
    await expect.poll(() => paintedFaces(visitor), { timeout: 30_000 }).toEqual([8, 8, 8]);
    await leave(visitor);
    await leave(page);
});

test('builders see a friend hover over the same trout face without painting it', async ({ page, browser, baseURL }) => {
    const visitor = await browser.newPage({ baseURL, viewport: { width: 1366, height: 768 }, hasTouch: true });
    const original = await joinPainters(page, visitor);
    const host = page.getByLabel('Fjordfall landscape', { exact: true });
    const guest = visitor.getByLabel('Fjordfall landscape', { exact: true });
    const face = () => visitor.screenshot({ clip: { x: 418, y: 407, width: 40, height: 40 } });
    const before = await face();
    await page.mouse.move(438, 427);
    await expect.poll(async () => !(await face()).equals(before), { timeout: 4000 }).toBe(true);
    await expect(guest).toHaveAccessibleDescription(/face.*friend/i);
    await visitor.screenshot({ path: test.info().outputPath('build-hover.png') });
    await expect.poll(async () => (await face()).equals(before)).toBe(true);
    await expect(guest).toHaveAccessibleDescription('');

    await visitor.setViewportSize({ width: 390, height: 844 });
    const pen = await page.context().newCDPSession(page);
    await pen.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 647, y: 465, pointerType: 'pen' });
    await expect(guest).toHaveAccessibleDescription(/face.*friend/i);
    const bounds = (await guest.boundingBox())!;
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    // The pen points at the orange flank, 48 px right and 19 px below the landscape centre.
    const phone = await visitor.screenshot({ path: test.info().outputPath('build-phone.png'), scale: 'css' });
    const pixels = await sharp(phone)
        .extract({ left: Math.round(x + 48 - 15), top: Math.round(y + 19 - 15), width: 30, height: 30 })
        .removeAlpha().raw().toBuffer();
    const columns: number[] = [];
    for (let i = 0; i < pixels.length; i += 3) {
        if (pixels[i + 1] > 215 && pixels[i + 2] > 175 && pixels[i] < 140) {
            columns.push(i / 3 % 30);
        }
    }
    expect(Math.max(...columns) - Math.min(...columns) + 1).toBeGreaterThanOrEqual(13);
    await page.mouse.move(0, 0);
    await expect(guest).toHaveAccessibleDescription('');

    const touch = await visitor.context().newCDPSession(visitor);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    // A stationary hold opens Creation actions while the other player captures the marker.
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 12, y }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    await expect(host).toHaveAccessibleDescription(/face.*friend/i, { timeout: 3000 });
    await page.screenshot({ path: test.info().outputPath('build-touch.png') });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await expect(host).toHaveAccessibleDescription('');
    await visitor.setViewportSize({ width: 1366, height: 768 });
    expect(await sharedCreation(page, visitor, 1)).toEqual(original);
    await visitor.touchscreen.tap(647, 465);
    await expect(host).toHaveAccessibleDescription(/face.*friend/i, { timeout: 3000 });
    await expect(button(page, 'Host · 2')).toBeVisible();
    await expect(host).toHaveAccessibleDescription('');
    await leave(visitor);
    await leave(page);
});

async function expectFaceMarker(guest: Page, gesture: () => Promise<void>) {
    const landscape = guest.getByLabel('Fjordfall landscape', { exact: true });
    await expect(landscape).toHaveAccessibleDescription('');
    // A slow scene rebuild can leave less than one Playwright polling interval before expiry.
    const feedback = await landscape.evaluateHandle((canvas) => {
        const first = { description: '' };
        const observer = new MutationObserver(() => {
            first.description ||= canvas.getAttribute('aria-description') ?? '';
        });
        observer.observe(canvas, { attributeFilter: ['aria-description'] });
        return { first, observer };
    });
    try {
        await gesture();
        await expect.poll(() => feedback.evaluate(({ first }) => first.description), { timeout: 3000 }).toMatch(
            /face.*friend/i
        );
    }
    finally {
        await feedback.evaluate(({ observer }) => observer.disconnect());
        await feedback.dispose();
    }
}

test('a guest sees the host’s quick touch on a face and receives the paint edit', async ({ page, browser, baseURL }) => {
    const host = await browser.newPage({ baseURL, viewport: { width: 1366, height: 768 }, hasTouch: true });
    await joinPainters(host, page);
    await expectFaceMarker(page, () => host.touchscreen.tap(438, 427));
    await expect(button(page, 'Guest · 2')).toBeVisible();
    await expect(page.getByLabel('Fjordfall landscape', { exact: true })).toHaveAccessibleDescription('');
    await leave(page);
    await leave(host);
});

test('shared Build drag brush merges a stroke held across another artist’s edit', async ({ page, browser, baseURL }) => {
    const visitor = await browser.newPage({ baseURL, viewport: { width: 1366, height: 768 }, hasTouch: true });
    const original = await joinPainters(page, visitor);
    const toggle = button(page, 'Drag brush');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.press('Space');
    await button(visitor, 'Drag brush').tap();
    for (const artist of [page, visitor]) {
        await expect(button(artist, 'Drag brush')).toHaveAttribute('aria-pressed', 'true');
        await expect(artist.getByText(/drag the background to orbit/i)).toBeInViewport({ ratio: 1 });
    }

    const touch = await visitor.context().newCDPSession(visitor);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 647, y: 465 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 590, y: 455 }] });
    await expectFaceMarker(visitor, async () => {
        await page.mouse.move(438, 427);
        await page.mouse.down();
        await page.mouse.move(500, 438, { steps: 5 });
    });
    await page.mouse.up();
    await expect(button(visitor, 'Guest · 2')).toBeVisible();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const merged = await sharedCreation(page, visitor, 3);
    expect(merged.id).toBe(original.id);
    const colours = Object.values(merged.sketch.overrides);
    const mint = colours.filter((ink) => ink === 8);
    const violet = colours.filter((ink) => ink === 5);
    expect(mint.length).toBeGreaterThan(1);
    expect(violet.length).toBeGreaterThan(1);
    await Promise.all([
        page.screenshot({ path: test.info().outputPath('brush-host.png') }),
        visitor.screenshot({ path: test.info().outputPath('brush-guest.png') })
    ]);

    await button(page, 'Undo').click();
    expect(Object.values((await sharedCreation(page, visitor, 4)).sketch.overrides)).toEqual(violet);
    await button(visitor, 'Undo').click();
    expect(await sharedCreation(page, visitor, 5)).toEqual(original);
    await button(page, 'Redo').click();
    expect(Object.values((await sharedCreation(page, visitor, 6)).sketch.overrides)).toEqual(mint);
    await button(visitor, 'Redo').click();
    expect(await sharedCreation(page, visitor, 7)).toEqual(merged);
    await leave(visitor);
    await leave(page);
});

test('shared Build drag brush respects a demotion during a touch stroke', async ({ page, browser, baseURL }) => {
    const visitor = await browser.newPage({ baseURL, viewport: { width: 1366, height: 768 }, hasTouch: true });
    const original = await joinPainters(page, visitor);
    await button(visitor, 'Drag brush').tap();
    const touch = await visitor.context().newCDPSession(visitor);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 647, y: 465 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 590, y: 455 }] });
    await button(page, 'Worlds').click();
    await page.getByText(/Host controls/).click();
    await page.getByRole('combobox', { name: 'Role', exact: true }).selectOption('Spectator');
    await page.keyboard.press('Escape');
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(visitor.getByRole('alert')).toContainText('Spectator access');
    expect(await sharedCreation(page, visitor, 1)).toEqual(original);
    await leave(visitor);
    await leave(page);
});

test('a stale terrain preview cannot overwrite another builder’s weather', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const visitor = await peer.newPage({ baseURL });
    const guest = await startPlayer(visitor);
    await button(page, 'Build').click();
    await button(page, 'Nature').click();
    await button(page, 'Create terrain').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await together(guest, await share(host));
    await button(visitor, 'Build').click();
    await button(visitor, 'Nature').click();
    await visitor.getByLabel('Landscape type').selectOption('Archipelago');
    await button(visitor, 'Preview terrain').click();

    await button(page, 'Build').click();
    await button(page, 'Nature').click();
    await page.getByLabel('Weather').selectOption('Rain');
    await expect(visitor.getByLabel('Weather')).toHaveValue('Rain');
    await button(visitor, 'Replace terrain').click();
    const preview = visitor.getByRole('dialog', { name: 'Terrain preview' });
    await expect(preview.getByRole('alert')).toContainText('Terrain changed');
    await button(visitor, 'Cancel').click();
    expect((await exported(visitor)).terrain).toMatchObject({ landscape: 'Fjordfall', weather: 'Rain' });
    await leave(visitor);
    await leave(page);
});

test('a private show introduces just one chosen drawing without sharing the project', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const guest = await startPlayer(await peer.newPage({ baseURL }));
    await chooseTrout(page);
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    const original = await exported(page);
    await button(page, 'Worlds').click();
    await button(page, 'Together').click();
    await button(page, 'Put on a show').click();
    await expect(button(page, 'Preview stage')).toBeDisabled();
    await page.getByRole('dialog').getByRole('button', { name: /Fjordfall.*Creation 1/ }).click();
    await button(page, 'Preview stage').click();
    await expect(page.getByLabel('Invitation preset')).toHaveValue('View only');
    await expect(page.getByLabel('Include my drawing canvas')).toHaveCount(0);
    await expect(page.getByText(/Keep the code private/)).toBeVisible();
    await button(page, 'Cancel').click();
    await page.keyboard.press('Escape');
    expect(await exported(page)).toEqual(original);
    await button(page, 'Worlds').click();
    await button(page, 'Together').click();
    await button(page, 'Put on a show').click();
    await page.getByRole('dialog').getByRole('button', { name: /Fjordfall.*Creation 1/ }).click();
    await button(page, 'Preview stage').click();
    await page.getByLabel('Invitation preset').selectOption('Play together');
    await page.getByLabel('Create account').check();
    await page.getByLabel('Username').fill(host.username);
    await page.getByLabel('Password').fill(host.password);
    await button(page, 'Host show').click();
    await button(page, 'Host · 1').click();
    const code = await page.getByLabel('Room code').inputValue();
    await page.keyboard.press('Escape');
    await together(guest, code);
    const shared = await exported(guest.page);
    expect(shared.objects.map((item) => item.name)).toEqual(['Star']);
    expect(shared.sketch.grid.some(Boolean)).toBe(false);
    await button(page, 'Enter world').click();
    await button(guest.page, 'Interact with Star').click();
    await button(page, 'Edit world').click();
    await leave(guest.page);
    await leave(page);
    expect(await exported(page)).toEqual(original);
});

test('a visiting racer can win the course, both players see the same finish and may save the app', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const visitor = await peer.newPage({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
    const guest = await startPlayer(visitor);
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Race').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await together(guest, await share(host, 'Play together'));
    await button(page, 'Enter world').click();
    await expect(visitor.getByText(/Pass the blue gates/)).toBeVisible();
    await visitor.keyboard.down('w');
    try {
        // Bound each leg separately. A slow renderer may also skip an intermediate scoreboard frame.
        await expect(visitor.getByText(/^[123] \/ 3 ·/)).toBeVisible({ timeout: 20000 });
        await expect(visitor.getByText(/^[23] \/ 3 ·/)).toBeVisible({ timeout: 20000 });
        await expect(visitor.getByText(/^3 \/ 3 · \d+s · Place 1$/)).toBeVisible({ timeout: 20000 });
        await expect(page.getByText(/^0 \/ 3 · \d+s · Place 2$/)).toBeVisible();
        const finish = page.getByText(/ won$/);
        await expect(finish).toBeVisible();
        await expect(visitor.getByText(await finish.innerText(), { exact: true })).toBeVisible();
    }
    finally {
        await visitor.keyboard.up('w');
    }
    const pointerHeld = () => page.evaluate(() => document.pointerLockElement !== null);
    await page.getByLabel('Fjordfall landscape').dblclick();
    await expect.poll(pointerHeld).toBe(true);
    await button(page, 'Save as an app').press('Enter');
    await expect.poll(pointerHeld).toBe(false);
    await page.keyboard.press('Escape');
    await button(page, 'Quick messages').click();
    await button(page, 'Meet here').click();
    await button(visitor, 'Show directions').tap();
    await button(visitor, 'Save as an app').tap();
    await expect(visitor.getByRole('dialog', { name: 'Save Fjordfall as an app' })).toBeVisible();
    const distance = visitor.getByLabel('Waypoint directions');
    const atFinish = await distance.innerText();
    await visitor.keyboard.down('s');
    await visitor.waitForTimeout(1500);
    await expect(distance).toHaveText(atFinish);
    await visitor.keyboard.up('s');
    await visitor.keyboard.press('Escape');
    await visitor.keyboard.down('s');
    await expect(distance).not.toHaveText(atFinish);
    await visitor.keyboard.up('s');
    await button(page, 'Edit world').click();
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    await leave(visitor);
    await leave(page);
});

test('Home lets a host cancel in Edit or confirm leaving from Play', async ({ page }) => {
    const host = await startPlayer(page);
    await chooseTrout(page);
    await expect(button(page, 'Saved')).toBeVisible();
    await share(host);
    const departure = page.getByRole('dialog', { name: 'Leave room?' });
    await button(page, 'Home screen').click();
    await departure.getByRole('button', { name: 'Cancel' }).click();
    await expect(button(page, 'Host · 1')).toBeVisible();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await button(page, 'Home screen').click();
    await expect(departure.getByRole('button', { name: 'Save local copy' })).toBeVisible();
    await departure.getByRole('button', { name: 'Leave room' }).click();
    await expect(button(page, 'Continue')).toBeVisible();
    await button(page, 'Continue').click();
    await expect(button(page, 'Saved')).toBeVisible();
});

test('preview a picture story and let a guest play the copy without taking home a remix', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const guest = await startPlayer(await peer.newPage({ baseURL }));
    const local = await exported(guest.page);
    for (const name of ['Build', 'Games', 'My story', 'Keep story']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const authored = await exported(page);
    await together(guest, await share(host, 'Play together', 'Helper → Parcel → Destination'));
    await expect(button(guest.page, 'Guest · 1')).toBeVisible();
    await button(page, 'Enter world').click();
    await expect(guest.page.getByText(/Quest 0 \/ 3/)).toBeVisible();
    await button(page, 'Edit world').click();
    await leave(guest.page);
    await leave(page);
    expect(await exported(guest.page)).toEqual(local);
    expect(await exported(page)).toEqual(authored);
});

test('a returning guest sees the railway delivery and can remix a private copy', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const visitor = await peer.newPage({ baseURL });
    const guest = await startPlayer(visitor);
    const local = await exported(visitor);
    for (const name of ['Build', 'Games', 'Open adventures']) {
        await button(page, name).click();
    }
    await page.getByLabel('Adventure idea').selectOption('The Impossible Railway', { timeout: 3000 });
    await button(page, 'Keep adventure').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const authored = await exported(page);
    const code = await share(host, 'Play together', 'Track → Crane → Freight');
    await together(guest, code);
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    await leave(visitor);
    expect(await exported(visitor)).toEqual(local);
    await together(guest, code, { register: false });
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    await button(page, 'Enter world').click();
    await expect(visitor.getByText(/Lay the track/)).toBeVisible();
    await page.keyboard.down('w');
    await expect(visitor.getByText(/Step up to the crane/)).toBeVisible();
    await page.keyboard.up('w');
    await visitor.keyboard.down('w');
    await expect(visitor.getByText('Together won')).toBeVisible();
    await visitor.keyboard.up('w');
    await expect(page.getByText('Together won')).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    await button(visitor, 'Worlds').click();
    await button(visitor, 'Save local copy').click();
    await expect(button(visitor, 'Saved locally')).toBeDisabled();
    await button(visitor, 'Leave room').click();
    await expect(button(visitor, 'Saved')).toBeVisible();
    expect(await exported(visitor)).toEqual(local);
    await visitor.reload();
    await expect(button(visitor, 'Saved')).toBeVisible();
    expect((await exported(visitor)).name).toMatch(/^Room copy/);
    for (const name of ['Build', 'Games', 'Open adventures']) {
        await button(visitor, name).click();
    }
    await visitor.getByLabel('Adventure idea').selectOption('The Festival of Dragons');
    await visitor.getByLabel('Song ending').fill('The dragon dances');
    visitor.once('dialog', (dialog) => dialog.accept());
    await button(visitor, 'Keep adventure').click();
    expect((await exported(visitor)).game?.objectives[0].dialogue).toBe('The dragon dances');
    await leave(page);
    expect(await exported(page)).toEqual(authored);
});

test('a guest brings the villager home and both players can leave the reunion independently', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const visitor = await peer.newPage({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
    const guest = await startPlayer(visitor);
    for (const name of ['Build', 'Games', 'Open adventures']) {
        await button(page, name).click();
    }
    await page.getByLabel('Adventure idea').selectOption('The Floating Village');
    await button(page, 'Keep adventure').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await together(guest, await share(host, 'Play together'));
    await button(page, 'Enter world').click();
    await expect(visitor.getByText('Home 0 / 1')).toBeVisible();
    await visitor.keyboard.down('w');
    try {
        await expect(visitor.getByText('Together won')).toBeVisible({ timeout: 25000 });
    }
    finally {
        await visitor.keyboard.up('w');
    }
    await expect(page.getByText('Together won')).toBeVisible();
    await expect(page.getByText(/^Player [12] brought Villager home$/)).toBeVisible();
    await expect(visitor.getByText('You brought Villager home')).toBeVisible();
    for (const player of [page, visitor]) {
        await expect(player.getByText('Home 1 / 1')).toBeVisible();
        await expect(button(player, 'Back to play')).toBeVisible();
        await expect(player.getByText('Lights on', { exact: true })).toBeHidden({ timeout: 4000 });
    }
    await button(visitor, 'Back to play').click();
    await expect(button(visitor, 'Back to play')).toBeHidden();
    await expect(button(page, 'Back to play')).toBeVisible();
    await button(page, 'Back to play').click();
    await expect(button(page, 'Back to play')).toBeHidden();
    await expect(visitor.getByText('Lights on', { exact: true })).toBeVisible();
    await expect(page.getByText('Lights on', { exact: true })).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    await leave(visitor);
    await leave(page);
});

test('a guest offers a saved copy while the host reviews the part', async ({ page, browser, baseURL }) => {
    const host = await startPlayer(page);
    const visitor = await browser.newPage({ baseURL });
    const dropMessages = await simulateOutage(visitor);
    const guest = await startPlayer(visitor);
    for (const artist of [page, visitor]) {
        await chooseTrout(artist);
        await place(artist);
        await expect(button(artist, 'Saved')).toBeVisible();
    }
    const original = await exported(visitor);
    const maker = await exported(page);
    const code = await share(host);
    await together(guest, code);
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    await button(visitor, 'Build').click();
    await button(visitor, 'Creation 1').click();
    await button(visitor, 'Edit creation').click();
    await expect(button(visitor, 'Apply changes')).toBeVisible();
    await button(visitor, 'Parts').click();
    await button(visitor, 'Offer a copy').click();
    const source = visitor.getByLabel('Copy from');
    await source.selectOption({ label: 'Creation 1 · My creations' });
    await button(visitor, 'Quarter').click();
    await button(visitor, 'Hinge').click();
    await button(visitor, 'Attach part').click();
    await button(visitor, 'Apply changes').click();
    await button(page, 'Review 1').click();
    await expect(page.getByText(/Parts 0 → 1/)).toBeVisible();
    await button(page, 'Return draft').click();
    await page.keyboard.press('Escape');
    await expect(visitor.getByRole('alert').filter({ hasText: 'returned your draft' })).toBeVisible();
    expect((await exported(page)).objects[0].parts).toBeUndefined();
    await button(visitor, 'Create').click();
    await button(visitor, 'Apply changes').click();
    await button(page, 'Review 1').click();
    await expect(page.getByText(/Parts 0 → 1/)).toBeVisible();
    await dropMessages(true);
    await button(page, 'Approve changes').click();
    await page.keyboard.press('Escape');
    await expect(button(page, 'Host · 2')).toBeVisible();
    await expect(visitor.getByRole('alert')).toContainText('Connection lost');
    await dropMessages(false);
    await leave(visitor);
    expect(await exported(visitor)).toEqual(original);
    await together(guest, code, { register: false });
    await expect(button(visitor, 'Guest · 2')).toBeVisible();
    for (const artist of [page, visitor]) {
        expect((await exported(artist)).objects[0].parts).toMatchObject([{ name: 'Gift', clip: { name: 'Hinge' } }]);
    }
    await leave(visitor);
    expect(await exported(visitor)).toEqual(original);
    await leave(page);
    expect(await exported(page)).toEqual(maker);
});

test('a visitor pilots a selected drawing in a first flight story without sharing the canvas', async ({ page, peer, baseURL }) => {
    const host = await startPlayer(page);
    const visitor = await peer.newPage({ baseURL });
    const guest = await startPlayer(visitor);
    await chooseTrout(page);
    await place(page);
    await page.getByRole('banner').getByRole('button', { name: 'Draw', exact: true }).click();
    await drawDot(page, 0);
    await expect(button(page, 'Saved')).toBeVisible();
    const original = await exported(page);
    expect(original.sketch.grid.some(Boolean)).toBe(true);
    await page.setViewportSize({ width: 320, height: 568 });
    for (const label of ['Worlds', 'Together', 'Tell a story']) {
        await button(page, label).click();
    }
    await page.getByRole('dialog').getByRole('button', { name: /Fjordfall.*Creation 1/ }).click();
    await expect(page.getByLabel('Story setting')).toBeInViewport({ ratio: .98 });
    await expect(button(page, 'Preview story')).toBeInViewport({ ratio: .98 });
    await page.getByLabel('Story setting').selectOption('The Festival of Dragons');
    await button(page, 'Preview story').click();
    await expect(page.getByText(/Fly Star to the high song/)).toBeVisible();
    await expect(page.getByLabel('Invitation preset')).toHaveValue('Play together');
    await page.getByLabel('Create account').check();
    await page.getByLabel('Username').fill(host.username);
    await page.getByLabel('Password').fill(host.password);
    await button(page, 'Host story').click();
    await button(page, 'Host · 1').click();
    const code = await page.getByLabel('Room code').inputValue();
    await page.keyboard.press('Escape');
    await together(guest, code);
    const shared = await exported(visitor);
    expect(shared.objects.map((item) => item.name)).toEqual(['High song', 'Low sunrise', 'Dragon', 'Star']);
    expect(shared.sketch.grid.some(Boolean)).toBe(false);
    await button(page, 'Enter world').click();
    await button(visitor, 'Drive Star').click();
    await visitor.keyboard.down('w');
    try {
        await expect(visitor.getByText('Together won')).toBeVisible({ timeout: 20000 });
        await expect(visitor.getByText('Day breaks over the fjord')).toBeVisible();
    }
    finally {
        await visitor.keyboard.up('w');
    }
    await button(page, 'Edit world').click();
    await expect(button(visitor, 'Guest · 1')).toBeVisible();
    await button(page, 'Enter world').click();
    await expect(button(visitor, 'Drive Star')).toBeVisible();
    await expect(visitor.getByText('Together won')).toHaveCount(0);
    await button(page, 'Edit world').click();
    await leave(visitor);
    await leave(page);
    expect(await exported(page)).toEqual(original);
});
