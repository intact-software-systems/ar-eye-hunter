import { useState } from 'react';

import { downloadJson } from '../../library/download-json.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { createObject } from '../../world/fjord-world.ts';
import type { RoomSession } from '../room-session.ts';

export function RoomVersions({ room }: { room: RoomSession; }) {
    const [preview, select] = useState<{ revision: number; expected: number; }>();
    const [busy, setBusy] = useState(false);
    const [message, report] = useState('');
    const versions = room.versions;
    const current = room.head.revision;
    const selected = versions.find((entry) => entry.revision === preview?.revision);
    const world = selected?.world;
    const cells = world?.sketch.grid.filter(Boolean).length;
    async function restore() {
        if (!preview || busy) {
            return;
        }
        setBusy(true);
        try {
            const issue = await room.restoreVersion(preview.revision, preview.expected);
            report(issue ?? 'Restored as version ' + (preview.expected + 1) + '.');
            select(undefined);
        }
        catch {
            report('Restore could not be confirmed. Check the shared world before trying again.');
        }
        finally {
            setBusy(false);
        }
    }
    return (
        <details>
            <summary>Room versions</summary>
            <p>Version {current} · The last 16 versions stay here until the owner leaves.</p>
            {message && <p role="status">{message}</p>}
            {preview
                ? (
                    <>
                        {world && (
                            <>
                                <div className="row">
                                    <Thumbnail item={createObject(world, 'preview', { x: 0, z: 0 })} />
                                    {world.objects.slice(0, 4).map((item) => <Thumbnail key={item.id} item={item} />)}
                                </div>
                                <p>
                                    {world.name} · {world.terrain?.landscape ?? 'Cove'} · {world.objects.length}{' '}
                                    creations · {cells} painted {cells === 1 ? 'cell' : 'cells'}
                                </p>
                                <button
                                    onClick={() =>
                                        downloadJson(
                                            world.name + '-v' + preview.revision + '../.fjordfall.json',
                                            JSON.stringify(world)
                                        )}
                                >
                                    Export version {preview.revision}
                                </button>
                            </>
                        )}
                        {preview.expected !== current && !busy
                            ? <p role="alert">The room changed. Cancel and preview again.</p>
                            : (
                                <p>
                                    This replaces everyone’s work with a new version and resets shared undo. Finish
                                    workshops first.
                                </p>
                            )}
                        <button
                            disabled={busy || preview.expected !== current || room.offline || !world}
                            onClick={() => void restore()}
                        >
                            Restore version {preview.revision}
                        </button>
                        <button disabled={busy} onClick={() => select(undefined)}>Cancel restore</button>
                    </>
                )
                : versions.slice(1).map(({ revision }) => (
                    <button
                        key={revision}
                        onClick={() => {
                            select({ revision, expected: current });
                            report('');
                        }}
                    >
                        Preview version {revision}
                    </button>
                ))}
        </details>
    );
}
