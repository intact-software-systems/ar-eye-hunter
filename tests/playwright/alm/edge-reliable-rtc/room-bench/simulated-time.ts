import type { SimulatedGlobal } from './simulated-realm.ts';

/** A clock that code reads in place of the machine's, in ms since 1970. */
interface EpochClock {
    nowMs(): number;
}

export function createSimulatedDate(clock: EpochClock): DateConstructor {
    return class extends Date {
        constructor(...values: [] | [number | string | Date]) {
            super(...(values.length === 0 ? [clock.nowMs()] : values) as [number]);
        }

        static override now(): number {
            return Math.floor(clock.nowMs());
        }

        /** A date the database read is one of the machine's own. */
        static [Symbol.hasInstance](value: SimulatedGlobal): boolean {
            return Object.prototype.toString.call(value) === '[object Date]';
        }
    } as DateConstructor;
}

export function createSimulatedTemporal(clock: EpochClock): typeof Temporal {
    // Taken now: in a browser the answer replaces the global one.
    const { Instant } = Temporal;
    const instant = () => Instant.fromEpochMilliseconds(Math.floor(clock.nowMs()));
    const now = {
        instant,
        timeZoneId: () => 'UTC',
        zonedDateTimeISO: (timeZone = 'UTC') => instant().toZonedDateTimeISO(timeZone),
        plainDateTimeISO: (timeZone = 'UTC') => instant().toZonedDateTimeISO(timeZone).toPlainDateTime(),
        plainDateISO: (timeZone = 'UTC') => instant().toZonedDateTimeISO(timeZone).toPlainDate(),
        plainTimeISO: (timeZone = 'UTC') => instant().toZonedDateTimeISO(timeZone).toPlainTime()
    };
    return Object.create(Temporal, { Now: { value: now } }) as typeof Temporal;
}
