// Keep this a single expression so the inspector and Playwright run identical code after type stripping.
(async () => {
    interface PhoneSample {
        readonly residents: boolean;
        readonly firstMs: number;
        readonly p95Ms: number;
        readonly over33: number;
        readonly intervals: number;
        readonly shellBytes: number | 'unavailable';
    }

    const chooser = document.querySelector('dialog[open][aria-label="Choose world"]');
    const button = chooser?.querySelector('section[aria-label="New world"] button[aria-label="Fjordfall"]');
    const choice = chooser?.querySelector('input[aria-label="Meet residents"]');
    if (!button || !(choice instanceof HTMLInputElement) || !window.WebGL2RenderingContext) {
        return { error: 'Open Choose world with WebGL 2 available' };
    }

    const cleanup = new AbortController();
    const frames: number[] = [];
    let timeout = 0;
    try {
        const deadline = new Promise<{ error: string; }>((resolve) => {
            timeout = window.setTimeout(() => resolve({ error: 'Measurement timed out' }), 60000);
        });
        const sample = new Promise<PhoneSample | { error: string; }>((resolve) => {
            button.addEventListener('click', () => {
                const startMs = performance.now();
                const residents = choice.checked;
                startRecording((success) =>
                    resolve(success ? readSample(residents, startMs) : { error: 'WebGL draw failed' })
                );
            }, { capture: true, once: true, signal: cleanup.signal });
        });
        return await Promise.race([sample, deadline]);
    }
    finally {
        cleanup.abort();
        clearTimeout(timeout);
    }

    function startRecording(complete: (success: boolean) => void) {
        const prototype = WebGL2RenderingContext.prototype;
        const original = prototype.drawElements;
        let drawn = false;
        let frameRequest = requestAnimationFrame(nextFrame);
        function nextFrame() {
            drawn = false;
            frameRequest = requestAnimationFrame(nextFrame);
        }

        const recordDraw: typeof prototype.drawElements = function (this: WebGL2RenderingContext, ...args) {
            try {
                original.apply(this, args);
            }
            catch (error) {
                cleanup.abort();
                complete(false);
                throw error;
            }
            if (
                drawn || !(this.canvas instanceof HTMLCanvasElement) ||
                !this.canvas.matches('.play canvas[aria-label="Fjordfall landscape"]')
            ) {
                return;
            }
            drawn = true;
            frames.push(performance.now());
            if (frames.length === 92) {
                cleanup.abort();
                complete(true);
            }
        };
        cleanup.signal.addEventListener('abort', () => {
            cancelAnimationFrame(frameRequest);
            if (prototype.drawElements === recordDraw) {
                prototype.drawElements = original;
            }
        });
        prototype.drawElements = recordDraw;
    }

    async function readSample(residents: boolean, startMs: number): Promise<PhoneSample> {
        // Exclude the initial transition gap, matching the earlier phone-sized WebKit runs.
        const gaps = frames.slice(2).map((time, index) => time - frames[index + 1]).sort((a, b) => a - b);
        return {
            residents,
            firstMs: frames[0] - startMs,
            p95Ms: gaps[Math.ceil(gaps.length * .95) - 1],
            over33: gaps.filter((gap) => gap > 1000 / 30).length,
            intervals: gaps.length,
            shellBytes: await readShellBytes()
        };
    }

    async function readShellBytes(): Promise<number | 'unavailable'> {
        try {
            const registration = await navigator.serviceWorker.getRegistration();
            if (
                registration?.active?.state !== 'activated' ||
                registration.active.scriptURL !== new URL('offline.js', registration.scope).href
            ) {
                return 'unavailable';
            }
            const shells = (await caches.keys()).filter((name) => name.startsWith('fjordfall-shell-'));
            if (shells.length !== 1) {
                return 'unavailable';
            }
            const cache = await caches.open(shells[0]);
            const files = await cache.keys();
            const index = new URL('index.html', registration.scope).href;
            const assets = new URL('assets/', registration.scope).href;
            if (
                !files.some((file) => file.url === index) || !files.some((file) => file.url.startsWith(assets)) ||
                files.some((file) => file.url !== index && !file.url.startsWith(assets))
            ) {
                return 'unavailable';
            }
            let bytes = 0;
            for (const file of files) {
                const response = await cache.match(file);
                if (!response?.ok) {
                    return 'unavailable';
                }
                bytes += (await response.arrayBuffer()).byteLength;
            }
            return bytes;
        }
        catch {
            return 'unavailable';
        }
    }
})().then((result) => {
    console.log(JSON.stringify(result));
    return result;
});
