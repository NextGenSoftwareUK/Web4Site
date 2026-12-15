'use strict';

const { defineConfig } = require('@playwright/test');

const engine = process.env.UI_ENGINE || process.env.OASIS_SANDBOX_UI_ENGINE;
const size = process.env.UI_SIZE || process.env.OASIS_SANDBOX_UI_SIZE;
const scenario = process.env.UI_SCENARIO || 'sandbox';
if (!['chromium', 'firefox', 'webkit'].includes(engine) || !['desktop', 'ipad', 'pixel7'].includes(size) ||
    !/^[a-z0-9-]+$/.test(scenario))
  throw new Error('Select an explicit sandbox scenario, engine and viewport');

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: 'sandbox.spec.cjs',
  timeout: 20 * 60 * 1000,
  workers: 1,
  retries: 0,
  updateSnapshots: 'none',
  snapshotPathTemplate: '{testDir}/__screenshots__/{projectName}/{arg}{ext}',
  reporter: [[require.resolve('./fixture-reporter.cjs')]],
  projects: [{ name: [scenario, engine, size].join('-') }]
});
