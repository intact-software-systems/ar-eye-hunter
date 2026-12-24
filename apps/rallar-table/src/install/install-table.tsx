import {
    createContext,
    useContext,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import './install-table.css';

interface InstallPrompt extends Event {
    prompt(): Promise<void>;
}

interface InstallChoice {
    readonly install: (() => Promise<void>) | undefined;
}

const Installation = createContext<InstallChoice | undefined>(undefined);

export function TableInstallation({ children }: { readonly children: ReactNode; }) {
    const [installed, setInstalled] = useState(() =>
        window.matchMedia('(display-mode: standalone)').matches ||
        ('standalone' in navigator && navigator.standalone === true)
    );
    const [offer, setOffer] = useState<InstallPrompt>();
    useLayoutEffect(() => {
        function remember(event: Event) {
            if (isInstallPrompt(event)) {
                event.preventDefault();
                setOffer(event);
            }
        }
        function finish() {
            setInstalled(true);
        }
        window.addEventListener('beforeinstallprompt', remember);
        window.addEventListener('appinstalled', finish);
        return () => {
            window.removeEventListener('beforeinstallprompt', remember);
            window.removeEventListener('appinstalled', finish);
        };
    }, []);

    async function install() {
        setOffer(undefined);
        try {
            await offer?.prompt();
        }
        catch {
            // The browser can withdraw a one-use prompt. Show manual instructions instead.
        }
    }
    return <Installation value={installed ? undefined : { install: offer && install }}>{children}</Installation>;
}

export function InstallTable() {
    const choice = useContext(Installation);
    const dialog = useRef<HTMLDialogElement>(null);
    if (!choice) {
        return null;
    }
    return (
        <>
            <button type="button" onClick={() => dialog.current?.showModal()}>Install Rallar Table</button>
            <dialog ref={dialog} className="install-table" aria-labelledby="install-title">
                <span className="logo" aria-hidden="true" />
                <h2 id="install-title">Install Rallar Table</h2>
                {choice.install
                    ? <button type="button" className="primary" onClick={choice.install}>Install app</button>
                    : (
                        <p>
                            On iPhone, open Safari, tap Share and choose{' '}
                            <b>Add to Home Screen</b>. On other devices, look for <b>Install app</b>{' '}
                            in the browser menu.
                        </p>
                    )}
                <p>
                    Have an invitation? Open the installed app first. Choose <b>Scan QR code</b>{' '}
                    to scan or paste your invitation before joining.
                </p>
                <button type="button" onClick={() => dialog.current?.close()}>Continue in browser</button>
            </dialog>
        </>
    );
}

function isInstallPrompt(event: Event): event is InstallPrompt {
    return 'prompt' in event && typeof event.prompt === 'function';
}
