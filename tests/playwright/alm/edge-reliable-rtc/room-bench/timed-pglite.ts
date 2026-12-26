import { PGlite as UntimedPGlite } from '@electric-sql/pglite';

/** Of the simulated server, which bundles this file in place of the package. */
declare const passStatementTime: () => Promise<void>;

/** PGlite, whose statements each hold it for the time that the browser runs measured. */
export class PGlite extends UntimedPGlite {
    override async _runExclusiveQuery<T>(run: () => Promise<T>): Promise<T> {
        return await super._runExclusiveQuery(async () => {
            const answer = await run();
            await passStatementTime();
            return answer;
        });
    }
}
