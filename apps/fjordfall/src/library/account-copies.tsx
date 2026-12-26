import { useEffect, useState } from 'react';

import type { CloudLibrary } from './cloud-library.ts';
import type { LibraryActions } from './collection/library-panel.tsx';
import { Preview } from './collection/portrait-card.tsx';
import { versionHeads, type LibraryVersion } from './library-version.ts';
import { versionHistory } from './version-history.ts';

export function AccountCopies(
    { cloud, versions, actions }: { cloud: CloudLibrary; versions: LibraryVersion[]; actions: LibraryActions; }
) {
    const { status, remote, code, choose, current, share, sync, busy } = useAccountCopies(cloud, versions);
    return (
        <>
            <p role="status">{status}</p>
            <fieldset disabled={busy}>
                <button onClick={() => void sync([])}>{remote ? 'Refresh account' : 'Enable sync'}</button>
                {current && (
                    <DeviceVersion
                        current={current}
                        versions={versions}
                        choose={choose}
                        share={() => void share(current)}
                        sync={remote
                            ? () => void sync([current])
                            : undefined}
                        code={code}
                    />
                )}
                {remote && <RemoteVersions versions={remote} actions={actions} />}
                <ReceiveCopy cloud={cloud} actions={actions} />
            </fieldset>
        </>
    );
}
function useAccountCopies(cloud: CloudLibrary, versions: LibraryVersion[]) {
    const [busy, setBusy] = useState(false);
    const [selected, select] = useState('');
    const [code, setCode] = useState('');
    const [remote, setRemote] = useState<LibraryVersion[]>();
    const [status, setStatus] = useState('Sync is off');
    const current = versions.find((entry) => entry.id === selected) ?? versionHeads(versions)[0];
    useEffect(() => {
        if (current) {
            select(current.id);
        }
    }, [current]);
    useEffect(() => () => {
        cloud.close();
    }, [cloud]);
    async function sync(entries: LibraryVersion[]) {
        cloud.enable();
        setBusy(true);
        setStatus('Sync pending…');
        const result = await cloud.sync(entries);
        setBusy(false);
        if (result.right) {
            setRemote(result.right);
            setStatus(entries.length ? 'Synced' : 'Account refreshed');
        }
        else {
            setStatus(result.left!);
        }
    }
    async function share(entry: LibraryVersion) {
        setBusy(true);
        setStatus('Sharing…');
        setCode('');
        const result = await cloud.share(entry);
        setBusy(false);
        if (result.right) {
            setCode(result.right);
            setStatus('Send this code only to friends. Anyone with it can keep a copy.');
        }
        else {
            setStatus(result.left!);
        }
    }

    function choose(id: string) {
        select(id);
        setCode('');
        setStatus(remote ? 'Choose a version to sync.' : 'Sync is off');
    }
    return { status, remote, code, choose, current, share, sync, busy };
}
interface DeviceVersionProps {
    readonly versions: LibraryVersion[];
    readonly current: LibraryVersion;
    readonly choose: (id: string) => void;
    readonly share: () => void;
    readonly sync: (() => void) | undefined;
    readonly code: string;
}
function DeviceVersion({ current, versions, choose, share, sync, code }: DeviceVersionProps) {
    return (
        <>
            <label>
                Device version<select value={current.id} onChange={(event) => choose(event.target.value)}>
                    {versions.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                            {entry.folder} · {entry.world.name} · {entry.id.slice(0, 6)}
                        </option>
                    ))}
                </select>
            </label>
            <Preview entry={current} />
            {sync && <button onClick={sync}>Sync this version</button>}
            <button onClick={share}>Share privately</button>
            {code && (
                <label>
                    Your private code<input readOnly value={code} onFocus={(event) => event.target.select()} />
                </label>
            )}
        </>
    );
}
function RemoteVersions({ versions, actions }: { versions: LibraryVersion[]; actions: LibraryActions; }) {
    if (!versions.length) {
        return <p>Account is empty</p>;
    }
    return (
        <section>
            <strong>Account library</strong>
            {versionHeads(versions).map((head) => (
                <RemoteHistory key={head.id} head={head} versions={versions} actions={actions} />
            ))}
        </section>
    );
}
function RemoteHistory(
    { head, versions, actions }: { head: LibraryVersion; versions: LibraryVersion[]; actions: LibraryActions; }
) {
    const [id, select] = useState(head.id);
    const history = versionHistory(head, versions);
    const entry = history.find((version) => version.id === id) ?? head;
    const fork = head.parent && versions.some((other) => other.id !== head.id && other.parent === head.parent);
    return (
        <article>
            <span>{entry.folder}</span>
            {fork && <span>Separate copy · {head.id.slice(0, 6)}</span>}
            <Preview entry={entry} />
            {history.length > 1 && (
                <select
                    aria-label="Account version"
                    value={entry.id}
                    onChange={(event) => select(event.target.value)}
                >
                    {history.map((item, index) => (
                        <option key={item.id} value={item.id}>{history.length - index} · {item.world.name}</option>
                    ))}
                </select>
            )}
            <button onClick={() => void actions.save({ ...entry, parent: entry.id })}>Copy to device</button>
        </article>
    );
}
function ReceiveCopy({ cloud, actions }: { cloud: CloudLibrary; actions: LibraryActions; }) {
    const [code, setCode] = useState('');
    const [preview, setPreview] = useState<LibraryVersion>();
    const [notice, message] = useState('');
    const [busy, setBusy] = useState(false);
    async function read() {
        setBusy(true);
        const result = await cloud.preview(code.trim());
        setPreview(result.right);
        message(result.left ?? '');
        setBusy(false);
    }
    return (
        <>
            <label>
                Received code<input
                    disabled={busy}
                    autoComplete="off"
                    value={code}
                    onChange={(event) => {
                        setCode(event.target.value);
                        setPreview(undefined);
                        message('');
                    }}
                />
            </label>
            <button disabled={busy || !code.trim()} onClick={read}>Preview copy</button>
            {notice && <p role="alert">{notice}</p>}
            {preview && (
                <article>
                    <Preview entry={preview} />
                    <button
                        onClick={() => {
                            void actions.save({ ...preview, parent: '' });
                            setPreview(undefined);
                            setCode('');
                        }}
                    >
                        Keep a copy
                    </button>
                </article>
            )}
        </>
    );
}
