import { createContext } from 'react';

export const LocalPath = createContext<LocalNavigation | undefined>(undefined);

const depth = { library: 0, opponent: 1, setup: 2, playing: 3, result: 3 } as const;
type Screen = keyof typeof depth;
type Overlay = 'help' | 'resign' | 'leave';

export interface LocalEntry {
    readonly screen: Screen;
    readonly overlay?: Overlay;
}

function historyPosition(entry: LocalEntry) {
    return depth[entry.screen] + Number(!!entry.overlay);
}

function warnBeforeReload(event: BeforeUnloadEvent) {
    event.preventDefault();
    event.returnValue = true;
}

export class LocalNavigation {
    private readonly browser: Window;
    private readonly publish: (entry: LocalEntry) => void;
    private entry: LocalEntry = { screen: 'library' };
    private restore: 'prompt' | 'stay' | undefined;
    private destination: 'library' | 'setup' = 'setup';
    private departing = false;
    private returning = false;
    private forwardLimit: number = depth.library;

    constructor(browser: Window, publish: (entry: LocalEntry) => void) {
        this.browser = browser;
        this.publish = publish;
    }

    get screen() {
        return this.entry.screen;
    }

    get overlay() {
        return this.entry.overlay;
    }

    listen() {
        this.entry = { screen: 'library' };
        this.publish(this.entry);
        const history = this.browser.history;
        const previous = history.state?.tableLocal;
        this.browser.addEventListener('popstate', this.traverse);
        if (previous && Object.hasOwn(depth, previous.screen) && previous.screen !== 'library') {
            // A reload lost the in-memory selection. Return to the original library entry.
            history.go(-historyPosition(previous));
        }
        else {
            this.write(this.entry, true);
        }
        return () => {
            this.browser.removeEventListener('popstate', this.traverse);
            this.browser.removeEventListener('hashchange', this.leaveFragment);
            this.browser.removeEventListener('beforeunload', warnBeforeReload);
        };
    }

    choose() {
        this.write({ screen: 'opponent' });
    }

    setup = () => {
        this.write({ screen: 'setup' }, this.overlay === 'help');
    };

    startComputer() {
        this.forwardLimit = depth.opponent;
        if (this.overlay === 'help') {
            this.back();
        }
    }

    start = () => {
        this.write({ screen: 'playing' });
    };

    finish = () => {
        if (this.screen === 'playing') {
            this.write({ screen: 'result' }, true);
        }
    };

    rematch = () => {
        this.write({ screen: 'playing' }, true);
    };

    show(overlay: Overlay) {
        this.write({ screen: this.screen, overlay });
    }

    back = () => {
        if (this.restore || this.departing) {
            return;
        }
        if (this.screen === 'playing' && !this.overlay) {
            this.destination = 'setup';
            this.show('leave');
            return;
        }
        this.browser.history.back();
    };

    library = () => {
        if (this.restore || this.departing) {
            return;
        }
        if (this.screen === 'playing') {
            this.destination = 'library';
            this.show('leave');
            return;
        }
        this.browser.history.go(-historyPosition(this.entry));
    };

    leave = () => {
        if (!this.departing && this.overlay === 'leave') {
            this.departing = true;
            this.browser.removeEventListener('hashchange', this.leaveFragment);
            if (!this.returning) {
                this.browser.history.go(depth[this.destination] - 4);
            }
        }
    };

    private traverse = (event: PopStateEvent) => {
        this.returning = false;
        if (this.departing) {
            // The departure moves on from here. A second return would overshoot its destination.
            this.browser.removeEventListener('hashchange', this.leaveFragment);
        }
        const target: LocalEntry = event.state?.tableLocal;
        if (!target || !Object.hasOwn(depth, target.screen)) {
            this.returnToLocalPath();
            return;
        }
        const position = historyPosition(target);
        if (
            this.screen === 'playing' && !this.overlay && !this.departing && position === depth.setup && !this.restore
        ) {
            // Restore the round slot synchronously so a second Back dismisses only the prompt.
            this.write({ screen: 'playing' });
            this.destination = 'setup';
            this.show('leave');
            return;
        }
        if (this.restore && position === depth.playing) {
            const prompt = this.restore === 'prompt';
            this.restore = undefined;
            if (prompt) {
                this.show('leave');
                return;
            }
        }
        if (this.screen === 'playing' && !this.departing && position < depth.playing) {
            // Keep the match mounted. Consume the return traversal before opening a dialog.
            this.restore = this.restore || this.overlay ? 'stay' : 'prompt';
            this.destination = 'setup';
            this.browser.history.go(depth.playing - position);
            return;
        }
        if (this.departing && position !== depth[this.destination]) {
            // A fragment shifted the starting point. Only the chosen destination ends a departure.
            this.browser.history.go(depth[this.destination] - position);
            return;
        }
        if (this.departing || (this.screen === 'result' && position < depth.result)) {
            this.forwardLimit = depth.setup;
            this.departing = false;
        }
        if (this.overlay === 'resign' && target.overlay === 'resign') {
            // Returning from an ignored fragment keeps the already-open prompt.
            return;
        }
        if (position > this.forwardLimit) {
            // Forward can only restore entries backed by the current in-memory selection.
            this.browser.history.go(this.forwardLimit - position);
            return;
        }
        this.display(target);
    };

    /** Fragments add a history stop outside the local path, even after their URL is scrubbed. */
    private returnToLocalPath() {
        if (this.browser.location.hash) {
            // Alerts are read from the address at hashchange. Returning before then would lose them.
            this.browser.addEventListener('hashchange', this.leaveFragment, { once: true });
        }
        else {
            this.leaveFragment();
        }
    }

    private leaveFragment = () => {
        if (this.screen !== 'library') {
            this.returning = true;
            this.browser.history.back();
        }
    };

    private write(entry: LocalEntry, replace = false) {
        const history = this.browser.history;
        const state = { ...history.state, tableLocal: entry };
        // Without a fragment of its own, a local entry differs from every fragment, so hashchange always follows.
        const { pathname, search } = this.browser.location;
        if (replace) {
            history.replaceState(state, '', pathname + search);
        }
        else {
            history.pushState(state, '', pathname + search);
        }
        // A resignation belongs to the player who opened it. Forward cannot renew that intent.
        this.forwardLimit = entry.overlay === 'resign' ? depth[entry.screen] : historyPosition(entry);
        this.display(entry);
    }

    private display(entry: LocalEntry) {
        if (entry.screen === 'playing') {
            this.browser.addEventListener('beforeunload', warnBeforeReload);
        }
        else {
            this.browser.removeEventListener('beforeunload', warnBeforeReload);
        }
        this.entry = entry;
        this.publish(entry);
    }
}
