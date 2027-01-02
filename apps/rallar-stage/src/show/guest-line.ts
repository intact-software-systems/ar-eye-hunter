import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';

import { decodeStageLine, type GuestScene, type StageLine } from './scene.ts';
import type { ShowState } from './show-state.ts';

/** What the guest on stage sends to everyone. It names no sender: every page goes by the one that the platform names. */
export interface GuestLine {
    readonly turnId: number;
    readonly line: StageLine;
}

export function decodeGuestLine(payload: ApiJsonValue): GuestLine | undefined {
    if (!isApiJsonObject(payload) || !hasExactKeys(payload, ['turnId', 'line'])) {
        return undefined;
    }
    const { turnId } = payload;
    const line = decodeStageLine(payload.line);
    return typeof turnId === 'number' && line ? { turnId, line } : undefined;
}

export function isNewerLine(line: StageLine, scene: GuestScene): boolean {
    return scene.line === null || line.order > scene.line.order;
}

/** Of the same revision, which only the host's page raises. */
export function toShowWithLine(show: ShowState, { line }: GuestLine): ShowState {
    return show.scene.kind === 'guest' ? { ...show, scene: { ...show.scene, line } } : show;
}

/** The host's state can be from before a line that came straight from the guest, and that line then stays. */
export function keepNewerLine(received: ShowState, shown: ShowState | undefined): ShowState {
    const { scene } = received;
    const earlier = shown?.scene;
    return scene.kind === 'guest' && earlier?.kind === 'guest' && earlier.turnId === scene.turnId &&
            earlier.line && isNewerLine(earlier.line, scene)
        ? { ...received, scene: { ...scene, line: earlier.line } }
        : received;
}
