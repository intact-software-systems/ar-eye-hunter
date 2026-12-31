import { expect, it } from 'vitest';
import { waitForPages } from '../../../../apps/fjordfall/magic-pencil/sketch/check-pages.ts';

it('does not report an old complete cache while its replacement is installing', async () => {
    const worker = Object.assign(new EventTarget(), { state: 'installing' });
    const ready = waitForPages(worker);
    worker.state = 'installed';
    worker.dispatchEvent(new Event('statechange'));
    expect(await Promise.race([ready, Promise.resolve('pending')])).toBe('pending');
    worker.state = 'activated';
    worker.dispatchEvent(new Event('statechange'));
    expect(await ready).toBe(true);
});
it('keeps the online warning if installation failed', async () => {
    const worker = Object.assign(new EventTarget(), { state: 'redundant' });
    expect(await waitForPages(worker)).toBe(false);
});
