import { useEffect, useRef, useState } from 'react';

import type { LibraryVersion } from '../library-version.ts';
import { DeviceTransfer, type TransferView } from './device-transfer.ts';
import { libraryBackup } from './library-backup.ts';

export function TransferPanel(
    { versions, receive }: { versions: readonly LibraryVersion[]; receive: (file: File) => void; }
) {
    const [open, show] = useState(false);
    const [selection, select] = useState('');
    const [input, edit] = useState('');
    const [summary, describe] = useState('');
    const panel = useRef<HTMLElement>(null);
    const [view, publish] = useState<TransferView>();
    const transfer = useRef<DeviceTransfer | undefined>(undefined);
    useEffect(() => {
        if (!open) {
            return;
        }
        const library = panel.current?.closest('details');
        const dialog = panel.current?.closest('dialog');
        function toggle() {
            if (!library?.open) {
                cancel();
            }
        }
        library?.addEventListener('toggle', toggle);
        dialog?.addEventListener('close', cancel);
        return () => {
            library?.removeEventListener('toggle', toggle);
            dialog?.removeEventListener('close', cancel);
            transfer.current?.close();
        };
    }, [open]);
    function cancel() {
        transfer.current?.close();
        transfer.current = undefined;
        edit('');
        select('');
        describe('');
        publish(undefined);
        show(false);
    }
    function start(send: boolean) {
        try {
            const peer = new DeviceTransfer(publish, receive);
            transfer.current = peer;
            publish({ notice: 'Preparing a private connection…' });
            if (!send) {
                void peer.start({ code: input.trim() });
                return;
            }
            const id = selection || versions[0]?.id;
            const chosen = id === '*' ? versions : versions.filter((entry) => entry.id === id);
            const file = libraryBackup(chosen);
            if (!file.right) {
                peer.close();
                publish({ notice: file.left!, ended: true });
                return;
            }
            edit('');
            describe(
                id === '*'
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
    if (!open) {
        return <button onClick={() => show(true)}>Transfer between devices</button>;
    }
    return (
        <section ref={panel} aria-label="Transfer between devices">
            <h3>Transfer between devices</h3>
            <p>Use the same Wi-Fi. Exchange codes only with someone you trust. Codes expire after five minutes.</p>
            {!view && (
                <>
                    {versions.length > 0 && (
                        <>
                            <label>
                                Send a copy<select
                                    value={selection || versions[0]?.id}
                                    onChange={(event) => select(event.target.value)}
                                >
                                    {versions.map((v, index) => (
                                        <option key={v.id} value={v.id}>
                                            {index + 1}. {v.folder} / {v.world.name} · {v.kind} {v.description}
                                        </option>
                                    ))}
                                    <option value="*">Entire library with history</option>
                                </select>
                            </label>
                            <button onClick={() => start(true)}>Make pairing code</button>
                        </>
                    )}
                    <label>
                        Paste pairing code<input
                            maxLength={24000}
                            autoComplete="off"
                            value={input}
                            onChange={(event) => edit(event.target.value)}
                        />
                    </label>
                    <button disabled={!input.trim()} onClick={() => start(false)}>Make reply code</button>
                </>
            )}
            {view && <p role="status">{view.notice}</p>}
            {view?.sending && <strong>{summary}</strong>}
            {view?.code && (
                <>
                    <label>
                        {view.sending ? 'Your pairing code' : 'Your reply code'}
                        <input readOnly onFocus={(event) => event.target.select()} value={view.code} />
                    </label>
                    <button
                        onClick={async () => {
                            try {
                                await navigator.clipboard.writeText(view.code!);
                            }
                            catch {
                                if (transfer.current) {
                                    publish((current) =>
                                        current === view
                                            ? { ...view, notice: 'Select the code above and copy it manually.' }
                                            : current
                                    );
                                }
                            }
                        }}
                    >
                        Copy code
                    </button>
                    {view.sending && (
                        <>
                            <label>
                                Paste reply code<input
                                    autoComplete="off"
                                    maxLength={24000}
                                    value={input}
                                    onChange={(event) => edit(event.target.value)}
                                />
                            </label>
                            <button disabled={!input.trim()} onClick={() => void transfer.current?.send(input.trim())}>
                                Send now
                            </button>
                        </>
                    )}
                </>
            )}
            <button onClick={cancel}>{view?.ended ? 'Close transfer' : 'Cancel transfer'}</button>
        </section>
    );
}
