import { notifyListener } from '@shared-web/browser/messages/rallar-listener-delivery.ts';

import type { RallarBlackBoxTestState, RallarBlackBoxTestStateListener } from '../rallar-black-box-test-contracts.ts';

/** Tells every listener each state in order, also a state that a listener itself causes. */
export class RuntimeStateListeners {
    private readonly listeners = new Set<RallarBlackBoxTestStateListener>();
    private readonly pending: RallarBlackBoxTestState[] = [];
    private notifying = false;

    subscribe(listener: RallarBlackBoxTestStateListener, current: RallarBlackBoxTestState): () => void {
        this.listeners.add(listener);
        notifyListener(listener, current);
        return () => {
            this.listeners.delete(listener);
        };
    }

    notify(current: RallarBlackBoxTestState): void {
        this.pending.push(current);
        if (this.notifying) {
            return;
        }
        this.notifying = true;
        try {
            let state = this.pending.shift();
            while (state) {
                for (const listener of this.listeners) {
                    notifyListener(listener, state);
                }
                state = this.pending.shift();
            }
        }
        finally {
            this.notifying = false;
        }
    }
}
