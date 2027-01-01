import type { CheerKind } from './cheer-feed.ts';

const OUTLINES: Readonly<Record<CheerKind, string>> = {
    clap:
        'M7 12V6.5a1.5 1.5 0 0 1 3 0V11V4.5a1.5 1.5 0 0 1 3 0V11V6a1.5 1.5 0 0 1 3 0v6V9a1.5 1.5 0 0 1 3 0v5a7 7 0 0 ' +
        '1-7 7h-.5a7 7 0 0 1-5.5-3L3.6 14a1.5 1.5 0 0 1 2.4-1.7z',
    heart: 'M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.2a4.2 4.2 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z',
    star: 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1.1 5.9-5.3-2.9-5.3 2.9 1.1-5.9L3.5 9.7l5.9-.8z'
};

export function CheerIcon({ kind }: { readonly kind: CheerKind; }) {
    return (
        <svg className="cheer-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d={OUTLINES[kind]} />
        </svg>
    );
}
