import { useEffect, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';

export const backdrops = { Dawn: '#ffc59d', Sea: '#72cedd', Dusk: '#5a5286' };

export interface PortraitChoice {
    readonly angle: number;
    readonly background: keyof typeof backdrops;
    readonly light: 'Day' | 'Night';
}

interface Portrait extends PortraitChoice {
    readonly image: string;
}

function openPortraits() {
    return rallar.data.open<Portrait>('portraits', {
        dbName: 'fjordfall-portraits',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
}

async function readPortrait(id: string) {
    const store = await openPortraits();
    try {
        return await store.get(id);
    }
    finally {
        await store.close();
    }
}

export function usePortrait(id: string | undefined) {
    const [loaded, show] = useState<{ id: string; portrait: Portrait | undefined; }>();
    useEffect(() => {
        if (!id) {
            return;
        }
        let current = true;
        void readPortrait(id).then((saved) => {
            if (current) {
                const valid = saved && Number.isInteger(saved.angle) && saved.angle >= 0 && saved.angle < 360 &&
                    (saved.light === 'Day' || saved.light === 'Night') && Object.hasOwn(backdrops, saved.background) &&
                    typeof saved.image === 'string' && saved.image.startsWith('data:image/png;base64,');
                show({ id, portrait: valid ? saved : undefined });
            }
        }).catch(() => {
            if (current) {
                show({ id, portrait: undefined });
            }
        });
        return () => {
            current = false;
        };
    }, [id]);
    async function save(choice: PortraitChoice, frame: HTMLCanvasElement) {
        if (!id) {
            return false;
        }
        const miniature = document.createElement('canvas');
        const scale = 176 / Math.max(frame.width, frame.height);
        miniature.width = Math.max(1, Math.round(scale * frame.width));
        miniature.height = Math.max(1, Math.round(scale * frame.height));
        const context = miniature.getContext('2d');
        if (!context) {
            return false;
        }
        context.drawImage(frame, 0, 0, miniature.width, miniature.height);
        const picture = { ...choice, image: miniature.toDataURL() };
        const store = await openPortraits();
        try {
            await store.set(id, picture);
            show({ id, portrait: picture });
            return true;
        }
        finally {
            await store.close();
        }
    }
    return { portrait: loaded && loaded.id === id ? loaded.portrait : undefined, loading: loaded?.id !== id, save };
}
