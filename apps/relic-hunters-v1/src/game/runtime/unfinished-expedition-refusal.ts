import type { RelicPublicSnapshot } from '@relic-hunters/mod.ts';

/** The button that takes an unfinished hunter out. A tournament match shows no Leave expedition (TN5). */
export function toRelicLeaveControl(snapshot: RelicPublicSnapshot | undefined): 'Leave room' | 'Leave expedition' {
    return snapshot?.tournament ? 'Leave room' : 'Leave expedition';
}

export function toUnfinishedExpeditionRefusal(snapshot: RelicPublicSnapshot | undefined): string {
    return `Use ${toRelicLeaveControl(snapshot)} before entering or watching another expedition.`;
}
