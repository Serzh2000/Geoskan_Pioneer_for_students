const { runInContext } = require('node:vm');
const { TestEnvironment } = require('jest-environment-node');

class SimulatorTestEnvironment extends TestEnvironment {
    async setup() {
        await super.setup();
        // Jest's sandboxInjectedGlobals binds Math in its CommonJS wrapper. ES modules
        // bypass that wrapper. Use the realm's own intrinsic for numerical simulation.
        runInContext('const Math = globalThis.Math', this.getVmContext());
    }
}

module.exports = SimulatorTestEnvironment;
