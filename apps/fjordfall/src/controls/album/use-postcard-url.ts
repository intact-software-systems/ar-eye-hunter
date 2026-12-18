import { useLayoutEffect, useState } from 'react';

import type { Postcard } from './device-album.ts';

export function usePostcardUrl(card: Postcard) {
    const [url, setUrl] = useState<string>();
    useLayoutEffect(() => {
        const source = URL.createObjectURL(new Blob([card.png], { type: 'image/png' }));
        setUrl(source);
        return () => URL.revokeObjectURL(source);
    }, [card]);
    return url;
}
