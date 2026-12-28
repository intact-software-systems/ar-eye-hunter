import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
const HERE = import.meta.dirname;
const OUT = process.env.OUT!;
const T = path.resolve(process.env.TREE!);
const esbuild = createRequire(T + '/node_modules/x.js')('esbuild');
const tag = path.basename(T);
const pl = {
    name: 'p',
    setup(b: any) {
        b.onResolve({ filter: /^vitest$/ }, () => ({ path: HERE + '/stub-vitest.ts' }));
        b.onResolve(
            { filter: /^@(shared|shared-web|tests|shared-server|shared-graph|shared-test)\// },
            (a: any) => ({ path: path.join(T, 'packages', a.path.slice(1)) })
        );
        if (b.initialOptions.platform === 'browser') {
            b.onResolve({ filter: /^node:timers$/ }, () => ({ path: HERE + '/stub-timers.ts' }));
        }
        b.onLoad({ filter: /rtc-relay-overlay-fixture\.ts$/ }, (a: any) => {
            let c = fs.readFileSync(a.path, 'utf8');
            const r = (x: string, y: string) => {
                if (c.split(x).length !== 2) {
                    throw new Error('patch ' + x);
                }
                c = c.replace(x, y);
            };
            r(
                'stores: input.outboundStores\n',
                'stores: input.outboundStores, volatileStores: (globalThis as any).__probe?.outVol, queueEngine: (globalThis as any).__probe?.engine\n'
            );
            r(
                'inboundVolatileStores: input.inboundVolatileStores,',
                'inboundVolatileStores: input.inboundVolatileStores, queueEngine: (globalThis as any).__probe?.engine,'
            );
            r(
                '(event) => diagnostics.push(event)',
                '(globalThis as any).__probe?.sinks === \'none\' ? undefined : (event) => diagnostics.push(event)'
            );
            r(
                '(event) => outboundDiagnostics.push(event)',
                '(globalThis as any).__probe?.sinks === \'none\' ? undefined : (event) => outboundDiagnostics.push(event)'
            );
            return { contents: c, loader: 'ts' };
        });
    }
};
const common = {
    bundle: true,
    format: 'esm',
    target: 'esnext',
    plugins: [pl],
    nodePaths: [T + '/node_modules'],
    logLevel: 'error',
    keepNames: false
};
await esbuild.build({
    ...common,
    entryPoints: [HERE + '/browser-entry.ts'],
    platform: 'browser',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    outfile: `${OUT}/web-${tag}.js`
});
