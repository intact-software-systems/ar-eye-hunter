import { chromium } from '@playwright/test';

import { installRelayedPeerConnections } from '../../../../packages/shared-test/network-impairment/relayed-peer-connections/install-relayed-peer-connections.ts';
import { PlayerLinks, PlayerPeerRelay } from './player-links.ts';

/**
 * A bare ordered data channel between two pages through the trial's relay, without ALM: what the browser itself carries
 * at a round trip. Usage: `tsx probe-peer-channel.ts <one-way ms> <bytes a message> <interval ms> <seconds>`. Prints for
 * each second the messages that arrived, the median time each took and the bytes unsent at its end.
 */
const [oneWayMs, bytes, intervalMs, seconds] = process.argv.slice(2).map(Number);
const links = new PlayerLinks([{ upMs: oneWayMs, downMs: 0 }, { upMs: oneWayMs, downMs: 0 }]);
const relay = new PlayerPeerRelay(links);
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--disable-features=WebRtcHideLocalIpsWithMdns']
});
const pages = await Promise.all([0, 1].map(async (player) => {
    const page = await (await browser.newContext()).newPage();
    await page.exposeBinding('__askPlayerPeerRelay', async (_source, request) => await relay.answer(player, request));
    await page.addInitScript({ content: 'globalThis.__name = (target) => target;' });
    await page.addInitScript(installRelayedPeerConnections, '__askPlayerPeerRelay');
    page.on('console', (line) => console.info(line.text()));
    page.on('pageerror', (error) => console.info(error.message));
    await page.goto('about:blank');
    return page;
}));
const signal = async (page: typeof pages[0], text: string | null): Promise<string> =>
    await page.evaluate(async (offer) => {
        const connection = new RTCPeerConnection();
        const state = window as any;
        state.connection = connection;
        state.arrivals = [];
        const now = () => performance.timeOrigin + performance.now();
        const adopt = (channel: RTCDataChannel) => {
            state.channel = channel;
            channel.onmessage = ({ data }) => state.arrivals.push([Number(data.slice(0, data.indexOf(' '))), now()]);
        };
        connection.ondatachannel = ({ channel }) => adopt(channel);
        if (offer === null) {
            adopt(connection.createDataChannel('ordered'));
        }
        else {
            await connection.setRemoteDescription(JSON.parse(offer));
        }
        await connection.setLocalDescription();
        // The host candidate comes at once; "complete" can take many seconds more.
        await new Promise((resolve) => setTimeout(resolve, 500));
        return JSON.stringify(connection.localDescription);
    }, text);
console.info('pages open');
const answer = await signal(pages[1], await signal(pages[0], null));
await pages[0].evaluate(async (sdp) => await (window as any).connection.setRemoteDescription(JSON.parse(sdp)), answer);
console.info('answered');
await pages[0].waitForFunction(() => (window as any).channel.readyState === 'open');
const unsent = await pages[0].evaluate(async (input) => {
    const { channel } = window as any;
    const fill = 'x'.repeat(input.bytes - 20);
    const left: number[] = [];
    const ticks = input.seconds * 1000 / input.intervalMs;
    for (let tick = 1; tick <= ticks; tick += 1) {
        channel.send(`${performance.timeOrigin + performance.now()} ${fill}`);
        await new Promise((resolve) => setTimeout(resolve, input.intervalMs));
        if (tick % Math.round(1000 / input.intervalMs) === 0) {
            left.push(channel.bufferedAmount);
        }
    }
    return left;
}, { bytes, intervalMs, seconds });
await new Promise((resolve) => setTimeout(resolve, 1000));
const arrivals: [number, number][] = await pages[1].evaluate(() => (window as any).arrivals);
const firstMs = arrivals[0][0];
unsent.forEach((left, second) => {
    const took = arrivals.filter(([, atMs]) => Math.floor((atMs - firstMs) / 1000) === second)
        .map(([sentAtMs, atMs]) => atMs - sentAtMs).sort((a, b) => a - b);
    console.info(
        `second ${second}: ${took.length} arrived, median ${Math.round(took[took.length >> 1])} ms, unsent ${left}`
    );
});
await browser.close();
relay.close();
