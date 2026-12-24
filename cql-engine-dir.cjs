'use strict';
// The engine these pages call lives in the OASIS repository (WEB4 runs it); it is not copied here.
const { join, resolve } = require('node:path');
module.exports = resolve(process.env.CQL_ENGINE_DIR ||
  join(__dirname, '..', 'OASIS', 'ONODE', 'NextGenSoftware.OASIS.API.ONODE.WebAPI', 'Services', 'Cql', 'Text'));
