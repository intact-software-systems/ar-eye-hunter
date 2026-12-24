// A same-document fragment navigation starts with an empty history state.
// Keep the tab's latest room ID through that transition, never the invitation.
class GameNightNavigation {
    private readonly browser: Window;
    private current: { gameNight?: string; pausedGameNight?: string; };
    private tabOnly?: string;

    constructor(browser: Window) {
        this.browser = browser;
        this.current = browser.history.state ?? {};
    }

    get active() {
        return this.current.gameNight;
    }

    get paused() {
        return this.current.pausedGameNight;
    }

    takeInvitation() {
        if (!this.browser.location.hash.startsWith('#rallar-')) {
            return;
        }
        const link = this.browser.location.href;
        this.replace(this.current);
        return link;
    }

    activate(groupId: string) {
        this.replace({ gameNight: groupId });
    }

    keepInTab(groupId: string) {
        this.tabOnly = groupId;
    }

    forget(groupId: string) {
        if (this.tabOnly === groupId) {
            this.tabOnly = undefined;
        }
        if (this.active === groupId || this.paused === groupId) {
            this.replace({});
        }
    }

    returnToLibrary(keepPlace: boolean) {
        if (this.active) {
            this.replace(keepPlace && this.tabOnly === this.active ? { pausedGameNight: this.active } : {});
        }
        // A fresh page restores the stored friend login without ending either account.
        this.browser.location.reload();
    }

    private replace(destination: GameNightNavigation['current']) {
        this.browser.history.replaceState(destination, '', this.browser.location.pathname);
        this.current = destination;
    }
}

export const gameNightNavigation = new GameNightNavigation(window);
