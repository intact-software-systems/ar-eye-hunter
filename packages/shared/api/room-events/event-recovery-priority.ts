export interface EventRecoveryPriority {
    readonly opened: 'replacement' | 'deputy' | 'staff' | null;
    readonly nextTierAt: number | null;
}

interface RecoveryTiming extends EventRecoveryPriority {
    readonly absentSince: number;
    readonly graceMs: number;
    readonly tierWindowMs: number;
}

interface PresentSuccessors {
    readonly replacement: boolean;
    readonly deputy: boolean;
}

/** Keep the furthest tier reached during this absence, including when a deadline worker wakes late. */
export function eventRecoveryPriority(loss: RecoveryTiming, present: PresentSuccessors, now: number): EventRecoveryPriority {
    const graceEnd = loss.absentSince + loss.graceMs;
    if (loss.opened === 'staff') return { opened: 'staff', nextTierAt: null };
    if (loss.opened === null && now < graceEnd) return { opened: null, nextTierAt: graceEnd };
    if (loss.opened === 'deputy') {
        if (loss.nextTierAt === null) throw new TypeError('The deputy claim window requires an end time.');
        return present.deputy && now < loss.nextTierAt
            ? { opened: 'deputy', nextTierAt: loss.nextTierAt }
            : { opened: 'staff', nextTierAt: null };
    }

    let deputyStart = graceEnd;
    if (loss.opened === 'replacement' || present.replacement) {
        const replacementEnd = loss.opened === 'replacement' ? loss.nextTierAt : graceEnd + loss.tierWindowMs;
        if (replacementEnd === null) throw new TypeError('The replacement claim window requires an end time.');
        if (present.replacement && now < replacementEnd) return { opened: 'replacement', nextTierAt: replacementEnd };
        deputyStart = Math.min(now, replacementEnd);
    }
    const deputyEnd = deputyStart + loss.tierWindowMs;
    return present.deputy && now < deputyEnd
        ? { opened: 'deputy', nextTierAt: deputyEnd }
        : { opened: 'staff', nextTierAt: null };
}
