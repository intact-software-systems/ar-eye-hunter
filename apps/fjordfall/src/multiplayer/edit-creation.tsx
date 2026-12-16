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
    const owner = lease?.owner === room?.access.director ? 'Host' : 'Guest ' + lease?.owner.slice(-6);
    return (
        <>
            {lease && (
                <div className="row" role="status">
                    <strong>{lease.mine ? 'You' : owner} · editing</strong>
                    {preview && (
                        <>
                            <LivePreview pixels={preview.pixels} />
                            <span>Live preview · {preview.name} · {preview.depth} deep</span>
                        </>
                    )}
                </div>
            )}
            <button disabled={!!lease && !lease.mine} onClick={() => void studio.editCreation()}>Edit creation</button>
        </>
    );
}
