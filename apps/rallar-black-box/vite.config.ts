import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

import { toPageBuildDefine } from '../../packages/shared-web/browser/page-reload/page-build.ts';
import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';

export default defineConfig({
    define: toPageBuildDefine(process.env),
    plugins: [react()],
    envDir: path.resolve(__dirname, '../..'),
    envPrefix: ['VITE_'],
    resolve: {
        alias: {
            ...pageBundleAlias,
            '@shared-test': path.resolve(__dirname, '../../packages/shared-test'),
            '@shared-web': path.resolve(__dirname, '../../packages/shared-web'),
            '@shared-react': path.resolve(__dirname, '../../packages/shared-react'),
            '@shared-server': path.resolve(__dirname, '../../packages/shared-server'),
            '@shared-graph': path.resolve(__dirname, '../../packages/shared-graph'),
            '@shared': path.resolve(__dirname, '../../packages/shared')
        }
    },
    server: {
        port: 5176,
        strictPort: true,
        // The full-stack lane drives long-lived agent pages that a hot-reload would strand mid-run.
        hmr: ['1', 'true'].includes(process.env.RALLAR_BLACK_BOX_FULL_STACK ?? '') ? false : undefined
    },
    build: {
        manifest: true,
        outDir: 'dist',
        emptyOutDir: true,
        target: 'es2023',
        rolldownOptions: {
            // The page where a player sets a password shares the console's address and none of its code.
            input: {
                index: path.resolve(__dirname, 'index.html'),
                password: path.resolve(__dirname, 'password/index.html')
            },
            output: {
                manualChunks(id) {
                    if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
                        return 'react';
                    }
                }
            }
        }
    }
});
