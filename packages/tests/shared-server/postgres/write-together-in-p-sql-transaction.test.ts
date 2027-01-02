import { describe, expect, it } from 'vitest';

import { writeTogetherInPSqlTransaction } from '@shared-server/postgres/write-together-in-p-sql-transaction.ts';

describe('writes sent together in one transaction', () => {
    it('start in order, none waiting for the one before', async () => {
        const started: string[] = [];
        const first = Promise.withResolvers<void>();
        const written = writeTogetherInPSqlTransaction(['first', 'second'], async (name) => {
            started.push(name);
            await (name === 'first' ? first.promise : undefined);
        });

        expect(started).toEqual(['first', 'second']);
        first.resolve();
        await written;
    });

    it('fail only once every write has settled, so none sends a statement after the transaction ended', async () => {
        const second = Promise.withResolvers<void>();
        let hasFailed = false;
        const written = writeTogetherInPSqlTransaction(
            ['first', 'second'],
            async (name) => name === 'first' ? await Promise.reject(new Error('first failed')) : await second.promise
        ).catch((error) => {
            hasFailed = true;
            return error;
        });

        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(hasFailed).toBe(false);
        second.resolve();
        expect(await written).toMatchObject({ message: 'first failed' });
    });

    it('fail with the cause, not with the refusals that follow it in the same transaction', async () => {
        const written = writeTogetherInPSqlTransaction(
            ['25P02', '40P01', '40001'],
            async (code) => await Promise.reject(Object.assign(new Error(code), { code }))
        );

        await expect(written).rejects.toMatchObject({ code: '40P01' });
    });
});
