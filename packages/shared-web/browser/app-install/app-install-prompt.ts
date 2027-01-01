/** Chromium's request to install the page. Safari and Firefox send none, and TypeScript's DOM library declares none. */
interface InstallPromptEvent extends Event {
    prompt(): Promise<{ readonly outcome: 'accepted' | 'dismissed'; }>;
}

let waiting: InstallPromptEvent | undefined;
let installed = false;

/** Keeps the browser's request for the player's own choice. A page calls it as it starts, because the request is sent once. */
export function keepAppInstallPrompt(): void {
    window.addEventListener('beforeinstallprompt', (event) => {
        if (isInstallPromptEvent(event)) {
            event.preventDefault();
            waiting = event;
        }
    });
    window.addEventListener('appinstalled', () => {
        installed = true;
    });
}

export function canPromptAppInstall(): boolean {
    return waiting !== undefined;
}

/** Shows the browser's own question and answers once the player has. False when the browser no longer shows it. */
export async function promptAppInstall(): Promise<boolean> {
    const prompt = waiting;
    waiting = undefined;
    try {
        await prompt?.prompt();
        return prompt !== undefined;
    }
    catch {
        return false;
    }
}

/** The page runs as an installed app, or became one during this visit. */
export function isAppInstalled(): boolean {
    return installed || isStandalone();
}

/** The page has a window of its own, without the browser's address bar. iPhones say so only in their own property. */
export function isStandalone(): boolean {
    return window.matchMedia('(display-mode: standalone)').matches ||
        ('standalone' in navigator && navigator.standalone === true);
}

function isInstallPromptEvent(event: Event): event is InstallPromptEvent {
    return 'prompt' in event && typeof event.prompt === 'function';
}
