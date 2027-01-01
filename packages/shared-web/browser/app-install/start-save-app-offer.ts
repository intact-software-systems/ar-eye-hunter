import {
    canPromptAppInstall,
    isAppInstalled,
    keepAppInstallPrompt,
    promptAppInstall
} from './app-install-prompt.ts';

interface OfferText {
    readonly app: string;
    readonly without: string;
    readonly note: string;
}

/** Each page calls it as it starts: the browser sends its request to install the page once, long before the offer. */
export function startSaveAppOffer(): void {
    keepAppInstallPrompt();
    customElements.define('save-app-offer', SaveAppOffer);
}

/**
 * `<save-app-offer>`: a button that opens the offer to save the game as an app, and nothing in a game that already is
 * one. An element serves the games with React and those without. Its attributes are texts of the game's own source:
 *
 * - `app`: the game's name;
 * - `without`: what an app saved from Safari lacks, because Safari gives it a storage of its own;
 * - `note`: a further sentence, when the game needs one.
 */
class SaveAppOffer extends HTMLElement {
    private connection = new AbortController();

    connectedCallback(): void {
        if (isAppInstalled()) {
            return;
        }
        this.connection = new AbortController();
        const { signal } = this.connection;
        this.innerHTML = toOfferMarkup({
            app: this.getAttribute('app') ?? '',
            without: this.getAttribute('without') ?? '',
            note: this.getAttribute('note') ?? ''
        });
        const dialog = this.querySelector('dialog')!;
        const install = dialog.querySelector<HTMLButtonElement>('.primary')!;
        const steps = dialog.querySelector<HTMLElement>('.save-app-steps')!;
        const showWay = () => {
            install.hidden = !canPromptAppInstall();
            steps.hidden = !install.hidden;
        };

        this.querySelector('button')!.addEventListener('click', () => {
            showWay();
            dialog.showModal();
        });
        install.addEventListener('click', async () => {
            if (await promptAppInstall()) {
                dialog.close();
            }
            showWay();
        });
        dialog.querySelector('button:last-child')!.addEventListener('click', () => dialog.close());
        window.addEventListener('appinstalled', () => this.replaceChildren(), { signal });
        closeOnceHidden(dialog, signal);
    }

    disconnectedCallback(): void {
        this.connection.abort();
        this.replaceChildren();
    }
}

/** An end screen that gives way to the next round hides an open dialog, which would still block the page. */
function closeOnceHidden(dialog: HTMLDialogElement, signal: AbortSignal): void {
    const observer = new ResizeObserver(() => {
        if (!dialog.checkVisibility()) {
            dialog.close();
        }
    });
    observer.observe(dialog);
    signal.addEventListener('abort', () => observer.disconnect());
}

function toOfferMarkup({ app, without, note }: OfferText): string {
    return `<button type="button">Save as an app</button>
        <dialog aria-labelledby="save-app-title">
            <h2 id="save-app-title">Save ${app} as an app</h2>
            <button type="button" class="primary">Install app</button>
            <div class="save-app-steps">
                <p>On iPhone, open Safari, tap Share and choose <b>Add to Home Screen</b>. On other devices, look for
                    <b>Install app</b> in the browser menu.</p>
                <p>An app saved from Safari starts fresh, without ${without}.</p>
            </div>
            ${note && `<p>${note}</p>`}
            <button type="button">Continue in browser</button>
        </dialog>`;
}
