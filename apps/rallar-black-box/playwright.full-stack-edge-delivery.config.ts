import fullStackConfig from './playwright.full-stack.config.ts';

/**
 * The full-stack configuration with every page of the ALM conformance lane connected with edge delivery at its default
 * policy. Started by hand only, beside a run of the lane's own configuration as the baseline
 * (`tests/playwright/README.md`).
 */
export default {
    ...fullStackConfig,
    projects: fullStackConfig.projects?.map((project) => ({
        ...project,
        metadata: { ...project.metadata, almEdgeDelivery: 'default' }
    }))
};
