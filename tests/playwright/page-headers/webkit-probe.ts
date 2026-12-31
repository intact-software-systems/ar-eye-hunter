import { chromium, devices, webkit } from '@playwright/test';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';

import { computePageHeaders } from '../../../scripts/page-headers/compute-page-headers.ts';
import { PAGE_POLICY_REFUSAL } from './page-policy.ts';

const html = '<!doctype html><title>probe</title><script src="/probe.js"></script>';
const headers = computePageHeaders({
    needs: { camera: false, compilesSchemas: false, unpacksTextures: false },
    html,
    apiBaseUrl: 'http://localhost:18999'
});
const server = createServer((request, response) => {
    Object.entries(headers).forEach(([name, value]) => response.setHeader(name, value));
    response.setHeader('content-type', request.url === '/' ? 'text/html' : 'text/javascript');
    response.end(request.url === '/' ? html : 'window.probe = 1;');
});
const sockets = new WebSocketServer({ server });
sockets.on('connection', (socket) => socket.send('hello'));
await new Promise<void>((resolve) => server.listen(18999, () => resolve()));

const inChromium = process.argv.includes('--chromium');
const browser = await (inChromium
    ? chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })
    : webkit.launch());
const page = await (await browser.newContext({ ...devices['iPhone 13'] })).newPage();
page.on('console', (message) => {
    console.log(PAGE_POLICY_REFUSAL.test(message.text()) ? 'SEEN  ' : 'other ', message.type(), message.text());
});
page.on('pageerror', (error) => console.log('pageerror', PAGE_POLICY_REFUSAL.test(String(error)), String(error)));
await page.goto('http://127.0.0.1:18999/');
console.log(browser.browserType().name(), browser.version());

const features = await page.evaluate(async () => {
    const has = (name: string) => name in globalThis;
    const names = [
        'RTCPeerConnection',
        'RTCDataChannel',
        'AudioContext',
        'OffscreenCanvas',
        'WebSocket',
        'indexedDB',
        'Temporal'
    ];
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    const connect = (url: string) =>
        new Promise<string>((resolve) => {
            try {
                const socket = new WebSocket(url);
                socket.onmessage = () => resolve('open');
                socket.onerror = () => resolve('error');
            }
            catch (error) {
                resolve(String(error));
            }
        });
    return {
        ...Object.fromEntries(names.map((name) => [name, has(name)])),
        isSecureContext,
        subtle: Boolean(globalThis.crypto?.subtle),
        locks: 'locks' in navigator,
        serviceWorker: 'serviceWorker' in navigator,
        mediaDevices: 'mediaDevices' in navigator,
        storageFolder: await navigator.storage?.getDirectory?.().then(() => 'yes', String),
        webgl: gl ? String(gl.getParameter(gl.VERSION)) + ' ' + String(gl.getParameter(gl.RENDERER)) : 'none',
        ownSocket: await connect('ws://127.0.0.1:18999/'),
        apiSocket: await connect('ws://localhost:18999/')
    };
});
console.log(JSON.stringify(features, null, 2));

console.log('--- each of these must be SEEN');
await page.evaluate(async () => {
    const attempts: [string, () => unknown][] = [
        // Outside the browser's own evaluation, which the policy does not reach.
        ['eval', () => setTimeout(() => new Function('return 1')(), 0)],
        ['inline script', () => {
            const script = document.createElement('script');
            script.textContent = '1';
            document.body.append(script);
        }],
        ['inline style', () => {
            const style = document.createElement('style');
            style.textContent = 'body{margin:0}';
            document.head.append(style);
        }],
        ['other origin', () => fetch('http://127.0.0.1:18998/')],
        ['other socket', () => new WebSocket('ws://127.0.0.1:18998/')],
        ['camera', () => navigator.mediaDevices?.getUserMedia({ video: true })]
    ];
    for (const [name, attempt] of attempts) {
        console.log('attempt:', name);
        try {
            await attempt();
        }
        catch (error) {
            console.log('threw:', String(error));
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
    }
});
await browser.close();
sockets.close();
server.close();
