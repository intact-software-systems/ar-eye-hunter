import { expect, test } from '@playwright/test';

// Observe received packets at the browser transport boundary. One guest can still
// signal and use WebSocket, but cannot form an ICE pair without a TURN server.
async function openPlayer(browser, url, blockRtc, contexts) {
    const context = await browser.newContext({ ignoreHTTPSErrors: process.env.DROPWORKS_TEST_SELF_SIGNED === '1' });
    contexts.push(context);
    await context.addInitScript(block => {
        window.receivedLiveRtc = { preview: [], motion: [] };
        const liveChannels = new Set();
        let disconnected = false;
        window.closeGameplayRtc = () => {
            disconnected = true;
            for (const channel of liveChannels) channel.close();
        };
        const watch = channel => {
            if (channel.label !== 'rtc-realtime') return;
            liveChannels.add(channel);
            channel.addEventListener('close', () => liveChannels.delete(channel), { once: true });
            channel.addEventListener('message', event => {
                const data = JSON.parse(event.data);
                if (data.type === 'motion' || data.type === 'preview') window.receivedLiveRtc[data.type].push(data.number);
            });
            if (disconnected) channel.close();
        };
        window.RTCPeerConnection = class extends RTCPeerConnection {
            constructor(config) {
                super(block ? { ...config, iceServers: [], iceTransportPolicy: 'relay' } : config);
                this.addEventListener('datachannel', event => watch(event.channel));
            }
            createDataChannel(...options) {
                const channel = super.createDataChannel(...options);
                watch(channel);
                return channel;
            }
        };
    }, blockRtc);
    const page = await context.newPage();
    const ws = { preview: [], motion: [] };
    page.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
        const wire = payload.toString();
        if (!wire.startsWith('{')) return;
        const envelope = JSON.parse(wire);
        if (envelope.route?.topicId !== 'room.dropworks') return;
        const packet = JSON.parse(envelope.payload.resource);
        if (packet?.type === 'motion' || packet?.type === 'preview') ws[packet.type].push(packet.number);
    }));
    await page.goto(url);
    await page.locator('#multiplayer').click();
    await expect(page.locator('#room-status')).toContainText('/4 players', { timeout: 20000 });
    return { page, ws };
}

test('one drop streams to an RTC guest and falls back to WebSocket for a guest without ICE connectivity', async ({ browser, baseURL }) => {
    test.setTimeout(90000);
    const contexts = [];
    try {
        const host = await openPlayer(browser, baseURL, false, contexts);
        const invite = await host.page.locator('#invite').inputValue();
        const rtc = await openPlayer(browser, invite, false, contexts);
        const fallback = await openPlayer(browser, invite, true, contexts);
        await expect(host.page.locator('#room-status')).toContainText('3/4');
        const board = await host.page.locator('#drawing').boundingBox();
        const x = board.x + board.width * .4, y = board.y + board.height * .25;
        await host.page.mouse.move(x, y);
        await host.page.mouse.down();
        let move = 0;
        await expect.poll(async () => {
            await host.page.mouse.move(x + 25 + (move++ % 2) * 15, y + 12);
            const seen = await rtc.page.evaluate(() => window.receivedLiveRtc.preview);
            return seen.some(number => fallback.ws.preview.includes(number));
        }, { timeout: 25000 }).toBe(true);
        for (const player of [rtc, fallback]) {
            await expect.poll(() => player.page.locator('#drawing').evaluate(canvas =>
                canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 === 3 && value > 0)
            )).toBe(true);
        }
        await host.page.mouse.up();
        for (const player of [host, rtc, fallback]) await player.page.locator('#drop').click();
        await expect.poll(async () => {
            const frames = await rtc.page.evaluate(() => window.receivedLiveRtc.motion);
            return frames.some(number => fallback.ws.motion.includes(number));
        }).toBe(true);
        const lastRtcFrame = await rtc.page.evaluate(() => {
            window.closeGameplayRtc();
            return Math.max(...window.receivedLiveRtc.motion);
        });
        await expect.poll(() => rtc.ws.motion.some(number => number > lastRtcFrame)).toBe(true);
        for (const player of [host, rtc, fallback]) await expect(player.page.locator('#outcome')).toBeVisible({ timeout: 30000 });
        const result = await host.page.locator('#outcome').textContent();
        for (const player of [rtc, fallback]) await expect(player.page.locator('#outcome')).toHaveText(result);
        const frames = await rtc.page.evaluate(() => window.receivedLiveRtc.motion);
        expect(rtc.ws.motion.filter(number => frames.includes(number))).toEqual([]);
        expect(await fallback.page.evaluate(() => window.receivedLiveRtc.motion)).toEqual([]);
    } finally {
        await Promise.all(contexts.map(context => context.close()));
    }
});
