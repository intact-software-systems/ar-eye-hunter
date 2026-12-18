import { expect, it } from 'vitest';
import {
    generationReads,
    readRtcReserve,
    reservedReads,
    rtcDelivery,
    RtcPoolReservation
} from '../../../apps/rallar-black-box/scripts/postgres-observation/rtc-pool-reservation.ts';
const select = 'select selector.selector_ordinal::int as selector_ordinal, 1 from runtime_state_store entry';
const env = { RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control', RALLAR_BLACK_BOX_RTC_RESERVE: '1' };

it('keeps the reservation isolated to its own experiment', () => {
    expect(readRtcReserve({})).toBe(false);
    expect(readRtcReserve(env)).toBe(true);
    for (const key of ['RETRY_REPLAY', 'SCHEDULING_DELAY', 'ANSWER_DELAY', 'GROUP_READ_REPLAY', 'FORMATION_PRESSURE', 'WRITE_PRESSURE', 'RTC_RESERVE']) {
        expect(() => readRtcReserve({ ...env, ['RALLAR_BLACK_BOX_' + key]: 'bad' })).toThrow();
    }
});
it('routes only scoped unleased snapshot queries to one existing slot and frees it on shutdown', async () => {
    let slots = 2;
    const sent: object[] = [];
    const reservation = new RtcPoolReservation(
        async () => {
            slots--;
            return {
                send: (query) => sent.push(query),
                release: () => {
                    slots++;
                }
            };
        },
        2,
        true
    );
    const a = { trace: {}, reject: () => {} }, b = { ...a, trace: {} };
    expect(reservation.route(a, select)).toBe(false);
    expect(generationReads.has(a.trace)).toBe(false);
    await rtcDelivery.run(true, async () => {
        expect(reservation.route(a, 'select pg_notify()')).toBe(false);
        await Promise.resolve();
        expect(reservation.route(a, select)).toBe(true);
        expect(reservation.route(b, select)).toBe(true);
    });
    expect(slots).toBe(1);
    expect(sent).toEqual([a, b]);
    expect(generationReads.has(a.trace)).toBe(true);
    expect(reservedReads.has(b.trace)).toBe(true);
    await reservation.release();
    expect(slots).toBe(2);
});
it('marks control queries without taking a lease', () => {
    const reservation = new RtcPoolReservation(
        async () => {
            throw Error('unexpected');
        },
        2,
        false
    );
    const query = { trace: {}, reject: () => {} };
    expect(rtcDelivery.run(true, () => reservation.route(query, select))).toBe(false);
    expect(generationReads.has(query.trace)).toBe(true);
    expect(reservedReads.has(query.trace)).toBe(false);
});

it('reports acquisition failure to the reader without a second unhandled shutdown rejection', async () => {
    const error = new Error('connection unavailable');
    const failures: Error[] = [];
    const reservation = new RtcPoolReservation(
        async () => {
            throw error;
        },
        2,
        true
    );
    const query = { reject: (e: Error) => failures.push(e) };
    expect(rtcDelivery.run(true, () => reservation.route(query, select))).toBe(true);
    await reservation.release();
    expect(failures).toEqual([error]);
});
