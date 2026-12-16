export class ViewportComparison {
    private readonly dialog = document.querySelector('dialog')!;
    private readonly save = document.querySelector<HTMLButtonElement>('#save-frame')!;
    private readonly compare = document.querySelector<HTMLInputElement>('#compare')!;
    private readonly feedback = document.querySelector('#feedback')!;
    private readonly reference = document.querySelector<HTMLCanvasElement>('#reference-frame')!;
    private readonly current = document.querySelector<HTMLCanvasElement>('#current-frame')!;
    private pending: File | 'save' | undefined;
    private revision = 0;

    constructor() {
        this.save.onclick = () => this.queue('save');
        this.compare.onchange = () => {
            const file = this.compare.files?.[0];
            if (file) {
                this.queue(file);
            }
            this.compare.value = '';
        };
        this.dialog.onclose = () => this.releaseFrames();
    }

    enable() {
        this.save.disabled = this.compare.disabled = false;
    }

    clear() {
        this.revision++;
        this.pending = undefined;
        this.feedback.textContent = '';
        this.save.disabled = this.compare.disabled = true;
        this.dialog.close();
        this.releaseFrames();
    }

    // WebGL may discard its drawing buffer as soon as the render callback returns.
    captureRequestedFrame(viewport: HTMLCanvasElement) {
        const request = this.pending;
        if (!request) {
            return;
        }
        this.pending = undefined;
        if (request === 'save') {
            this.enable();
            const link = document.createElement('a');
            link.download = 'studio-' + viewport.width + 'x' + viewport.height + '.png';
            link.href = viewport.toDataURL();
            link.click();
            return;
        }
        this.current.width = viewport.width;
        this.current.height = viewport.height;
        this.current.getContext('2d')!.drawImage(viewport, 0, 0);
        void this.compareFrames(request, this.revision);
    }

    private queue(request: File | 'save') {
        this.feedback.textContent = '';
        this.save.disabled = this.compare.disabled = true;
        this.pending = request;
    }

    private async compareFrames(file: File, revision: number) {
        let image: ImageBitmap | undefined;
        try {
            image = await createImageBitmap(file);
            if (revision !== this.revision) {
                return;
            }
            const { width, height } = this.current;
            if (image.width !== width || image.height !== height) {
                this.feedback.textContent = `Size mismatch. Choose a ${width} × ${height} PNG.`;
                return;
            }
            this.reference.width = width;
            this.reference.height = height;
            this.reference.getContext('2d')!.drawImage(image, 0, 0);
            const changed = computeDifference(readPixels(this.reference), readPixels(this.current));
            this.dialog.querySelector('#difference')!.textContent = changed.toLocaleString('en-US') +
                (changed === 1 ? ' pixel changed' : ' pixels changed');
            this.dialog.showModal();
        }
        catch {
            if (revision === this.revision) {
                this.feedback.textContent = 'Cannot read this file. Choose a PNG from Studio.';
            }
        }
        finally {
            image?.close();
            if (revision === this.revision) {
                if (!this.dialog.open) {
                    this.releaseFrames();
                }
                this.enable();
            }
        }
    }

    private releaseFrames() {
        this.current.width = this.reference.width = 0;
    }
}

function computeDifference(before: Uint32Array, after: Uint32Array) {
    let changed = 0;
    for (let i = 0; i < before.length; i++) {
        if (before[i] !== after[i]) {
            changed++;
        }
    }
    return changed;
}

function readPixels(frame: HTMLCanvasElement) {
    const pixels = frame.getContext('2d')!.getImageData(0, 0, frame.width, frame.height);
    return new Uint32Array(pixels.data.buffer);
}
