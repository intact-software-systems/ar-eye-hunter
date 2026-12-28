import type { ReactNode } from 'react';

import type { GroundPoint } from '../fjord-world.ts';

interface PositionProps {
    readonly point: GroundPoint & { readonly turns: number; };
    readonly expanded: boolean;
    readonly toggle: () => void;
    readonly children: ReactNode;
    readonly label?: string;
}

export function PositionReadout({ point, expanded, toggle, children, label }: PositionProps) {
    const { x, z, turns } = point;
    const details = expanded && ` · ${Number(x.toFixed(2))}, ${Number(z.toFixed(2))} · ${turns * 90}°`;
    return (
        <>
            {label
                ? <output aria-label={label}>{children}{details}</output>
                : <strong>{children}{details}</strong>}
            <button aria-expanded={expanded} onClick={toggle}>Position</button>
        </>
    );
}
