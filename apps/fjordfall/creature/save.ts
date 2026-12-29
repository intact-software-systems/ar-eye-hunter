import { button, element } from './elements.ts';

export class SaveStatus {
    private readonly write: () => Promise<void>;
    private busy = false;
    private pending = false;
    private dirty = false;
    constructor(write: () => Promise<void>) {
        this.write = write;
        button('retry').onclick = () => this.request();
        window.addEventListener('beforeunload', (event) => {
            if (this.dirty) {
                event.preventDefault();
                event.returnValue = true;
            }
        });
    }

    async request() {
        this.pending = true;
        this.dirty = true;
        if (this.busy) {
            return;
        }
        this.busy = true;
        button('retry').hidden = true;
        element('saved').textContent = 'Saving…';
        try {
            while (this.pending) {
                this.pending = false;
                await this.write();
            }
            this.dirty = false;
            element('saved').textContent = 'Saved';
        }
        catch {
            element('saved').textContent = 'Unsaved';
            button('retry').hidden = false;
        }
        finally {
            this.busy = false;
        }
    }
}
