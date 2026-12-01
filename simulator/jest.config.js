export default {
  preset: 'ts-jest/presets/default-esm',
  testEnvironment: '<rootDir>/tests/helpers/node-environment.cjs',
  sandboxInjectedGlobals: ['Math'],
  // Linked worktrees under .claude contain other revisions of the simulator and its tests.
  modulePathIgnorePatterns: ['<rootDir>[/\\\\]\\.claude[/\\\\]worktrees[/\\\\]'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {
      useESM: true,
    }],
  },
  extensionsToTreatAsEsm: ['.ts'],
  moduleNameMapper: {
    '\\.(obj|stl|glb)(\\?url)?$': '<rootDir>/tests/asset-stub.ts',
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
};
