import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { LibraryVersion } from '../library-version.ts';
import { DeviceTransfer, type TransferView } from './device-transfer.ts';
import { libraryBackup } from './library-backup.ts';

interface TransferProps {
    readonly versions: readonly LibraryVersion[];
    readonly backup: () => void;
    readonly receive: (file: File) => void;
    readonly cancel: () => void;
}

type PairingChoice = { selection: string; } | { code: string; };

interface PairingProps {
    readonly versions: readonly LibraryVersion[];
    readonly start: (choice: PairingChoice) => void;
}

interface CodeProps {
    readonly code: string;
    readonly sending: boolean;
    readonly send: (reply: string) => void;
}

export function TransferPanel({ versions, receive, cancel, backup }: TransferProps) {
    const [summary, describe] = useState('');
    const [view, publish] = useState<TransferView>();
    const transfer = useRef<DeviceTransfer | undefined>(undefined);
    useLayoutEffect(() => () => transfer.current?.close(), []);

    function start(choice: PairingChoice) {
        try {
            const peer = new DeviceTransfer(publish, receive);
            transfer.current = peer;
            publish({ notice: 'Preparing a private connection…' });
            if ('code' in choice) {
                void peer.start(choice);
                return;
            }
            const all = choice.selection === '*';
            const chosen = all ? versions : versions.filter((entry) => entry.id === choice.selection);
            const file = libraryBackup(chosen);
            if (!file.right) {
                peer.close();
                publish({ notice: file.left!, ended: true });
                return;
            }
            describe(
                all
                    ? `Sending all ${versions.length} versions, including history.`
                    : `Sending one ${chosen[0].kind.toLowerCase()} from ${chosen[0].folder} / ${chosen[0].world.name}.`
            );
            void peer.start({ backup: file.right });
        }
        catch {
            transfer.current?.close();
            publish({ notice: 'Cannot pair here. Use a backup file instead.', ended: true });
        }
    }

    return (
        <section className="library-files" aria-label="Transfer between devices">
            <h3>Transfer between devices</h3>
            <p>Use the same Wi-Fi. Exchange codes only with someone you trust. Codes expire after five minutes.</p>
            {!view && <Pairing versions={versions} start={start} />}
            {view && <p role="status">{view.notice}</p>}
            {view?.sending && <strong>{summary}</strong>}
            {view?.code && (
                <TransferCode
                    code={view.code}
                    sending={!!view.sending}
                    send={(reply) => void transfer.current?.send(reply)}
                />
            )}
            {view?.ended && versions.length > 0 && <button onClick={backup}>Back up library</button>}
            <button onClick={cancel}>{view?.ended ? 'Close transfer' : 'Cancel transfer'}</button>
        </section>
    );
}

function Pairing({ versions, start }: PairingProps) {
    const [sending, send] = useState(versions.length > 0);
    const [selection, select] = useState('');
    const [code, edit] = useState('');
    const selected = selection || versions[0]?.id;
    return (
        <>
            <div className="row" role="group" aria-label="Transfer direction">
                <button aria-pressed={sending} disabled={!versions.length} onClick={() => send(true)}>Send</button>
                <button aria-pressed={!sending} onClick={() => send(false)}>Receive</button>
            </div>
            {sending
                ? (
                    <>
                        <label>
                            Send a copy<select
                                autoFocus
                                value={selected}
                                onChange={(event) => select(event.target.value)}
                            >
                                {versions.map((version, index) => (
                                    <option key={version.id} value={version.id}>
                                        {index + 1}. {version.folder} / {version.world.name} · {version.kind}{' '}
                                        {version.description}
                                    </option>
                                ))}
                                <option value="*">Entire library with history</option>
                            </select>
                        </label>
                        <button onClick={() => start({ selection: selected })}>Make pairing code</button>
                    </>
                )
                : (
                    <>
                        <label>
                            Paste pairing code<input
                                autoFocus={!versions.length}
                                maxLength={24000}
                                autoComplete="off"
                                value={code}
                                onChange={(event) => edit(event.target.value)}
                            />
                        </label>
                        <button disabled={!code.trim()} onClick={() => start({ code: code.trim() })}>
                            Make reply code
                        </button>
                    </>
                )}
        </>
    );
}

function TransferCode({ code, sending, send }: CodeProps) {
    const [reply, edit] = useState('');
    const [manual, setManual] = useState(false);
    async function copy() {
        try {
            await navigator.clipboard.writeText(code);
        }
        catch {
            setManual(true);
        }
    }
    return (
        <>
            <label>
                {sending ? 'Your pairing code' : 'Your reply code'}
                <input readOnly onFocus={(event) => event.target.select()} value={code} />
            </label>
            <button onClick={copy}>Copy code</button>
            {manual && <p role="alert">Select the code above and copy it manually.</p>}
            {sending && (
                <>
                    <label>
                        Paste reply code<input
                            autoComplete="off"
                            maxLength={24000}
                            value={reply}
                            onChange={(event) => edit(event.target.value)}
                        />
                    </label>
                    <button disabled={!reply.trim()} onClick={() => send(reply.trim())}>Send now</button>
                </>
            )}
        </>
    );
}
