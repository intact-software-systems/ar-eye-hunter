/** The login waves of the committed 75-agent manifests, by how many agents each starts. */
export const FULL_COHORT_WAVES: readonly number[] = [15, 15, 15, 15, 15];

export const FULL_COHORT_AGENT_COUNT = FULL_COHORT_WAVES.reduce((sum, size) => sum + size, 0);
