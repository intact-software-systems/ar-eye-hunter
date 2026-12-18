import { expect, it, vi } from 'vitest';
import {
    generationReads,
    batchAdmissions,
    recordLeaseAssignment,
    readReservationMode,
    renewalRoutes,
    reservedReads,
    rtcDelivery,
    RtcPoolReservation,
    withRtcStatement
} from '../../../apps/rallar-black-box/scripts/postgres-observation/rtc-pool-reservation.ts';
const select = 'select selector.selector_ordinal::int as selector_ordinal, 1 from runtime_state_store entry';
const env = { RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control', RALLAR_BLACK_BOX_RTC_RESERVE: '1' };

it('keeps the reservation isolated to its own experiment', () => {
    expect(readReservationMode(env)).toBe('generation');
    for (const key of ['RETRY_REPLAY', 'SCHEDULING_DELAY', 'ANSWER_DELAY', 'GROUP_READ_REPLAY', 'FORMATION_PRESSURE', 'WRITE_PRESSURE', 'RTC_RESERVE']) {
        expect(() => readReservationMode({ ...env, ['RALLAR_BLACK_BOX_' + key]: 'bad' })).toThrow();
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
        'generation'
    );
    const a = { trace: {}, reject: () => {} };
    const b = { ...a, trace: {} };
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
        'shared'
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
        'generation'
    );
    const query = { reject: (e: Error) => failures.push(e) };
    expect(rtcDelivery.run(true, () => reservation.route(query, select))).toBe(true);
    await reservation.release();
    expect(failures).toEqual([error]);
});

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
    for (const key of ['SCHEDULING_DELAY', 'RENEWAL_RESERVE', 'CAPTURE_LIVENESS', 'RTC_RESERVE', 'FORMATION_PRESSURE', 'RETRY_REPLAY', 'HEARTBEAT_DELAY']) {
        expect(() => readReservationMode({ ...settings, ['RALLAR_BLACK_BOX_' + key]: 'bad' })).toThrow();
    }
    expect(() => readReservationMode({ ...settings, RALLAR_BLACK_BOX_RESTART_C: 'true' })).toThrow();
});

it('protects only traced lease updates within the original pool and records dispatch on that lease', async () => {
    let slots = 5;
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
        slots,
        'renewal'
    );
    const first = { trace: {}, reject: () => {} };
    const second = { ...first, trace: {} };
    expect(reservation.route(first, renewal)).toBe(false);
    expect(rtcDelivery.run(true, () => reservation.route(first, select))).toBe(false);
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
    expect(reservedReads.has(second.trace)).toBe(false);
    await reservation.release();
    expect(slots).toBe(5);
});

it('records unreserved renewals and rejects a protected single-slot pool', () => {
    const acquire = async () => {
        throw Error('unexpected');
    };
    const query = { trace: {}, reject: () => {} };
    renewalRoutes.set(query.trace, { poolMax: null, reserved: null });
    expect(new RtcPoolReservation(acquire, 5, 'shared').route(query, renewal)).toBe(false);
    expect(renewalRoutes.get(query.trace)).toEqual({ poolMax: 5, reserved: false });
    expect(() => new RtcPoolReservation(acquire, 1, 'renewal').route(query, renewal)).toThrow(/at least two/);
});

it('pairs a two-statement batch with the original admission and application SQL on the same slot', () => {
    const reservation = new RtcPoolReservation(async () => {
        throw Error('unexpected reserve');
    }, 5, 'shared');
    const update = { trace: {}, reject: () => {} };
    const read = { trace: {}, reject: () => {} };
    renewalRoutes.set(update.trace, { poolMax: null, reserved: null });
    const lease = {};
    const setting = "select set_config('statement_timeout', $1, true)";
    const parts = (text: string) => [{ built: { text: setting } }, { built: { text } }];
    recordLeaseAssignment(lease, { job: {}, leaseWaitMs: 31, protected: false });
    reservation.observeBatch(lease, update, parts(renewal));
    expect(batchAdmissions.get(update.trace)?.leaseWaitMs).toBe(31);
    recordLeaseAssignment(lease, { job: {}, leaseWaitMs: 22, protected: false });
    rtcDelivery.run(true, () => reservation.observeBatch(lease, read, parts(select)));
    expect(batchAdmissions.get(read.trace)?.leaseWaitMs).toBe(22);
    expect(renewalRoutes.get(update.trace)).toEqual({ poolMax: 5, reserved: false });
    expect(generationReads.has(read.trace)).toBe(true);
    expect(reservedReads.has(read.trace)).toBe(false);
});

it('serializes protected batches on one pool slot until each borrower releases it', async () => {
    const release = vi.fn();
    const acquire = vi.fn(async () => ({ send: vi.fn(), release }));
    const pool = new RtcPoolReservation(acquire, 5, 'generation');
    const begin = () => rtcDelivery.run(true, () => withRtcStatement(select, () => pool.borrowBatch()));
    expect(withRtcStatement(select, () => pool.borrowBatch())).toBeUndefined();
    expect(rtcDelivery.run(true, () => withRtcStatement('select 1', () => pool.borrowBatch()))).toBeUndefined();
    const first = await begin();
    expect(first).toBeDefined();
    const next = vi.fn();
    const second = begin()?.then((lease) => {
        next();
        return lease;
    });
    await Promise.resolve();
    expect(next).not.toHaveBeenCalled();
    first?.release();
    (await second)?.release();
    expect(next).toHaveBeenCalledOnce();
    expect(acquire).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();
    await pool.release();
    expect(release).toHaveBeenCalledOnce();
});

it('lets the next protected operation acquire a fresh slot after admission times out', async () => {
    const acquire = vi.fn(async () => ({ send: vi.fn(), release: vi.fn() }))
        .mockRejectedValueOnce(new Error('queue timeout'));
    const pool = new RtcPoolReservation(acquire, 5, 'generation');
    const begin = () => rtcDelivery.run(true, () => withRtcStatement(select, () => pool.borrowBatch()));
    await expect(begin()).rejects.toThrow('queue timeout');
    const next = await begin();
    expect(acquire).toHaveBeenCalledTimes(2);
    next?.release();
    await pool.release();
});
