/* Private demo snapshots use Core-mapped identities and normal admitted WEB4 APIs. */
(function (root) {
  'use strict';
  const dataset = 'COSMIC.CQL.Demo.v1';
  const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const nonemptyGuid = value => typeof value === 'string' && guid.test(value) && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(value);
  const clone = value => JSON.parse(JSON.stringify(value));
  const payloadSchema = '2';
  const reservedKeys = ['constructor', 'prototype', '__proto__', 'name', 'description'];

  // Domain payload is the source's own observed fields, copied exactly. Owner,
  // revision, encryption and provider state live in reserved oasis./COSMIC.
  // keys and Holon fields, never in this projection. Out-of-bounds input stops
  // before any save rather than being trimmed.
  function isReviewedProviderField(provider, key, value, preserveScalars) {
    if (provider === 'HolonymOASIS' && preserveScalars) {
      if (key === 'HolonymRevokeTimestamp' && value === null) return true;
      if (key === 'HolonymDataHex') return typeof value === 'string' && value.length <= 8194 &&
        value.length % 2 === 0 && /^0x(?:[0-9a-f]{2})+$/.test(value);
      if (key === 'HolonymPublicValuesJson' && typeof value === 'string' && value.length <= 1297) {
        try {
          const values = JSON.parse(value);
          return Array.isArray(values) && values.length >= 1 && values.length <= 16 &&
            values.every(item => typeof item === 'string' && /^(?:0|[1-9][0-9]{0,77})$/.test(item));
        } catch { return false; }
      }
    }
    const documentLimit = provider === 'PolygonIDOASIS' && key === 'PolygonIdSchemaJson' ? 65536
      : (provider === 'MapLibreOASIS' && key === 'MapLibreStyleJson') ||
        (provider === 'GOMapOASIS' && key === 'GOMapRouteJson') ? 262144 : 0;
    if (documentLimit)
      return typeof value === 'string' && value.length <= documentLimit && new TextEncoder().encode(value).length <= documentLimit;
    if (!preserveScalars || provider !== 'GOMapOASIS' ||
        !['GOMapDistanceMetres', 'GOMapDurationSeconds'].includes(key)) return false;
    const raw = typeof JSON.isRawJSON === 'function' && JSON.isRawJSON(value) ? value.rawJSON : null;
    if (raw !== null && !/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw)) return false;
    const number = raw === null ? value : Number(raw);
    return typeof number === 'number' && Number.isFinite(number) && number >= 0 && number <= Number.MAX_SAFE_INTEGER;
  }

  function domainPayload(metadata, preserveScalars, provider) {
    const payload = {};
    for (const [key, value] of Object.entries(metadata ?? {})) {
      if (/^(oasis|COSMIC)\./i.test(key) || reservedKeys.includes(key)) continue;
      const boundedText = typeof value === 'string' && value.length <= 1024;
      const exactScalar = preserveScalars && (typeof value === 'boolean' || Number.isSafeInteger(value));
      if (!/^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(key) ||
          (!boundedText && !exactScalar && !isReviewedProviderField(provider, key, value, preserveScalars)))
        throw new Error('The source returned a field the demo copy cannot carry exactly. No save was sent.');
      payload[key] = value;
    }
    if (Object.keys(payload).length > 32) throw new Error('The source returned more fields than a demo copy carries. No save was sent.');
    return payload;
  }

  function recipe(source, example) {
    // Match the source and server identity contract; other profiles keep 128.
    const maximumKeyLength = source?.provider === 'AzureStorageOASIS' ? 512
      : source?.provider === 'MatrixOASIS' ? 255 : 128;
    const body = example?.request;
    const input = body?.source;
    const filter = input?.filters?.[0];
    if (!source?.available || !source.federationAvailable || example?.operation !== 'Federation' ||
        example.available === false || source.provider === 'MongoDBOASIS' || body.scope !== 'Named' ||
        body.providers?.length !== 2 || !body.providers.includes('MongoDBOASIS') || !body.providers.includes(source.provider) ||
        input?.filters?.length !== 1 || input.orderBy !== 'None' || input.skip || input.descending || input.graph ||
        [input.anyOf, input.anyChildren, input.anyDescendants].some(group => group?.length) ||
        filter.operator !== 'In' ||
        !Array.isArray(filter.value) || !filter.value.length || filter.value.length > 40 ||
        filter.value.some(key => typeof key !== 'string' || key.length > maximumKeyLength || !/^[!-~]+$/.test(key)) ||
        new Set(filter.value).size !== filter.value.length) return null;
    const byId = filter.field === 'Id' && filter.scalar === 'Guid' && filter.metadataPath == null;
    if (byId) {
      if (filter.value.some(key => !nonemptyGuid(key)) ||
          new Set(filter.value.map(key => key.toLowerCase())).size !== filter.value.length) return null;
    } else if (filter.field != null || filter.scalar !== 'String' || filter.metadataPath?.length !== 1 ||
        !/^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(filter.metadataPath[0]) ||
        ['constructor', 'prototype', 'COSMIC.Demo.Dataset', 'COSMIC.Demo.SourceHolonId',
          'oasis.native.provider', 'oasis.native.source'].includes(filter.metadataPath[0])) return null;
    const keys = filter.value.slice(0, 2).map(key => byId ? key.toLowerCase() : key);
    const read = clone(input);
    // A paired request's global budget governs its source. When setup derives
    // an independent native read, carry that explicit budget into the leaf call.
    if (body.maximumDurationMilliseconds !== undefined) {
      if (!Number.isInteger(body.maximumDurationMilliseconds) ||
          body.maximumDurationMilliseconds < 1 || body.maximumDurationMilliseconds > 30000) return null;
      read.maximumDurationMilliseconds = body.maximumDurationMilliseconds;
    }
    read.provider = source.provider;
    read.filters[0].value = keys;
    read.take = keys.length;
    read.includeMetadata = true;
    return byId ? { provider: source.provider, selectionKind: 'Id', keys, read, pairedRequest: clone(body) }
      : { provider: source.provider, metadataKey: filter.metadataPath[0], keys, read };
  }

  function composeIdPair(plan, copies) {
    if (plan?.selectionKind !== 'Id' || !Array.isArray(copies) || copies.length < 1 || copies.length > 2)
      throw new Error('An ID recipe and one or two acknowledged snapshot identities are required.');
    const originals = plan.pairedRequest.source.filters[0].value.map(id => id.toLowerCase());
    if (copies.some(id => !nonemptyGuid(id) || originals.includes(id.toLowerCase())) ||
        new Set(copies.map(id => id.toLowerCase())).size !== copies.length)
      throw new Error('Mapped snapshot identities overlap the source. No save was sent.');
    const paired = clone(plan.pairedRequest);
    paired.source.filters[0].value = [...originals, ...copies];
    return paired;
  }

  async function prepare({ recipe: supplied, request, storage, base, isCurrent, randomUUID, onStep, preserveScalars = false }) {
    const plan = clone(supplied);
    if (!plan || !Array.isArray(plan.keys) || plan.keys.length < 1 || plan.keys.length > 2 ||
        !storage || typeof storage.key !== 'function' || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function' ||
        typeof storage.removeItem !== 'function') throw new Error('Safe preparation storage is unavailable. No save was sent.');
    const current = () => { if (!isCurrent()) throw new Error('Session changed. No further preparation requests were sent.'); };
    const call = async (path, body, options) => { current(); const result = await request(path, body, options); current(); return result; };
    onStep?.('Reading the public provider records…');
    const native = await call('data/query-cql', plan.read, { preserveMetadata: preserveScalars });
    const rows = native?.result?.rows;
    if (!Array.isArray(rows) || rows.length !== plan.keys.length)
      throw new Error('The source did not return the selected records. No save was sent.');
    const sourceRows = new Map();
    for (const row of rows) {
      const key = plan.selectionKind === 'Id' && nonemptyGuid(row.id) ? row.id.toLowerCase() : row.metadata?.[plan.metadataKey];
      if (!plan.keys.includes(key) || sourceRows.has(key) || !nonemptyGuid(row.id) || typeof row.name !== 'string')
        throw new Error('Source identity did not match the configured example. No save was sent.');
      sourceRows.set(key, row);
    }
    onStep?.('Looking up your private demo record IDs…');
    const mapped = await call('data/query-cql/demo-identities', { provider: plan.provider, keys: plan.keys });
    const identity = mapped?.result;
    if (!nonemptyGuid(identity?.ownerId) || identity.provider !== plan.provider || identity.records?.length !== plan.keys.length ||
        new Set(identity.records.map(record => record.id)).size !== plan.keys.length ||
        new Set(identity.records.map(record => record.nativeKey)).size !== plan.keys.length)
      throw new Error('WEB4 did not acknowledge the preparation identities. No save was sent.');
    const result = { saved: 0, existing: 0, legacy: 0, keys: [], copies: [] };
    if (plan.selectionKind === 'Id') {
      // A snapshot has a Core-mapped, avatar-scoped ID, not its source ID.
      // Both sets belong in the shared federation predicate. Oracle's separate
      // authoritative catalogue still limits its native side of the query.
      result.pairedRequest = composeIdPair(plan, identity.records.map(record => record.id));
    }
    for (const record of identity.records) {
      current();
      if (!nonemptyGuid(record.id) || !sourceRows.has(record.nativeKey) ||
          record.metadata?.['oasis.native.provider'] !== plan.provider ||
          record.metadata?.['oasis.native.source'] !== 'cosmic-cql-demo' ||
          record.metadata?.['oasis.native.key'] !== record.nativeKey)
        throw new Error('WEB4 returned an invalid mapped record. No further saves were sent.');
      const prefix = `oasis.cql.preparation.v1:${base}:${identity.ownerId}:${record.id}:`;
      // Entries have unique operation keys: concurrent tabs cannot overwrite an
      // earlier uncertain intent. Native create-only CAS remains the write owner.
      for (let index = 0; index < storage.length; index++)
        if (storage.key(index)?.startsWith(prefix))
          throw new Error('An earlier save requires reconciliation. Do not repeat it. ' + storage.key(index).slice(prefix.length));
      const source = sourceRows.get(record.nativeKey);
      const identityMetadata = { ...record.metadata, ...(plan.selectionKind === 'Id' ? {} : { [plan.metadataKey]: record.nativeKey }),
        'COSMIC.Demo.Dataset': dataset, 'COSMIC.Demo.SourceHolonId': source.id };
      const metadata = { ...domainPayload(source.metadata, preserveScalars, plan.provider), ...identityMetadata,
        'COSMIC.Demo.PayloadSchema': payloadSchema, 'COSMIC.Demo.ObservedUtc': new Date().toISOString() };
      onStep?.('Checking whether your private record already exists…');
      const loaded = await call('data/query-cql', { provider: 'MongoDBOASIS', orderBy: 'Id', take: 1, includeMetadata: true,
        filters: [{ field: 'Id', scalar: 'Guid', operator: 'Equal', value: record.id }] });
      const existing = loaded?.result?.rows;
      if (!Array.isArray(existing) || existing.length > 1) throw new Error('Invalid Mongo lookup. No further saves were sent.');
      if (existing.length) {
        // A snapshot preserves its first observation when the live source advances.
        // Version1 and matching ownership/provenance identify an unedited copy.
        // Copies made before payload schema 2 are acknowledged as they are and
        // never rewritten here; their domain fields stay only in the native rows.
        const row = existing[0];
        if (row.id !== record.id || row.createdByAvatarId !== identity.ownerId || row.isPublic !== false ||
            row.version !== 1 ||
            Object.entries(identityMetadata).some(([key, value]) => row.metadata?.[key] !== value))
          throw new Error('An existing record differs from the demo. It has been left untouched.');
        if (row.metadata?.['COSMIC.Demo.PayloadSchema'] === payloadSchema) result.existing++;
        else result.legacy++;
        result.copies.push({ id: row.id, name: row.name });
        continue;
      }
      const operation = randomUUID();
      if (!nonemptyGuid(operation)) throw new Error('A valid save operation key is required.');
      const journal = prefix + operation;
      if (storage.getItem(journal) !== null) throw new Error('Save intent already exists. Reconcile it before continuing.');
      storage.setItem(journal, JSON.stringify({ ownerId: identity.ownerId, id: record.id, provider: 'MongoDBOASIS',
        operationId: operation, createdUtc: new Date().toISOString() })); // No token or private payload.
      onStep?.('Saving your private demo record…');
      const saved = await call('data/save-holon', { operationId: operation, providerType: 'MongoDBOASIS',
        expectedRevisions: { [record.id]: null }, saveChildren: false, autoFailOverMode: 'OFF', autoReplicationMode: 'ON',
        waitForAutoReplicationResult: false,
        holon: { id: record.id, name: source.name, description: source.description ?? null,
          isNewHolon: true, isPublic: false, isActive: true, metaData: metadata } });
      if (saved?.isSaved !== true || saved.result?.id !== record.id || saved.result.createdByAvatarId !== identity.ownerId ||
          saved.result.isPublic !== false || saved.result.version !== 1)
        throw new Error('Save acknowledgement is incomplete. Retain and reconcile request key ' + operation + '.');
      storage.removeItem(journal);
      result.saved++;
      result.keys.push(operation);
      result.copies.push({ id: saved.result.id, name: saved.result.name });
    }
    return result;
  }

  // Built-in store presets query the visitor's own holons. A new demo avatar owns
  // none, so these samples give every built-in preset real rows: Espresso matches
  // name, description and the coffee category; Green Tea makes AND/OR return two.
  const samplePresets = ['browse', 'name', 'description', 'metadata', 'either', 'count', 'federation'];
  const sampleStores = ['MongoDBOASIS', 'SQLLiteDBOASIS', 'Neo4jOASIS'];
  const samples = [
    { key: 'espresso', name: 'Espresso', description: 'A short, strong coffee.', category: 'coffee' },
    { key: 'green-tea', name: 'Green Tea', description: 'A light loose-leaf tea.', category: 'tea' }
  ];

  function sampleRecipe(presetName, provider) {
    if (!samplePresets.includes(presetName)) return null;
    if (presetName === 'federation') return { kind: 'samples', providers: [...sampleStores] };
    return sampleStores.includes(provider) ? { kind: 'samples', providers: [provider] } : null;
  }

  async function prepareSamples({ recipe: supplied, request, storage, base, isCurrent, randomUUID, onStep }) {
    const plan = clone(supplied);
    if (plan?.kind !== 'samples' || !Array.isArray(plan.providers) || !plan.providers.length ||
        plan.providers.some(provider => !sampleStores.includes(provider)) ||
        !storage || typeof storage.key !== 'function' || typeof storage.getItem !== 'function' ||
        typeof storage.setItem !== 'function' || typeof storage.removeItem !== 'function')
      throw new Error('Safe preparation storage is unavailable. No save was sent.');
    const current = () => { if (!isCurrent()) throw new Error('Session changed. No further preparation requests were sent.'); };
    const call = async (path, body) => { current(); const result = await request(path, body); current(); return result; };
    const result = { saved: 0, existing: 0, keys: [] };
    for (const provider of plan.providers) {
      onStep?.('Looking up your private demo record IDs…');
      const mapped = await call('data/query-cql/demo-identities', { provider, keys: samples.map(sample => sample.key) });
      const identity = mapped?.result;
      if (!nonemptyGuid(identity?.ownerId) || identity.provider !== provider || identity.records?.length !== samples.length ||
          new Set(identity.records.map(record => record.id)).size !== samples.length)
        throw new Error('WEB4 did not acknowledge the sample identities. No save was sent.');
      for (const record of identity.records) {
        current();
        const sample = samples.find(row => row.key === record.nativeKey);
        if (!sample || !nonemptyGuid(record.id) || record.metadata?.['oasis.native.provider'] !== provider ||
            record.metadata?.['oasis.native.source'] !== 'cosmic-cql-demo' || record.metadata?.['oasis.native.key'] !== sample.key)
          throw new Error('WEB4 returned an invalid sample identity. No further saves were sent.');
        const metadata = { ...record.metadata, category: sample.category, 'COSMIC.Demo.Dataset': dataset };
        onStep?.('Checking whether your private record already exists…');
        const loaded = await call('data/query-cql', { provider, orderBy: 'Id', take: 1, includeMetadata: true,
          filters: [{ field: 'Id', scalar: 'Guid', operator: 'Equal', value: record.id }] });
        const existing = loaded?.result?.rows;
        if (!Array.isArray(existing) || existing.length > 1) throw new Error(`Invalid ${provider} lookup. No further saves were sent.`);
        if (existing.length) {
          const row = existing[0];
          if (row.id !== record.id || row.createdByAvatarId !== identity.ownerId || row.name !== sample.name)
            throw new Error(`An existing ${provider} record differs from the sample. It has been left untouched.`);
          result.existing++;
          continue;
        }
        const prefix = `oasis.cql.samples.v1:${base}:${identity.ownerId}:${provider}:${record.id}:`;
        for (let index = 0; index < storage.length; index++)
          if (storage.key(index)?.startsWith(prefix))
            throw new Error('An earlier save requires reconciliation. Do not repeat it. ' + storage.key(index).slice(prefix.length));
        const operation = randomUUID();
        if (!nonemptyGuid(operation)) throw new Error('A valid save operation key is required.');
        const journal = prefix + operation;
        storage.setItem(journal, JSON.stringify({ ownerId: identity.ownerId, id: record.id, provider,
          operationId: operation, createdUtc: new Date().toISOString() })); // No token or private payload.
        // Replication stays off so each store holds exactly its own two samples.
        onStep?.('Saving your private demo record…');
        const saved = await call('data/save-holon', { operationId: operation, providerType: provider,
          expectedRevisions: { [record.id]: null }, saveChildren: false, autoFailOverMode: 'OFF', autoReplicationMode: 'OFF',
          waitForAutoReplicationResult: false,
          holon: { id: record.id, name: sample.name, description: sample.description,
            isNewHolon: true, isPublic: false, isActive: true, metaData: metadata } });
        if (saved?.isSaved !== true || saved.result?.id !== record.id || saved.result.createdByAvatarId !== identity.ownerId ||
            saved.result.version !== 1)
          throw new Error('Save acknowledgement is incomplete. Retain and reconcile request key ' + operation + '.');
        storage.removeItem(journal);
        result.saved++;
        result.keys.push(operation);
      }
    }
    return result;
  }

  const api = { recipe, prepare, composeIdPair, sampleRecipe, prepareSamples };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CqlDemoPreparation = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
