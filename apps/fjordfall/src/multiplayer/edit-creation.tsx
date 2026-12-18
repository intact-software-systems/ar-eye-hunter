import { useEffect, useRef } from 'react';

import type { Studio } from '../world/studio.ts';

function LivePreview({ pixels }: { pixels: string; }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const context = ref.current?.getContext('2d');
        if (!context) {
            return;
        }
        context.clearRect(0, 0, 16, 16);
        for (let index = 0; index < 256; index++) {
            const color = pixels.slice(index * 6, index * 6 + 6);
            if (color === '000000') {
                continue;
            }
            context.fillStyle = '#' + color;
            context.fillRect(index % 16, Math.floor(index / 16), 1, 1);
        }
    }, [pixels]);
    return (
        <canvas
            ref={ref}
            width={16}
            height={16}
            style={{ width: 72, height: 72, imageRendering: 'pixelated' }}
            aria-label="Draft thumbnail"
        />
    );
}
export function EditCreation({ studio, id }: { studio: Studio; id: string; }) {
    const room = studio.room;
    const lease = room?.leases.list.find((entry) => entry.object === id);
    const preview = lease?.preview;
    const reviewing = lease?.mine
        ? room?.edits.waitingForOwner
        : room?.reviews.pending.some(({ item }) => item.id === id);
    const owner = lease?.owner === room?.access.director ? 'Host' : 'Guest ' + lease?.owner.slice(-6);
    return (
        <>
            {lease && (
                <div className="row" role="status">
                    {reviewing
                        ? <strong>Submitted for owner review · Shared version {room?.head.revision} unchanged</strong>
                        : <strong>{lease.mine ? 'You' : owner} · editing</strong>}
                    {preview && (
                        <>
                            <LivePreview pixels={preview.pixels} />
                            <span>Live preview · {preview.name} · {preview.depth} deep</span>
                        </>
                    )}
                </div>
            )}
            <button disabled={!!lease && (!lease.mine || reviewing)} onClick={() => void studio.editCreation()}>
                Edit creation
            </button>
        </>
    );
}

export function DraftAudience({ studio }: { studio: Studio; }) {
    const room = studio.room;
    if (!room) {
        return null;
    }
    const { editing } = studio.snapshot();
    const text = room.offline
        ? 'Offline · Draft changes stay here.'
        : !editing
        ? 'Private 3D draft. Drawing and placement are live.'
        : !room.leases.token(editing.id)
        ? 'Editing access expired. Save as new or cancel.'
        : 'The room sees a live preview. Apply to submit. The world changes on acceptance.';
    return <small className="draft-audience">{text}</small>;
}
