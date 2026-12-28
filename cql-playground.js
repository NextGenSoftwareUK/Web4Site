/* WEB4 CQL playground. JSON describes a bounded query; it is never evaluated as code. */
(function (root) {
  'use strict';

  const providers = ['MongoDBOASIS', 'SQLLiteDBOASIS', 'Neo4jOASIS'];
  const presets = {
    browse: 'Browse · ordered page',
    name: 'Name · exact match',
    description: 'Description · contains text',
    metadata: 'Metadata · category equals coffee',
    either: 'AND / OR · coffee or tea',
    count: 'Aggregate · count coffee records',
    federation: 'Federation · MongoDB + SQLite + Neo4j'
  };

  // This separate local demo never receives the hosted page's bearer, actor or
  // editable request body. Its native host owns its synthetic source catalogues.
  const localOraclePresets = {
    name: { label: 'Exact name · 2 copies', rows: 2 },
    description: { label: 'Description contains · 4 copies', rows: 4 },
    metadata: { label: 'Metadata equality · 4 copies', rows: 4 },
    combined: { label: 'AND / OR · 2 copies', rows: 2 }
  };

  function localOraclePreset(name) {
    if (!Object.hasOwn(localOraclePresets, name)) throw new Error('Choose a supported local Oracle preset.');
    return {
      url: 'http://127.0.0.1:5090/?preset=' + encodeURIComponent(name),
      expectedRows: localOraclePresets[name].rows
    };
  }

  function metadata(value) {
    return { metadataPath: ['category'], scalar: 'String', operator: 'Equal', value };
  }

  // A preset owns both its endpoint and body. Editing JSON never changes the endpoint.
  function preset(name, provider) {
    if (!Object.hasOwn(presets, name) || !providers.includes(provider)) {
      throw new Error('Choose a supported preset and provider.');
    }

    const body = { provider, filters: [], orderBy: 'Name', skip: 0, take: 10, includeMetadata: true };
    let path = 'data/query-cql';
    if (name === 'name') body.filters.push({ field: 'Name', scalar: 'String', operator: 'Equal', value: 'Espresso' });
    if (name === 'description') body.filters.push({ field: 'Description', scalar: 'String', operator: 'Contains', value: 'coffee' });
    if (name === 'metadata' || name === 'count') body.filters.push(metadata('coffee'));
    if (name === 'either') {
      body.filters.push({ field: 'IsActive', scalar: 'Boolean', operator: 'Equal', value: true });
      body.anyOf = [metadata('coffee'), metadata('tea')];
    }
    if (name === 'count') {
      path += '/scalar';
      delete body.take; // Count all qualifying records, rather than just the first page.
      delete body.includeMetadata;
      body.operation = 'LongCount';
    }
    if (name === 'federation') {
      delete body.provider;
      return {
        path: path + '/federation',
        body: {
          scope: 'Named', providers: [...providers], source: body,
          identityMode: 'PreserveCopies', skip: 0, take: 10,
          maximumInputRows: 300, maximumRowsPerProvider: 100,
          maximumInputBytes: 4194304, maximumOutputBytes: 1048576,
          maximumWork: 100000, maximumProviderAttempts: 3,
          maximumDurationMilliseconds: 5000
        }
      };
    }
    return { path, body };
  }

  function parse(text) {
    if (new TextEncoder().encode(text).length > 32768) throw new Error('Request exceeds the API’s 32 KiB limit.');
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Enter a JSON request object.');
    return body;
  }

  // Keep the browser alive through the admitted server budget plus transport
  // time. This does not extend the server deadline or retry uncertain work.
  function withVirtualMapping(body, endpoint, mappingInput) {
    const id = mappingInput?.trim() || body.virtualMappingId;
    if (id === undefined || id === '') return {path: endpoint, body};
    if (endpoint !== 'data/query-cql/projection' && endpoint !== 'data/query-cql/projection/mixed')
      throw new Error('Use a selected-column projection to include a Virtual Holon mapping.');
    if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
        /^0{8}(?:-0{4}){3}-0{12}$/.test(id))
      throw new Error('Enter a valid Virtual Holon mapping ID.');
    if (body.virtualMappingId && String(body.virtualMappingId).toLowerCase() !== id.toLowerCase())
      throw new Error('The mapping IDs in the editor and mapping field differ.');
    return {path: 'data/query-cql/projection/mixed', body: {...body, virtualMappingId: id}};
  }

  function clearVirtualMapping(mappingInput, savedMappings, mappingNote) {
    if (mappingInput) mappingInput.value = '';
    if (savedMappings) savedMappings.value = '';
    if (mappingNote) mappingNote.textContent = '';
  }

  function virtualSnapshotQuery(body) {
    const { filters, columns } = body;
    const select = [...new Set([...columns.slice(1).map(column => column.metadataPath[0]),
      ...filters.map(filter => filter.metadataPath[0])])];
    const captured = filters.map(filter => ({...filter, metadataPath: filter.metadataPath.slice()}));
    return { filters: captured, select, take: 200 };
  }

  function requestTimeout(body) {
    const duration = body.maximumDurationMilliseconds ?? 5000;
    if (!Number.isInteger(duration) || duration < 1 || duration > 30000)
      throw new Error('Query duration must be an integer from 1 to 30000 milliseconds.');
    // Allow for a cold conductor, session renewal, and provider execution.
    return 120000;
  }

  function unwrap(data) {
    // WEB4 data controllers may wrap their OASISResult in an outer result object.
    return data?.result && typeof data.result === 'object' && 'isError' in data.result ? data.result : data;
  }

  function catalogue(data) {
    const result = unwrap(data);
    if (result?.isError || !Array.isArray(result?.result) || result.result.length > 128)
      throw new Error('WEB4 returned no valid hosted provider catalogue.');
    const seen = new Set();
    return result.result.map(source => {
      if (!source || typeof source.provider !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(source.provider) || seen.has(source.provider) ||
          ['Default', 'None'].includes(source.provider) || typeof source.available !== 'boolean' ||
          typeof source.queryOnly !== 'boolean' || typeof source.federationAvailable !== 'boolean')
        throw new Error('WEB4 returned an invalid or duplicate hosted source.');
      seen.add(source.provider);
      const rows = source.examples ?? [];
      if (!Array.isArray(rows) || rows.length > 8) throw new Error('Invalid hosted examples.');
      const ids = new Set();
      const examples = rows.map(row => {
        if (!row || typeof row.id !== 'string' || !/^[A-Za-z0-9-]{1,40}$/.test(row.id) || ids.has(row.id) ||
            typeof row.label !== 'string' || !row.label.trim() || row.label.length > 100 || /[\u0000-\u001f\u007f-\u009f]/.test(row.label))
          throw new Error('Invalid hosted example identity.');
        ids.add(row.id);
        const request = parse(JSON.stringify(row.request));
        const operation = row.operation ?? 'Rows';
        if (!['Rows', 'Federation'].includes(operation) ||
            row.available !== undefined && typeof row.available !== 'boolean')
          throw new Error('Invalid hosted example operation or availability.');
        if (operation === 'Rows') {
          if (request.provider !== source.provider) throw new Error('Hosted example changed its provider scope.');
        } else if (request.scope !== 'Named' || !Array.isArray(request.providers) ||
            request.providers.length < 2 || request.providers.length > 8 ||
            request.providers.some(provider => typeof provider !== 'string' || !provider || provider.length > 40) ||
            new Set(request.providers).size !== request.providers.length || !request.providers.includes(source.provider) ||
            !request.source || Array.isArray(request.source) || typeof request.source !== 'object' ||
            request.source.provider != null || request.enableContinuation === true || request.cursor != null ||
            request.identityMode !== 'PreserveCopies') {
          throw new Error('Hosted federation changed its explicit provider scope.');
        }
        const text = typeof row.text === 'string' && row.text.length <= 4096 ? row.text : null;
        return { id: row.id, label: row.label, request, operation, available: row.available !== false, text };
      });
      return { provider: source.provider, available: source.available, queryOnly: source.queryOnly,
        federationAvailable: source.federationAvailable, textKeyProfile: source.textKeyProfile, examples };
    });
  }

  function profileChoices(source, sources) {
    if (!source?.available) return [];
    const ordinary = providers.includes(source.provider) ? Object.entries(presets)
      .filter(([id]) => id !== 'federation' || providers.every(provider => sources.some(row =>
        row.provider === provider && row.available && row.federationAvailable)))
      .map(([id, label]) => ({ id, label })) : [];
    const labels = new Map();
    for (const row of source.examples) labels.set(row.label, (labels.get(row.label) ?? 0) + 1);
    return ordinary.concat(source.examples.map(row => {
      const disabled = row.available === false || row.operation === 'Federation' &&
        (!source.federationAvailable || !row.request.providers.every(provider => sources.some(target =>
          target.provider === provider && target.available && target.federationAvailable)));
      const label = labels.get(row.label) > 1 ? `${row.label} · ${row.id}` : row.label;
      return { id: 'host:' + row.id, label: label + (disabled ? ' (unavailable)' : ''), disabled };
    }));
  }

  function profilePreset(source, id) {
    if (!source?.available) throw new Error('The hosted source is unavailable.');
    if (!id.startsWith('host:')) {
      const builtIn = preset(id, source.provider);
      if (root.CqlDemoPreparation?.sampleRecipe) builtIn.preparation = root.CqlDemoPreparation.sampleRecipe(id, source.provider);
      return builtIn;
    }
    const example = source.examples.find(row => 'host:' + row.id === id);
    if (!example) throw new Error('Choose a configured hosted example.');
    if (example.available === false || example.operation === 'Federation' && !source.federationAvailable)
      throw new Error('The hosted example is unavailable.');
    // Operation selects from two fixed WEB4 routes; the server cannot supply a URL.
    const selected = { path: example.operation === 'Federation' ? 'data/query-cql/federation' : 'data/query-cql',
      body: parse(JSON.stringify(example.request)) };
    if (root.CqlDemoPreparation) selected.preparation = root.CqlDemoPreparation.recipe(source, example);
    return selected;
  }

  function init({ getToken, getBase, getIdentity = getToken, ensureAccessToken = async () => getToken(), request = null, wait, canPrepare = () => false, onCatalogueChanged = () => {}, onPreparedCopy = () => {} }) {
    const $ = id => document.getElementById(id);
    let controller = null;
    let generation = 0;
    let endpoint = '';
    let namedScalar = null;
    let sessionIdentity = null;
    let sessionBase = null;
    let sources = null;
    let discovery = null;
    let preparation = null;
    let preparing = false;
    let compiling = null;

    function note(message, error = false) {
      $('cql-note').textContent = message;
      $('cql-note').className = error ? 'note err' : 'note';
    }

    function controls() {
      const busy = controller !== null || preparing || compiling !== null;
      for (const id of ['cql-compile', 'cql-run-text']) $(id).disabled = busy || discovery !== null || !getToken();
      const ready = sources !== null && endpoint !== '';
      $('cql-load-text-example').disabled = busy || discovery !== null || !getToken() || !ready;
      $('cql-run').disabled = busy || discovery !== null || !getToken() || !ready;
      $('cql-cancel').disabled = controller === null;
      $('cql-preset').disabled = busy || !ready || discovery !== null;
      $('cql-provider').disabled = busy || sources === null || discovery !== null;
      $('cql-reset').disabled = busy || !ready || discovery !== null;
      $('cql-refresh').disabled = busy || discovery !== null || !getToken();
      $('cql-prepare').hidden = !preparation;
      $('cql-prepare').textContent = preparation?.kind === 'samples' ? 'PREPARE MY SAMPLE RECORDS' : 'PREPARE MY MONGO RECORDS';
      $('cql-prepare-panel').hidden = !preparation;
      $('cql-prepare').disabled = busy || discovery !== null || !getToken() || !preparation || !canPrepare() || !request;
      $('cql-request').readOnly = busy || !ready;
    }

    function loadPreset() {
      namedScalar = null;
      const selected = sources?.find(row => row.provider === $('cql-provider').value);
      if (!selected || !profileChoices(selected, sources).some(choice => !choice.disabled)) {
        preparation = null;
        endpoint = ''; $('cql-request').value = ''; $('cql-endpoint').textContent = '';
        controls(); return;
      }
      const chosen = profilePreset(selected, $('cql-preset').value);
      preparation = chosen.preparation ?? null;
      endpoint = chosen.path;
      $('cql-endpoint').textContent = 'POST /api/' + endpoint;
      $('cql-request').value = JSON.stringify(chosen.body, null, 2);
      $('cql-results').replaceChildren();
      $('cql-response').textContent = 'Run a query to see the actual API response.';
      note('Edit the JSON, then run. Provider capabilities and access are checked by WEB4.');
      controls();
    }

    function chooseProvider() {
      const selected = sources?.find(row => row.provider === $('cql-provider').value);
      $('cql-preset').replaceChildren();
      const choices = profileChoices(selected, sources ?? []);
      for (const choice of choices) {
        const option = new Option(choice.label, choice.id);
        option.disabled = !!choice.disabled;
        $('cql-preset').add(option);
      }
      $('cql-preset').value = choices.find(choice => !choice.disabled)?.id ?? '';
      loadPreset();
    }

    function render(result, scalarAlias, onSnapshot = null) {
      const payload = result.result;
      $('cql-response').textContent = JSON.stringify(result, null, 2);
      if (payload && Object.hasOwn(payload, 'value')) {
        note(`${payload.provider} · ${scalarAlias ?? payload.operation}: ${payload.value}`);
        return;
      }
      if (!payload || !Array.isArray(payload.rows)) throw new Error('The API returned no CQL rows envelope. See the response.');
      const joined = payload.version === 'cql-join-v1';
      const showRightMatch = joined && payload.kind === 'Left';
      const showPairSource = joined && payload.kind === 'Full';
      const columns = (joined || ['cql-projection-v1', 'cql-grouped-v1', 'cql-composition-v1', 'cql-projected-set-v1', 'cql-set-projection-v1'].includes(payload.version))
        ? payload.columns : null;
      const provenance = payload.provenance;
      if (provenance !== undefined && (!Array.isArray(provenance) || provenance.length !== payload.rows.length ||
          provenance.some(source => !source || !['Virtual', 'Materialized'].includes(source.representation))))
        throw new Error('The API returned incomplete row provenance.');
      const table = document.createElement('table');
      const header = table.createTHead().insertRow();
      const labels = columns ? columns.map(column => column.alias) : ['Provider', 'Name', 'Description', 'Version', 'ID', 'Metadata'];
      if (showRightMatch) labels.push('Matched');
      if (showPairSource) labels.push('Source rows');
      if (provenance) labels.push('Source');
      const showSnapshot = !!onSnapshot && provenance?.some(row => row.representation === 'Virtual');
      if (showSnapshot) labels.push('Snapshot');
      for (const label of labels) {
        const th = document.createElement('th');
        th.textContent = label;
        header.append(th);
      }
      const tbody = table.createTBody();
      for (const [index, item] of payload.rows.entries()) {
        if (columns) {
          const tr = tbody.insertRow();
          for (const value of joined ? item.values : item) tr.insertCell().textContent = value === null ? 'NULL' : String(value);
          if (showRightMatch) tr.insertCell().textContent = item.hasRight ? 'Yes' : 'No';
          if (showPairSource) tr.insertCell().textContent = item.hasLeft
            ? (item.hasRight ? 'Both' : 'Left only') : 'Right only';
          if (provenance) {
            const source = provenance[index];
            tr.insertCell().textContent = source.representation === 'Virtual'
              ? (source.alsoMaterialized ? 'Live mapping · stored copy exists' : 'Live mapping')
              : 'Stored Holon';
            if (showSnapshot) {
              const action = tr.insertCell();
              if (source.representation === 'Virtual' && !source.alsoMaterialized) {
                const save = document.createElement('button');
                save.type = 'button';
                save.className = 'ghost';
                save.textContent = 'Save snapshot';
                save.addEventListener('click', () => onSnapshot(source, item[0], save));
                action.append(save);
              }
            }
          }
          continue;
        }
        const row = item.selected ? item.selected.row : item;
        const provider = item.selected ? item.selected.provider : payload.provider;
        const tr = tbody.insertRow();
        for (const value of [provider, row.name, row.description, row.version, row.id, JSON.stringify(row.metadata ?? {})]) {
          tr.insertCell().textContent = String(value ?? ''); // Stored text must never become HTML.
        }
      }
      $('cql-results').replaceChildren(table);
      note(`${payload.rows.length} returned rows · ${payload.provider || payload.providers?.join(', ') || 'federated response'}. ` +
        'Copies and selection details are available in the full response below.');
    }

    async function run(retry) {
      if (controller || preparing || compiling || discovery || !getToken() || !endpoint) return;
      const identity = getIdentity();
      const base = getBase();
      const requestText = $('cql-request').value;
      const mapping = $('cql-virtual-mapping')?.value;
      if (retry && (retry.identity !== identity || retry.base !== base || retry.endpoint !== endpoint ||
          retry.requestText !== requestText || retry.mapping !== mapping)) {
        note('The query or session changed. Select Run to start a new request.', true);
        return;
      }
      let body;
      let requestPath;
      let timeoutMilliseconds;
      try {
        ({path: requestPath, body} = withVirtualMapping(parse(requestText), endpoint, mapping));
        timeoutMilliseconds = requestTimeout(body);
      }
      catch (error) { note(error.message, true); return; }

      const scalarAlias = namedScalar?.request === $('cql-request').value ? namedScalar.alias : undefined;
      const current = ++generation;
      const requestKey = retry?.requestKey ?? crypto.randomUUID();
      const retryRequest = { identity, base, endpoint, requestText, mapping, requestKey };
      $('cql-operation').textContent = `Idempotency-Key: ${requestKey}\nOperation ID: awaiting API response`;
      const pending = new AbortController();
      controller = pending;
      let timedOut = false;
      const timeout = setTimeout(() => { timedOut = true; pending.abort(); }, timeoutMilliseconds);
      controls();
      $('cql-results').replaceChildren();
      $('cql-response').textContent = '';
      const done = wait?.start('Executing the CQL query on WEB4…', () => run(retryRequest));
      note('Executing on WEB4…');
      try {
        const token = await ensureAccessToken();
        if (current !== generation || identity !== getIdentity() || base !== getBase()) return;
        const response = await fetch(`${base}/api/${requestPath}`, {
          method: 'POST', signal: pending.signal,
          headers: { Accept: 'application/json', 'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token, 'Idempotency-Key': requestKey },
          body: JSON.stringify(body)
        });
        const operationId = response.headers.get('X-OASIS-Operation-Id');
        if (current === generation) $('cql-operation').textContent =
          `Idempotency-Key: ${requestKey}\nOperation ID: ${operationId || 'not supplied / not exposed by this host'}`;
        const data = await response.json();
        // A response from a former identity/environment must never be displayed in a new session.
        if (current !== generation || identity !== getIdentity() || base !== getBase()) return;
        const result = unwrap(data);
        $('cql-response').textContent = JSON.stringify(data, null, 2);
        if ((endpoint === 'data/query-cql/scalar' || body.resultOperation) && result?.errorCode === 'CQL_EMPTY_SEQUENCE') {
          note('No records matched. This aggregate needs at least one value.');
          return;
        }
        if (!response.ok || !result || result.isError) {
          throw new Error(`HTTP ${response.status}${result?.errorCode ? ' · ' + result.errorCode : ''}: ` +
            (result?.message || data?.message || 'The API rejected this query.'));
        }
        const canSnapshot = requestPath === 'data/query-cql/projection/mixed' && canPrepare() &&
          typeof request === 'function' && result.result?.canPrepareSnapshot === true;
        render(result, scalarAlias, canSnapshot ? (source, id, button) => {
          const stillCurrent = () => current === generation && identity === getIdentity() && base === getBase();
          if (button.disabled || controller || !stillCurrent()) return;
          const operationId = crypto.randomUUID();
          const prepareRequestKey = crypto.randomUUID();
          let prepared;
          let inFlight = false;
          button.disabled = true;
          const save = async () => {
            if (inFlight || controller || !stillCurrent()) return;
            inFlight = true;
            button.setAttribute('aria-busy', 'true');
            const done = wait?.start(prepared ? 'Saving the private snapshot…' : 'Preparing the selected row…', () => void save());
            try {
              if (!prepared) {
                const reply = await request('POST', 'native-data/virtual-mappings/snapshot/prepare',
                  { provider: source.provider, mappingId: source.mappingId, rowId: id, query: virtualSnapshotQuery(body) },
                  { preserveMetadata: true, requestKey: prepareRequestKey });
                if (!stillCurrent()) return;
                if (reply.result?.id !== id || reply.result.isPublic !== false)
                  throw new Error('WEB4 did not prepare the expected private snapshot.');
                prepared = reply.result;
              }
              done?.stage?.('Saving the private snapshot…');
              const saved = await request('POST', 'data/save-holon', { holon: prepared, providerType: result.result.provider,
                operationId, expectedRevisions: { [id]: null }, saveChildren: false, recursive: false });
              if (!stillCurrent()) return;
              if (saved?.isSaved !== true || saved.result?.id !== id || saved.result.isPublic !== false)
                throw new Error('WEB4 did not acknowledge the private snapshot.');
              button.textContent = 'Snapshot saved';
              note('Private snapshot saved. Run the query again to see that a stored copy exists.');
            } catch (error) {
              if (stillCurrent()) { note(error.message, true); done?.(error); }
            } finally {
              done?.();
              inFlight = false;
              button.removeAttribute('aria-busy');
            }
          };
          void save();
        } : null);
      } catch (error) {
        if (current === generation) {
          const detail = timedOut ? 'The CQL query timed out. Try again.' : pending.signal.aborted
            ? 'Request cancelled. Server work may already have executed.' : error.message;
          note(detail, true);
          if (timedOut || !pending.signal.aborted) done?.(new Error(detail));
        }
      } finally {
        done?.();
        clearTimeout(timeout);
        if (current === generation) { controller = null; controls(); }
      }
    }

    async function syncAuth(force = false) {
      const token = getToken(); const identity = getIdentity(); const base = getBase();
      if (!force && identity === sessionIdentity && base === sessionBase && (sources !== null || discovery)) return discovery?.settled;
      generation++;
      controller?.abort();
      controller = null;
      compiling?.abort();
      compiling = null;
      discovery?.abort(); discovery = null;
      if (force || sessionIdentity !== identity || sessionBase !== base) {
        clearVirtualMapping($('cql-virtual-mapping'), $('cql-saved-mapping'), $('cql-mapping-note'));
        const savedMappings = $('cql-saved-mapping');
        if (savedMappings) { savedMappings.replaceChildren(); savedMappings.hidden = true; }

        $('cql-results').replaceChildren();
        $('cql-response').textContent = '';
        $('cql-operation').textContent = '';
      }
      sessionIdentity = identity; sessionBase = base; sources = null; endpoint = '';
      namedScalar = null;
      $('cql-provider').replaceChildren(); $('cql-preset').replaceChildren();
      $('cql-request').value = ''; $('cql-endpoint').textContent = '';
      $('cql-sources').textContent = '';
      controls();
      onCatalogueChanged();
      if (!token) { note('Start a demo session or sign in above to load live providers.'); return; }
      const current = generation;
      const pending = new AbortController(); discovery = pending;
      pending.settled = new Promise(resolve => { pending.settle = resolve; });
      const timeout = setTimeout(() => pending.abort(new DOMException('Provider discovery timed out.', 'TimeoutError')), 120000);
      const done = wait?.start('Checking which WEB4 providers are available…', () => syncAuth(true));
      note('Loading hosted provider availability…'); controls();
      try {
        const access = await ensureAccessToken();
        if (current !== generation || identity !== getIdentity() || base !== getBase()) return;
        const response = await fetch(`${base}/api/data/query-cql/providers?examplesVersion=2`, {
          signal: pending.signal, redirect: 'error', cache: 'no-store',
          headers: { Accept: 'application/json', Authorization: 'Bearer ' + access }
        });
        const data = await response.json();
        if (current !== generation || identity !== getIdentity() || base !== getBase()) return;
        const result = unwrap(data);
        if (!response.ok || result?.isError)
          throw new Error(`Provider discovery failed: HTTP ${response.status} · ${result?.errorCode || 'CQL_CATALOGUE_UNAVAILABLE'}`);
        sources = catalogue(result);
        for (const source of sources) {
          const playable = profileChoices(source, sources).length > 0;
          const option = new Option(source.provider + (!source.available ? ' · unavailable' : !playable ? ' · examples pending' : ''), source.provider);
          option.disabled = !playable; $('cql-provider').add(option);
        }
        const first = sources.find(source => source.available && source.examples.length) ||
          sources.find(source => profileChoices(source, sources).length);
        $('cql-sources').textContent = `${sources.filter(source => source.available).length} available hosted sources. ` +
          'Separate local demo links are below. Refresh to recheck availability.';
        if (first) { $('cql-provider').value = first.provider; chooseProvider(); }
        else note('No hosted demo query is ready. Refresh providers to recheck.', true);
      } catch (error) {
        if (current === generation) {
          const detail = pending.signal.reason?.name === 'TimeoutError' ? pending.signal.reason : error;
          note(detail.message, true);
          done?.(detail);
        }
      } finally {
        done?.();
        pending.settle();
        clearTimeout(timeout);
        if (current === generation) {
          discovery = null;
          controls();
          onCatalogueChanged();
        }
      }
    }

    async function prepareRecords() {
      if (preparing || compiling || controller || discovery || !preparation || !request || !getToken() || !canPrepare()) return;
      const identity = getIdentity(); const base = getBase(); const current = ++generation;
      const isCurrent = () => current === generation && identity === getIdentity() && base === getBase();
      preparing = true; controls();
      $('cql-operation').textContent = '';
      const samples = preparation.kind === 'samples';
      const stage = samples ? 'Saving your private sample records (Espresso and Green Tea)…' : 'Preparing private Mongo snapshots from the configured example…';
      note(stage);
      const done = wait?.start(stage);
      let failure;
      try {
        await ensureAccessToken();
        if (!isCurrent()) return;
        const result = await root.CqlDemoPreparation[samples ? 'prepareSamples' : 'prepare']({ recipe: preparation,
          request: (path, body, options) => request('POST', path, body, options), storage: root.localStorage, base,
          isCurrent, randomUUID: () => crypto.randomUUID(),
          preserveScalars: root.CqlLosslessMetadata?.supported === true });
        if (isCurrent()) {
          if (!samples && result.copies.length) onPreparedCopy(preparation.provider, result.copies[0]);
          if (result.pairedRequest) $('cql-request').value = JSON.stringify(result.pairedRequest, null, 2);
          note(`${result.saved} saved · ${result.existing} already prepared. ` +
            (result.legacy ? `${result.legacy} earlier copies kept as they were, without native fields. ` : '') +
            (result.pairedRequest ? 'The query now includes your private snapshot IDs. ' : '') +
            (samples ? 'Run the query to see your sample records.' : 'Run the federation query to inspect both providers.'));
          $('cql-operation').textContent = result.keys.length ? 'Acknowledged save request keys: ' + result.keys.join(', ') : 'Existing records were left unchanged.';
        }
      } catch (error) { failure = error; if (isCurrent()) note(error.message, true); }
      finally { done?.(failure); preparing = false; controls(); }
    }

    $('cql-prepare').addEventListener('click', prepareRecords);
    $('cql-provider').addEventListener('change', chooseProvider);
    $('cql-preset').addEventListener('change', loadPreset);
    $('cql-reset').addEventListener('click', loadPreset);
    $('cql-run').addEventListener('click', () => run());
    $('cql-cancel').addEventListener('click', () => controller?.abort());
    $('cql-refresh').addEventListener('click', () => syncAuth(true));
    for (const [key, example] of Object.entries(localOraclePresets))
      $('cql-oracle-preset').add(new Option(example.label, key));
    function chooseOracleExample() {
      const example = localOraclePreset($('cql-oracle-preset').value);
      $('cql-oracle-open').href = example.url;
      $('cql-oracle-note').textContent = `${example.expectedRows} expected physical copies · MongoDB + Oracle · local native demo.`;
    }
    $('cql-oracle-preset').addEventListener('change', chooseOracleExample);
    chooseOracleExample();
    const ready = syncAuth();
    function publicExampleFor(source, selectedPreset = null) {
      if (!source?.available || discovery || !getToken()) return null;
      const example = source.examples?.find(row =>
        (selectedPreset === null || 'host:' + row.id === selectedPreset) &&
        ['public-records', 'public-posts', 'public-subset'].includes(row.id) &&
        row.available !== false && row.operation === 'Rows' &&
        row.text);
      return example ? { provider: source.provider, request: example.request, text: example.text } : null;
    }

    function selectedPublicExample() {
      const source = sources?.find(row => row.provider === $('cql-provider').value);
      return publicExampleFor(source, $('cql-preset').value);
    }

    function availableQuestionProviders() {
      return (sources ?? []).filter(source => publicExampleFor(source)).map(source => source.provider);
    }

    function availablePointLookupProviders(storedProviders) {
      return (sources ?? []).filter(source => source.available && (storedProviders.includes(source.provider) ||
        publicExampleFor(source)?.request?.filters?.[0]?.scalar === 'Guid')).map(source => source.provider);
    }

    function availableRoutedLookupProviders(stores) {
      return stores.filter(provider => sources?.some(source => source.provider === provider &&
        source.available && source.federationAvailable && !source.queryOnly));
    }

    function publicQuestionExample(provider) {
      if (provider) return publicExampleFor(sources?.find(source => source.provider === provider));
      const selected = selectedPublicExample();
      if (selected) return selected;
      for (const source of sources ?? []) {
        const example = publicExampleFor(source);
        if (example) return example;
      }
      return null;
    }

    for (const example of ['grouped', 'grouped-distinct', 'join', 'distinct-count', 'child-join', 'version-join', 'length', 'boolean', 'computed', 'cte', 'derived', 'staged-set', 'tuple-distinct', 'entity-set-selection', 'late-set-composition', 'top', 'timestamp']) {
      $('cql-load-' + example + '-example').addEventListener('click', () => {
        if (['computed','cte','derived','staged-set','tuple-distinct','entity-set-selection', 'late-set-composition'].includes(example))
          clearVirtualMapping($('cql-virtual-mapping'), $('cql-saved-mapping'), $('cql-mapping-note'));
        const editor = $('cql-text');
        editor.value = $('cql-' + example + '-example').textContent.trim();
        $('cql-text-parameters').value = '{}';
        editor.focus();
        note('Review the example, then preview its request.');
      });
    }

    $('cql-load-parameter-example').addEventListener('click', () => {
      clearVirtualMapping($('cql-virtual-mapping'), $('cql-saved-mapping'), $('cql-mapping-note'));
      const chosen = $('cql-provider').value;
      const from = ['MongoDBOASIS', 'SQLLiteDBOASIS', 'Neo4jOASIS'].includes(chosen) ? chosen : 'MongoDBOASIS';
      $('cql-text').value = 'SELECT Id, Name FROM ' + from + ' WHERE Name = @name AND Version >= @minimum ORDER BY Name LIMIT 10';
      $('cql-text-parameters').value = JSON.stringify({ name: 'Coffee', minimum: 2 }, null, 2);
      $('cql-text-parameters').focus();
      note('Review the query and its parameters, then preview the request.');
    });

    $('cql-load-text-example').addEventListener('click', () => {
      try {
        const example = selectedPublicExample();
        if (!example) throw new Error('This provider has no SQL-like public example on this host.');
        $('cql-text').value = example.text;
        $('cql-text-parameters').value = '{}';
        clearVirtualMapping($('cql-virtual-mapping'), $('cql-saved-mapping'), $('cql-mapping-note'));
        note('Review the SQL-like example, then preview its request.');
      } catch (error) { note(error.message, true); }
    });

    // The server owns the SQL-like language: it compiles the text and the page only shows and runs the result.
    async function compileText(text, parameters, signal) {
      const identity = getIdentity(); const base = getBase();
      const access = await ensureAccessToken();
      signal.throwIfAborted();
      const response = await fetch(`${base}/api/data/query-cql/sql`, {
        method: 'POST', redirect: 'error', signal,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json',
          Authorization: 'Bearer ' + access, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ query: text, parameters, execute: false })
      });
      const data = await response.json().catch(() => null);
      const result = data && unwrap(data);
      if (identity !== getIdentity() || base !== getBase()) throw new Error('The sandbox session changed. Try again.');
      if (!response.ok || !result?.result?.path || !result.result.body)
        throw new Error(result?.message || result?.title || `WEB4 could not compile the query (HTTP ${response.status}).`);
      return result.result;
    }

    function showCompiled(query) {
      $('cql-provider').value = query.body.providers?.[0] ?? query.body.provider;
      chooseProvider();
      preparation = null;
      endpoint = query.path;
      $('cql-endpoint').textContent = 'POST /api/' + endpoint;
      $('cql-request').value = JSON.stringify(query.body, null, 2);
      namedScalar = query.scalarAlias ? { request: $('cql-request').value, alias: query.scalarAlias } : null;
      note('Review the compiled request, then run it on WEB4.');
      controls();
    }

    async function loadText(text, parameters = {}, isCurrent = () => true) {
      if (!getToken()) throw new Error('Sign in first to compile and run a query.');
      if (compiling || controller || preparing || discovery)
        throw new Error('Wait for the current WEB4 query action to finish before compiling.');
      const editor = $('cql-text'), parameterInput = $('cql-text-parameters'), mapping = $('cql-virtual-mapping');
      const initial = [editor.value, parameterInput.value, mapping.value];
      const pending = new AbortController();
      compiling = pending;
      controls();
      try {
        const signal = AbortSignal.any([pending.signal, AbortSignal.timeout(120000)]);
        const compiled = await compileText(text, parameters, signal);
        if (pending.signal.aborted || !isCurrent()) return false;
        if ([editor.value, parameterInput.value, mapping.value].some((value, index) => value !== initial[index]))
          throw new Error('The query, parameters or mapping changed. Preview the current query again.');
        showCompiled(compiled);
        return true;
      } catch (error) {
        if (pending.signal.aborted || !isCurrent()) return false;
        throw error;
      } finally {
        if (compiling === pending) {
          compiling = null;
          controls();
        }
      }
    }
    for (const [id, execute] of [['cql-compile', false], ['cql-run-text', true]]) {
      const button = $(id);
      const activate = async () => {
        if (button.disabled) return;
        const done = wait?.start('Compiling the SQL query on WEB4…', activate);
        try {
          const parameterText = $('cql-text-parameters').value.trim();
          if (parameterText.length > 16384) throw new Error('Parameter JSON may contain up to 16,384 characters.');
          const parameters = JSON.parse(parameterText || '{}');
          if (!parameters || Array.isArray(parameters) || typeof parameters !== 'object')
            throw new Error('Query parameters must be a JSON object.');
          const compiled = await loadText($('cql-text').value, parameters);
          done?.();
          if (compiled && execute) await run();
        } catch (error) {
          note(error.message, true);
          done?.(error);
        }
      };
      button.addEventListener('click', activate);
    }
    return { syncAuth, ready, loadText, selectedPublicExample, publicQuestionExample,
      clearVirtualMapping: () => clearVirtualMapping($('cql-virtual-mapping'), $('cql-saved-mapping'), $('cql-mapping-note')),
      availableQuestionProviders, availablePointLookupProviders, availableRoutedLookupProviders };
  }

  const api = { providers, presets, preset, parse, withVirtualMapping, clearVirtualMapping, virtualSnapshotQuery, requestTimeout, unwrap, catalogue, profileChoices, profilePreset,
    localOraclePresets, localOraclePreset, init };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CqlPlayground = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
