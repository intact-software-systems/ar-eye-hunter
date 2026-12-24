import { expect, it } from 'vitest';
import {
    readReservationMode,
    RenewalPoolReservation,
    renewalRoutes
} from '../../../apps/rallar-black-box/scripts/postgres-observation/renewal-pool-reservation.ts';

const renewal = 'update rtc_topology_delivery_stream set lease_expires_at = clock_timestamp()';
it('permits protected renewals only for isolated liveness capture with optional sustained load', () => {
    const settings = {
        RALLAR_BLACK_BOX_CAPTURE_LIVENESS: 'true',
        RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control',
        RALLAR_BLACK_BOX_RENEWAL_RESERVE: '1'
    };
    expect(readReservationMode({})).toBe('shared');
    expect(readReservationMode(settings)).toBe('renewal');
    for (const mode of ['sustained', 'stalls']) {
        expect(readReservationMode({ ...settings, RALLAR_BLACK_BOX_FORMATION_PRESSURE: mode })).toBe('renewal');
    }
    for (const key of ['SCHEDULING_DELAY', 'RENEWAL_RESERVE', 'CAPTURE_LIVENESS', 'FORMATION_PRESSURE', 'RETRY_REPLAY', 'HEARTBEAT_DELAY']) {
        expect(() => readReservationMode({ ...settings, ['RALLAR_BLACK_BOX_' + key]: 'bad' })).toThrow();
    }
    expect(() => readReservationMode({ ...settings, RALLAR_BLACK_BOX_RESTART_C: 'true' })).toThrow();
});

it('protects only traced lease updates within the original pool and records dispatch on that lease', async () => {
    let slots = 5;
    const sent: object[] = [];
    const reservation = new RenewalPoolReservation(
        async () => {
            slots--;
            return {
                send: (query) => sent.push(query),
                release: () => {
                    slots++;
                }
            };
        },
        slots,
        'renewal'
    );
    const first = { trace: {}, reject: () => {} };
    const second = { ...first, trace: {} };
    expect(reservation.route(first, renewal)).toBe(false);
    for (const query of [first, second]) {
        renewalRoutes.set(query.trace, { poolMax: null, reserved: null });
        expect(reservation.route(query, 'select pg_notify()')).toBe(false);
        expect(reservation.route(query, renewal)).toBe(true);
        expect(renewalRoutes.get(query.trace)?.reserved).not.toBe(true);
    }
    await Promise.resolve();
    expect(slots).toBe(4);
    expect(sent).toEqual([first, second]);
    expect(renewalRoutes.get(second.trace)).toEqual({ poolMax: 5, reserved: true });
    await reservation.release();
    expect(slots).toBe(5);
});

it('records unreserved renewals and rejects a protected single-slot pool', () => {
    const acquire = async () => {
        throw Error('unexpected');
    };
    const query = { trace: {}, reject: () => {} };
    renewalRoutes.set(query.trace, { poolMax: null, reserved: null });
    expect(new RenewalPoolReservation(acquire, 5, 'shared').route(query, renewal)).toBe(false);
    expect(renewalRoutes.get(query.trace)).toEqual({ poolMax: 5, reserved: false });
    expect(() => new RenewalPoolReservation(acquire, 1, 'renewal').route(query, renewal)).toThrow(/at least two/);
});

it('reports acquisition failure to the renewal without a second unhandled shutdown rejection', async () => {
    const error = new Error('connection unavailable');
    const failures: Error[] = [];
    const reservation = new RenewalPoolReservation(
        async () => {
            throw error;
        },
        2,
        'renewal'
    );
    const query = { trace: {}, reject: (e: Error) => failures.push(e) };
    renewalRoutes.set(query.trace, { poolMax: null, reserved: null });
    expect(reservation.route(query, renewal)).toBe(true);
    await reservation.release();
    expect(failures).toEqual([error]);
});
