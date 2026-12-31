import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { checkPages } from '../../../../apps/fjordfall/magic-pencil/sketch/check-pages.ts';

const script = new URL('../../../../apps/fjordfall/magic-pencil/sketch/check-pages.ts', import.meta.url);
const scope = new URL('/', script);
const page = new URL('sketchbook.html', scope);
const pending = new Promise<never>(() => {});

class Installation extends EventTarget {
    state = 'activated';
    reply: boolean | undefined = true;
    postMessage(message: string, [port]: MessagePort[]) {
        if (message === 'check-installation' && this.reply !== undefined) {
            port.postMessage(this.reply);
        }
        port.close();
    }
}

function browser() {
    vi.stubGlobal('location', scope);
    const worker = new Installation();
    const registration = { scope: scope.href, active: worker, installing: undefined as Installation | undefined };
    const register = vi.fn(async () => registration);
    vi.stubGlobal('navigator', { serviceWorker: { register, ready: pending } });
    const files = new Map([
        [page.href, sketchbook(script.pathname)],
        [script.href, new Response('script')]
    ]);
    vi.stubGlobal('caches', { match: async (url: string) => files.get(url)?.clone() });
    return { worker, registration, register, files };
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it('registers the root worker and checks a complete sketchbook without waiting for a controlled tab', async () => {
    const { register } = browser();
    expect(await checkPages()).toBe('ready');
    expect(register).toHaveBeenCalledWith('/worker.js', { scope: '/', updateViaCache: 'none' });
});

it('does not use a complete old cache while its replacement is installing', async () => {
    vi.useFakeTimers();
    const { registration } = browser();
    const replacement = new Installation();
    replacement.state = 'installed';
    registration.installing = replacement;
    const ready = checkPages();
    await vi.advanceTimersByTimeAsync(100);
    expect(await Promise.race([ready, Promise.resolve('pending')])).toBe('pending');
    replacement.state = 'activated';
    registration.active = replacement;
    registration.installing = undefined;
    replacement.dispatchEvent(new Event('statechange'));
    expect(await ready).toBe('ready');
    expect(vi.getTimerCount()).toBe(0);
});

it('recovers on a fresh check after stalled registration or a rejected install', async () => {
    vi.useFakeTimers();
    const { register } = browser();
    register.mockReturnValueOnce(pending).mockRejectedValueOnce(new Error('unavailable'));
    const ready = checkPages();
    await vi.advanceTimersByTimeAsync(12000);
    expect(await ready).toBe('online');
    expect(await checkPages()).toBe('online');
    expect(await checkPages()).toBe('ready');
    expect(vi.getTimerCount()).toBe(0);
});

it('shares the twelve seconds across activation and a missing worker reply', async () => {
    vi.useFakeTimers();
    const { worker } = browser();
    worker.state = 'activating';
    worker.reply = undefined;
    const ready = checkPages();
    await vi.advanceTimersByTimeAsync(11000);
    worker.state = 'activated';
    worker.dispatchEvent(new Event('statechange'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(await ready).toBe('online');
    expect(vi.getTimerCount()).toBe(0);
});

it('keeps the online warning when activation fails or the manifest is incomplete', async () => {
    const { worker } = browser();
    worker.state = 'redundant';
    expect(await checkPages()).toBe('online');
    worker.state = 'activated';
    worker.reply = false;
    expect(await checkPages()).toBe('online');
});

it('rejects an auth redirect, a stale page and a missing current script', async () => {
    const { files } = browser();
    files.set(script.href, Response.redirect('https://auth.example.net/login'));
    expect(await checkPages()).toBe('online');
    files.set(script.href, new Response('script'));
    files.set(page.href, new Response('Sign in'));
    expect(await checkPages()).toBe('online');
    files.set(page.href, sketchbook(script.pathname));
    files.delete(script.href);
    expect(await checkPages()).toBe('online');
});

function sketchbook(path: string): Response {
    return new Response('<div id="paper"><span>Sketchbook</span></div><script type="module" src="' + path + '"></script>');
}

it('offers an installed replacement only with a genuine sketchbook and a complete cache', async () => {
    const { worker, files } = browser();
    files.delete(script.href);
    files.set(page.href, sketchbook('/assets/index-new.js'));
    files.set(new URL('/assets/index-new.js', scope).href, new Response('script'));
    expect(await checkPages()).toBe('update');
    worker.reply = false;
    expect(await checkPages()).toBe('online');
});

it('checks the sketchbook module even when the host adds another script', async () => {
    const { files } = browser();
    const html = await sketchbook(script.pathname).text();
    files.set(page.href, new Response('<script src="/analytics.js"></script>' + html));
    expect(await checkPages()).toBe('ready');
});
