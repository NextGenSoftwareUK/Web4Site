'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = process.env.OASIS_SANDBOX_API_SOURCE_ROOT || path.resolve(__dirname, '..', 'OASIS');
const engine = path.resolve(root, 'ONODE', 'NextGenSoftware.OASIS.API.ONODE.WebAPI',
  'Services', 'Cql', 'Text', 'cql-text.js');

if (!fs.existsSync(engine)) {
  throw new Error('Set OASIS_SANDBOX_API_SOURCE_ROOT to the OASIS checkout containing the WEB4 CQL engine.');
}

module.exports = require(engine);
