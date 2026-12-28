'use strict';

const path = require('node:path');
const { spawnSync } = require('node:child_process');

const site = path.resolve(__dirname, '../..');
const tests = [
  "cql-boolean-where.test.cjs",
  "cql-cte-text.test.cjs",
  "cql-direct-entity-set-distinct.test.cjs",
  "cql-grouped-distinct.test.cjs",
  "cql-guid-filter.test.cjs",
  "cql-guid-grouped.test.cjs",
  "cql-implicit-alias.test.cjs",
  "cql-int32-filter.test.cjs",
  "cql-late-set-composition.test.cjs",
  "cql-parameters.test.cjs",
  "cql-post-set-selection.test.cjs",
  "cql-set-cardinality.test.cjs",
  "cql-set-text.test.cjs",
  "cql-text-boolean-case.test.cjs",
  "cql-text-coalesce.test.cjs",
  "cql-text-int32-coalesce.test.cjs",
  "cql-text-mapped-computed.test.cjs",
  "cql-text.test.cjs",
  "cql-timestamp-literal.test.cjs",
  "cql-top.test.cjs"
];
const run = spawnSync(process.execPath, ['--test', '--test-reporter=dot', ...tests], { cwd: site, stdio: 'inherit' });
if (run.error) throw run.error;
process.exitCode = run.status ?? 1;
