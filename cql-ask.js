// Free-text drafting runs on WEB4 (POST api/data/query-cql/ask); this file only drives the page.
(function (root) {
  'use strict';

  const databaseProviders = ['MongoDBOASIS', 'SQLLiteDBOASIS', 'Neo4jOASIS'];

  function init({ playground, isSandbox, getIdentity, getBase, ensureAccessToken, wait = { run: async (_label, _button, work) => { try { await work(); } catch { /* The action already displays its error. */ } } } }) {
    const $ = id => document.getElementById(id);
    const status = $('ask-status');
    const generate = $('ask-generate');
    const preview = $('ask-preview');
    let draft, activeExample;
    const questionInput = $('ask-question');
    let questionVersion = 0;
    const selectedMapping = () => $('cql-virtual-mapping')?.value.trim().toLowerCase() ?? '';
    const selectedProvider = () => $('cql-provider')?.value ?? '';
    function mappingScope(mappingId, provider) {
      if (!mappingId) return null;
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(mappingId) ||
          /^0{8}(?:-0{4}){3}-0{12}$/.test(mappingId))
        throw new Error('Select a valid saved virtual mapping in the CQL Playground first.');
      if (!databaseProviders.includes(provider))
        throw new Error('Select MongoDBOASIS, SQLLiteDBOASIS or Neo4jOASIS for this mapped draft.');
      return { mappingId, provider };
    }
    function sourceChanged() {
      clearDraft();
      status.textContent = 'The selected mapping changed. Draft a new query.';
    }
    $('cql-virtual-mapping')?.addEventListener('input', sourceChanged);
    $('cql-virtual-mapping')?.addEventListener('change', sourceChanged);
    $('cql-saved-mapping')?.addEventListener('change', sourceChanged);
    $('cql-provider')?.addEventListener('change', () => {
      if (selectedMapping() || draft?.mappingId) sourceChanged();
    });


    const exampleProvider = $('ask-example-provider');
    const pointLookup = $('ask-point-lookup-providers');
    const scopeMode = $('ask-scope-mode');
    const rowSearch = () => scopeMode?.value === 'rows';
    const pointProviders = () => Array.from(pointLookup.selectedOptions, option => option.value);
    pointLookup.addEventListener('change', () => {
      activeExample = null;
      clearDraft();
      status.textContent = '';
    });
    scopeMode?.addEventListener('change', () => {
      activeExample = null;
      clearDraft();
      status.textContent = '';
      refreshExampleProviders();
    });
    function refreshExampleProviders() {
      const selected = exampleProvider.value;
      const options = [['', 'Any ready provider'], ...playground.availableQuestionProviders().map(provider => [provider, provider])];
      exampleProvider.replaceChildren(...options.map(([value, label]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        return option;
      }));
      if (options.some(([value]) => value === selected)) exampleProvider.value = selected;
      const selectedPoints = new Set(pointProviders());
      const pointOptions = rowSearch()
        ? playground.availableRowSearchProviders([...databaseProviders, 'SQLServerDBOASIS'])
        : playground.availablePointLookupProviders([...databaseProviders, 'SQLServerDBOASIS']);
      const tip = $('ask-point-lookup-tip');
      if (tip) tip.textContent = rowSearch()
        ? 'Select up to eight compatible providers, then describe the rows you want to find.'
        : 'Select two to eight providers and include the record GUID in your question.';
      pointLookup.replaceChildren(...pointOptions.map(provider =>
        new Option(provider, provider, false, selectedPoints.has(provider))));
      if (pointProviders().length !== selectedPoints.size) clearDraft();
    }


    function clearDraft() {
      questionVersion++;
      draft = null;
      preview.disabled = true;
      $('ask-draft').textContent = '';
    }
    questionInput.addEventListener('input', () => {
      activeExample = null;
      clearDraft();
      status.textContent = '';
    });
    $('cql-load-parameter-example')?.addEventListener('click', () => {
      const provider = $('cql-provider').value;
      if (!databaseProviders.includes(provider)) {
        $('cql-note').textContent = 'Select a ready MongoDB, SQLite or Neo4j provider before loading this example.';
        return;
      }
      $('cql-text').value = 'SELECT Id, Name, Version FROM ' + provider +
        ' WHERE Version >= @minimum AND IsActive = @active ORDER BY Name LIMIT 5';
      $('cql-text-parameters').value = JSON.stringify({ minimum: 1, active: true }, null, 2);
      $('cql-text').focus();
      $('cql-note').textContent = 'Review the query and parameter values, then preview its request.';
    });
    function editorParameters() {
      const text = $('cql-text-parameters')?.value?.trim();
      if (!text) return {};
      if (text.length > 16384) throw new Error('Parameter JSON may contain up to 16,384 characters.');
      return JSON.parse(text);
    }
    async function previewSql(runQuery) {
      try {
        await playground.loadText($('cql-text').value, editorParameters());
        if (runQuery) $('cql-run').click();
      } catch (error) {
        $('cql-note').textContent = error.message;
        throw error;
      }
    }
    $('cql-compile').addEventListener('click', () =>
      wait.run('Compiling the SQL query on WEB4…', $('cql-compile'), () => previewSql(false)));
    $('cql-run-text').addEventListener('click', () =>
      wait.run('Compiling the SQL query on WEB4…', $('cql-run-text'), () => previewSql(true)));
    $('ask-use-example').addEventListener('click', () => {
      try {
        const example = isSandbox() && playground.publicQuestionExample(exampleProvider.value);
        if (!example) throw new Error('No public query example is ready on this WEB4 host.');
        const { provider, request } = example;
        const filter = request.filters[0];
        const field = filter.field ?? 'metadata.' + filter.metadataPath[0];
        const timeout = request.maximumDurationMilliseconds;
        const keyLiteral = value => typeof value === 'string'
          ? "'" + value.replace(/'/g, "''") + "'"
          : JSON.stringify(value);
        const predicate = filter.operator === 'Equal'
          ? `${field} exactly equal to ${keyLiteral(filter.value)}`
          : `${field} matching any of these keys: ${[].concat(filter.value).map(keyLiteral).join(', ')}`;
      const question = `Show up to ${request.take} public records from ${provider} with ${predicate}.` +
          (timeout ? ` Use a query timeout of ${timeout} milliseconds.` : '');
        if (question.length > 1000) throw new Error('This example exceeds the question length limit.');
        playground.clearVirtualMapping();
        pointLookup.selectedIndex = -1;
        if (scopeMode) scopeMode.value = 'guid';
        refreshExampleProviders();
        clearDraft();
        questionInput.value = question;
        activeExample = { question, provider, request };
        questionInput.focus();
        status.textContent = 'Review the question, then select Draft query.';
      } catch (error) { status.textContent = error.message; }
    });
    async function draftQuery(context) {
      if (context.version !== questionVersion || context.identity !== getIdentity()) return;
      const { question, identity, mappingId, provider, lookup, rows, example } = context;
      if (!question || question.length > 1000 || !isSandbox()) {
        status.textContent = 'Select WEB4 Development and enter a question of up to 1,000 characters.';
        return;
      }
      const sameSession = () => isSandbox() && getIdentity() === identity;
      const sameSource = () => {
        const selected = pointProviders();
        return selectedMapping() === mappingId && (!mappingId || selectedProvider() === provider) &&
          rowSearch() === rows && selected.length === lookup.length && selected.every((name, index) => name === lookup[index]);
      };
      if (!sameSource()) return;
      clearDraft();
      const version = context.version = questionVersion;
      const current = () => sameSession() && sameSource() && version === questionVersion;
      generate.disabled = true;
      status.textContent = 'Drafting with WEB6…';
      try {
        const scope = mappingScope(mappingId, provider);
        if (rows && !lookup.length) throw new Error('Select at least one provider for a row search.');
        if (lookup.length && (scope || lookup.length > 8 || (!rows && lookup.length < 2)))
          throw new Error(rows ? 'Select one to eight providers and clear the saved mapping.'
            : 'Select two to eight providers for an ID lookup and clear the saved mapping.');
        const token = await ensureAccessToken();
        if (!current() || !token) throw new Error('Sign in to the Development sandbox first.');
        const response = await fetch(`${getBase()}/api/data/query-cql/ask`, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(lookup.length ? 180000 : 120000),
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
            'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({ question, execute: false,
            ...(lookup.length ? (rows ? { rowSearchProviders: lookup } : { pointLookupProviders: lookup }) : {}),
            ...(scope ? { provider: scope.provider, virtualMappingId: scope.mappingId } : {}),
            ...(example ? { provider: example.provider, publicExample: true } : {}) })
        });
        const result = await response.json().catch(() => null);
        if (!current()) return;
        const text = result?.result?.sql ?? result?.Result?.sql;
        if (!response.ok || !text)
          throw new Error(result?.message ?? result?.Message ?? `WEB4 could not draft a query (HTTP ${response.status}).`);
        draft = { text, identity, mappingId, provider };
        $('ask-draft').textContent = text;
        preview.disabled = false;
        status.textContent = 'Review the draft and open it in the Playground to run it.';
      } catch (error) {
        if (current()) { status.textContent = error.message; throw error; }
      } finally {
        if (!sameSession() && version === questionVersion)
          status.textContent = 'The sandbox session changed. Draft a new query.';
        else if (!sameSource() && version === questionVersion)
          status.textContent = 'The selected mapping changed. Draft a new query.';
        generate.disabled = false;
      }
    }
    generate.addEventListener('click', () => {
      const question = questionInput.value.trim();
      const context = {
        question, identity: getIdentity(), version: questionVersion, mappingId: selectedMapping(),
        provider: selectedProvider(), lookup: pointProviders(), rows: rowSearch(),
        example: activeExample?.question === question ? activeExample : null
      };
      wait.run('Drafting a CQL query with WEB6…', generate, () => draftQuery(context), true);
    });

    preview.addEventListener('click', () => {
      const selected = draft;
      const current = () => selected && draft === selected && isSandbox() && getIdentity() === selected.identity &&
        selectedMapping() === selected.mappingId && (!selected.mappingId || selectedProvider() === selected.provider);
      wait.run('Compiling the draft on WEB4…', preview, async () => {
        if (!current()) return;
        try {
          await playground.loadText(selected.text, {}, current);
          if (!current()) return;
          $('cql-text').value = selected.text;
          $('cql-text-editor').open = true;
          document.querySelector('[data-tab="cql"]').click();
          $('cql-text').focus();
        } catch (error) {
          if (current()) {
            status.textContent = error.message;
            throw error;
          }
        }
      });
    });

    function loadPrivateCopyLookup(id, providers) {
      if (!isSandbox() || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
          !Array.isArray(providers) || providers.length < 2 || providers.length > 8 ||
          new Set(providers).size !== providers.length)
        throw new Error('Choose an exact private copy and two to eight ready providers.');
      if (scopeMode) scopeMode.value = 'guid';
      refreshExampleProviders();
      const choices = new Set(Array.from(pointLookup.options, option => option.value));
      if (providers.some(provider => !choices.has(provider)))
        throw new Error('The ready provider selection changed. Select your copy again.');
      playground.clearVirtualMapping();
      clearDraft();
      activeExample = null;
      exampleProvider.value = '';
      for (const option of pointLookup.options) option.selected = providers.includes(option.value);
      pointLookup.closest('details').open = true;
      questionInput.value = 'Find the record with ID ' + id + ' across the selected providers.';
      status.textContent = 'Review the exact lookup, then select Draft query.';
    }

    return {
      refreshExampleProviders, loadPrivateCopyLookup,
      resetSession() {
        clearDraft();
        questionInput.value = '';
        pointLookup.selectedIndex = -1;
        if (scopeMode) scopeMode.value = 'guid';
        refreshExampleProviders();
        activeExample = null;
        status.textContent = '';
        $('cql-text').value = '';
      }
    };
  }
  root.CqlAsk = { init };
})(globalThis);
