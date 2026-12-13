const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
// Exercise the shipped helper rather than a separate copy of its request logic.
const html = fs.readFileSync(`${__dirname}/web4-sandbox.html`, 'utf8');
const start = html.indexOf('async function call(');
const end = html.indexOf('\n// 1 ', start);
assert.ok(start >= 0 && end > start);
function client(fetch) {
  // call() consumes the session snapshot; lifecycle behavior is tested separately.
  const access = { base: 'https://example.invalid', token: 'controlled-token' };
  const session = { accessContext: async () => access,
    assertContext: observed => assert.equal(observed, access) };
  const context = vm.createContext({fetch, session, CqlLosslessMetadata:require('./lossless-metadata.js'),
    crypto:{randomUUID:()=> 'new-key'}});
  vm.runInContext(html.slice(start, end), context);
  return context.call;
}
function response(status, data, operation) {
  return {ok:status === 200, status, headers:{get:()=> operation}, json:async()=> data};
}
test('save uses the same explicit operation key and bearer, without modifying the body', async()=> {
  let request;
  const call = client(async(url, init)=> {request={url,init};return response(200,{result:{isError:false,result:{id:'saved'}}});});
  const body={operationId:'write-key',holon:{name:'Coffee'}};
  assert.equal((await call('POST','data/save-holon',body)).result.id,'saved');
  assert.equal(request.init.headers['Idempotency-Key'],'write-key');
  assert.equal(request.init.headers.Authorization,'Bearer controlled-token');
  assert.equal(request.init.body,JSON.stringify(body));
});
test('a request without a write operation receives an explicit key', async()=> {
  const call=client(async(url,init)=> {assert.equal(init.headers['Idempotency-Key'],'new-key');return response(200,{result:[]});});
  await call('GET','sandbox/refusals');
});
test('transport uncertainty retains the key and never retries the provider', async()=> {
  let attempts=0;
  const call=client(async()=> {attempts++;throw new Error('Connection lost');});
  await assert.rejects(call('POST','data/save-holon',{operationId:'uncertain-key'}),/uncertain-key.*Outcome unknown/);
  assert.equal(attempts,1);
});
test('accounting rejection retains the key and server operation identity',async()=> {
  const call=client(async()=> response(503,{message:'Settlement pending',operationId:'body-op'},'header-op'));
  await assert.rejects(call('POST','data/save-holon',{operationId:'write-key'}),/Settlement pending.*write-key.*header-op/);
});

for (const captured of [true, false]) test(`failover display uses only this response's diagnostics (captured=${captured})`, async()=> {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {value:'MongoDBOASIS', innerHTML:'',
      addEventListener:(_, handler)=> {elements.get(id).handler=handler;}});
    return elements.get(id);
  };
  let refusalReads = 0;
  const calls = [];
  const context = vm.createContext({$:element, holonId:'owned-record',
    performance:{now:()=>1}, esc:value=>String(value), setNote:()=>{},
    api:()=> {throw new Error('Shared status must never provide per-request route evidence.');},
    call:async(method,path)=> {
      calls.push(path);
      if (path === 'sandbox/refusals') return {result:{MongoDBOASIS:refusalReads++}};
      if (path !== 'data/load-holon') throw new Error('Unexpected operation');
      return {result:{id:'owned-record',name:'Coffee'}, metaData:captured ? {
        hyperDriveFailoverDiagnostic:JSON.stringify({SelectedProvider:'SQLLiteDBOASIS',marker:'this-failover'}),
        hyperDriveRoute:JSON.stringify({InitialProvider:'MongoDBOASIS',ServingProvider:'SQLLiteDBOASIS',marker:'this-route'})
      } : {}};
    }});
  const from = html.indexOf("$('fo-load').addEventListener('click'");
  const to = html.indexOf('// Import Your Data',from);
  assert.ok(from >= 0 && to > from);
  vm.runInContext(html.slice(from,to),context);
  await element('fo-load').handler();
  assert.equal(element('fo-load').disabled,false);
  assert.deepEqual(calls,['sandbox/refusals','data/load-holon','sandbox/refusals']);
  assert.equal(element('fo-trace').innerHTML.includes('this-route'),captured);
  assert.equal(element('fo-trace').innerHTML.includes('this-failover'),captured);
});


test('virtual mappings use supported saved connections and configured sandbox samples', () => {
  const start = html.indexOf('function virtualConnectionName()');
  const end = html.indexOf('function virtualSourceContext()', start);
  assert.ok(start >= 0 && end > start);
  let provider = 'Neo4jOASIS', mode = 'own', sandbox = false, saved = 'warehouse';
  const ctx = vm.createContext({native: () => provider, importMode: () => mode,
    isSandbox: () => sandbox, savedName: () => saved});
  vm.runInContext(html.slice(start, end), ctx);
  assert.equal(ctx.virtualConnectionName(), 'warehouse');
  for (const source of ['MongoDBOASIS', 'LocalFileOASIS', 'NATSJetStreamOASIS', 'CloudflareD1OASIS', 'LitestreamOASIS', 'TigrisOASIS', 'NostrOASIS', 'MatrixOASIS', 'DenoDeployOASIS', 'EthereumOASIS', 'MemcachedOASIS', 'CloudflareOASIS', 'DaprOASIS', 'DruidOASIS', 'AppwriteOASIS', 'NetlifyBlobsOASIS', 'WakuOASIS', 'OptimismOASIS', 'BaseOASIS', 'BlueSkyOASIS', 'BitcoinOASIS', 'TablelandOASIS', 'XRPLOASIS', 'StellarOASIS', 'NEAROASIS', 'AlgoliaOASIS', 'UrbitOASIS', 'AptosOASIS', 'SuiOASIS', 'PinotOASIS', 'TemporalOASIS', 'TRONOASIS', 'MarqoOASIS', 'FaunaOASIS', 'ConvexOASIS', 'ScrollOASIS', 'HashgraphOASIS', 'LineaOASIS', 'PolygonOASIS', 'BNBChainOASIS', 'BasechainOASIS', 'ArbitrumOASIS', 'AvalancheOASIS', 'XataOASIS', 'MonadOASIS', 'RoninOASIS', 'CosmosBlockChainOASIS', 'CelestiaOASIS', 'FantomOASIS', 'PolybaseOASIS', 'AbstractOASIS', 'BerachainOASIS', 'SeiOASIS', 'ZkSyncOASIS', 'ImmutableZkEVMOASIS', 'ZcashOASIS', 'FlowOASIS', 'TONOASIS', 'RadixOASIS', 'AlgorandOASIS', 'StarknetOASIS', 'ElrondOASIS', 'PolkadotOASIS', 'BittensorOASIS', 'CardanoOASIS', 'StoryProtocolOASIS', 'RootstockOASIS', 'DecentralandOASIS', 'EclipseOASIS', 'AkashOASIS', 'EASOASIS', 'GUNOASIS', 'FarcasterOASIS', 'BlockscoutOASIS', 'WormholeOASIS', 'SignProtocolOASIS', 'LayerZeroV2OASIS', 'FilecoinOASIS', 'EOSIOOASIS', 'TelosOASIS', 'BlockStackOASIS', 'ChainflipOASIS', 'EigenLayerOASIS', 'LayerZeroOASIS', 'HyperlaneOASIS', 'deBridgeOASIS', 'AxelarOASIS', 'ChainLinkOASIS', 'ENSOASIS', 'SynapseOASIS', 'GoldskyOASIS', 'LensOASIS', 'LensV2OASIS', 'ProofOfHumanityOASIS', 'SafeOASIS', 'PushProtocolOASIS', 'ENSOffchainOASIS', 'WorldIDOASIS', 'SuiZkLoginOASIS', 'PolygonIDOASIS', 'TheSandboxOASIS', 'ChainlinkFunctionsOASIS', 'BiconomyOASIS', 'CloudinaryOASIS', 'LitProtocolOASIS', 'PimlicoOASIS', 'ZeroDevOASIS', 'XMTPOASIS', 'ReservoirOASIS', 'MidenOASIS', 'EspressoSystemsOASIS', 'StargateOASIS', 'FhenixOASIS', 'CivicOASIS', 'LivepeerOASIS', 'AztecOASIS', 'PinataOASIS', 'OrbitDBOASIS', 'AlchemyOASIS', 'GitcoinPassportOASIS', 'ConnextOASIS', 'ReclaimProtocolOASIS', 'SelfProtocolOASIS', 'zkPassOASIS', 'HolonymOASIS', 'ScuttlebuttOASIS', 'SubqueryOASIS', 'TheGraphOASIS', 'SEEDSOASIS', 'DiscordOASIS', 'TelegramOASIS', 'FastlyOASIS', 'CeramicOASIS', 'OracleObjectStorageOASIS', 'ThreeFoldOASIS', 'OrionProtocolOASIS', 'QuickNodeOASIS', 'GelatoNetworkOASIS', 'TenderlyOASIS', 'RitualOASIS', 'ZkSyncSSOOASIS', 'OnionOASIS', 'HoloOASIS', 'CargoOASIS', 'AnkrOASIS', 'CovalentOASIS', 'DuneAnalyticsOASIS', 'LoomOASIS', 'WRLD3DOASIS', 'MapboxOASIS', 'GoogleMapsOASIS', 'HEREMapsOASIS', 'DatabricksOASIS', 'PrivyOASIS', 'InfuraOASIS', 'ActivityPubOASIS', 'GoogleCloudOASIS', 'SnowflakeOASIS', 'RedshiftOASIS', 'MoralisOASIS', 'MoralisStreamsOASIS', 'NansenOASIS', 'PrivyServerWalletsOASIS', 'MotherDuckOASIS']) {
    provider = source;
    assert.equal(ctx.virtualConnectionName(), 'warehouse');
  }
  saved = null;
  assert.equal(ctx.virtualConnectionName(), null);
  provider = 'SQLLiteDBOASIS';
  saved = 'warehouse';
  assert.equal(ctx.virtualConnectionName(), null);
  mode = 'demo';
  assert.equal(ctx.virtualConnectionName(), null);
  sandbox = true;
  assert.equal(ctx.virtualConnectionName(), 'oasis-sandbox-native-fixture');
});

test('virtual mapping prepares one definition and conditionally saves only that definition', async () => {
  const start = html.indexOf("$('im-save-virtual').addEventListener('click'");
  const end = html.indexOf("\n$('im-import').addEventListener", start);
  assert.ok(start >= 0 && end > start);
  const elements = {
    'cql-virtual-mapping': {},
    'im-save-virtual': {addEventListener: (_event, handler) => { elements.click = handler; }},
    'im-source': {value: 'inventory'},
    'im-virtual-fields': {value: 'Name=label,Stock=qty'},
    'im-virtual-note': {}
  };
  const sent = [];
  let serial = 0, current = 'saved-user-and-connection';
  const ctx = vm.createContext({
    $: id => elements[id],
    virtualSourceContext: () => current,
    virtualListedContext: current,
    virtualConnectionName: () => 'warehouse',
    native: () => 'MongoDBOASIS',
    busy: async (_button, _note, _label, work) => work(),
    setNote: () => {},
    syncVirtualControls: () => {},
    crypto: {randomUUID: () => `id-${++serial}`},
    call: async (method, path, body) => {
      sent.push({method, path, body: JSON.parse(JSON.stringify(body))});
      return {result: {id: body.id, isPublic: false}};
    }
  });
  vm.runInContext(html.slice(start, end), ctx);
  await elements.click();
  assert.deepEqual(sent, [
    {method: 'POST', path: 'native-data/MongoDBOASIS/virtual-mappings/prepare',
      body: {id: 'id-1', sourceName: 'inventory', connectionName: 'warehouse', fields: {Name:'label', Stock:'qty'}}},
    {method: 'POST', path: 'data/save-holon',
      body: {holon:{id:'id-1', isPublic:false}, operationId:'id-2',
        expectedRevisions:{'id-1':null}, saveChildren:false, recursive:false}}
  ]);
  current = 'other-connection';
  await elements.click();
  assert.equal(sent.length, 2);
});


test('mixed projection attaches a nonempty mapping ID without changing its filter', () => {
  const {withVirtualMapping} = require('./cql-playground.js');
  const id = '2fef1cbc-feb8-4ed3-b7de-5f406f769149';
  const body = {provider:'MongoDBOASIS', filters:[{metadataPath:['category'],operator:'Equal',value:'coffee'}]};
  assert.deepEqual(withVirtualMapping(body, 'data/query-cql/projection', id),
    {path:'data/query-cql/projection/mixed',body:{...body,virtualMappingId:id}});
  assert.deepEqual(withVirtualMapping(body, 'data/query-cql/projection', ''),
    {path:'data/query-cql/projection',body});
  assert.equal(withVirtualMapping({...body,virtualMappingId:id}, 'data/query-cql/projection').path,
    'data/query-cql/projection/mixed');
  assert.throws(() => withVirtualMapping(body, 'data/query-cql', id), /projection/);
  assert.throws(() => withVirtualMapping(body, 'data/query-cql/projection', 'invalid'), /valid/);
});


test('mixed result labels align with the exact returned rows', () => {
  const source = fs.readFileSync(__dirname + '/cql-playground.js', 'utf8');
  const start = source.indexOf('    function render(result, scalarAlias,');
  const end = source.indexOf('    async function run()', start);
  assert.ok(start >= 0 && end > start);
  const cells = [];
  const buttons = [];
  const row = () => ({append: () => {}, insertCell: () => {
    const cell = {append: button => buttons.push(button)};
    cells.push(cell);
    return cell;
  }});
  const table = {createTHead: () => ({insertRow: row}), createTBody: () => ({insertRow: row})};
  const elements = {'cql-response': {}, 'cql-results': {replaceChildren: () => {}}};
  const ctx = vm.createContext({$: key => elements[key], note: () => {},
    document: {createElement: tag => tag === 'table' ? table :
      {addEventListener: function (event, action) { this[event] = action; }}}});
  vm.runInContext(source.slice(start, end), ctx);
  const payload = {version:'cql-projection-v1', columns:[{alias:'Id'}], rows:[['left'], ['right']],
    provenance:[{representation:'Materialized'}, {representation:'Virtual', alsoMaterialized:true}]};
  ctx.render({result: payload});
  assert.deepEqual(cells.map(cell => cell.textContent),
    ['left', 'Stored Holon', 'right', 'Live mapping · stored copy exists']);
  assert.throws(() => ctx.render({result: {...payload, provenance: []}}), /incomplete row provenance/);
  const virtual = {representation:'Virtual', mappingId:'owned-mapping'};
  const calls = [];
  ctx.render({result:{...payload, rows:[...payload.rows,['new']],
    provenance:[...payload.provenance,virtual]}}, undefined, (...args) => calls.push(args));
  assert.equal(buttons.length,1);
  assert.equal(buttons[0].textContent,'Save snapshot');
  assert.equal(calls.length,0);
  buttons[0].click();
  assert.deepEqual(calls,[[virtual,'new',buttons[0]]]);

});


test('SQLite virtual example compiles a MongoDB materialized read with a shared supplier predicate', () => {
  const sql = html.match(/cql-sqlite-virtual-example'\)\.addEventListener\('click', \(\) => loadVirtualExample\(\s*"([^"]+)"/)?.[1];
  assert.ok(sql);
  const query = require('./cql-text.js').compile(sql);
  assert.equal(query.path,'data/query-cql/projection');
  assert.equal(query.body.provider,'MongoDBOASIS');
  assert.deepEqual(query.body.filters,[{metadataPath:['country'],scalar:'String',operator:'Equal',value:'United Kingdom'}]);
});


test('snapshot keeps all exact filters and their fields from the mixed projection', () => {
  const {virtualSnapshotQuery} = require('./cql-playground.js');
  const filters = [
    {metadataPath:['points'],scalar:'Integer',operator:'Equal',value:'9007199254740993'},
    {metadataPath:['active'],scalar:'Boolean',operator:'Equal',value:true}
  ];
  const query = virtualSnapshotQuery({
    filters, columns:[{field:'Id'},{metadataPath:['name']},{metadataPath:['name']}]
  });
  assert.deepEqual(query,{filters,select:['name','points','active'],take:100});
  assert.deepEqual(virtualSnapshotQuery({filters: filters.slice(0, 1),
    columns:[{field:'Id'},{metadataPath:['name']}]}),
    {filters:filters.slice(0,1),select:['name','points'],take:100});
});

test('single length snapshot retains its function, operator, bound and source text field', () => {
  const {virtualSnapshotQuery} = require('./cql-playground.js');
  const filter = {metadataPath:['name'],scalar:'String',function:'Utf16Length',
    operator:'GreaterThanOrEqual',value:'9007199254740993'};
  const query = virtualSnapshotQuery({filters:[filter],
    columns:[{field:'Id'},{metadataPath:['label'],valueType:'String'}]});
  assert.deepEqual(query.select,['label','name']);
  assert.deepEqual(query.filters,[filter]);
  filter.function = null;
  filter.operator = 'Equal';
  filter.metadataPath[0] = 'changed';
  assert.equal(query.filters[0].function,'Utf16Length');
  assert.equal(query.filters[0].operator,'GreaterThanOrEqual');
  assert.deepEqual(query.filters[0].metadataPath,['name']);
  assert.equal(query.filters[0].value,'9007199254740993');
});

test('actual snapshot transport sends exact prepared metadata to the save endpoint', async () => {
  const sent=[];
  const source='{"result":{"id":"row","isPublic":false,"metaData":{"points":9007199254740993,"maximum":9223372036854775807}}}';
  const call=client(async(url,init)=>{
    sent.push({url,init});
    if(url.endsWith('/snapshot/prepare')) return {ok:true,status:200,headers:{get:()=>null},
      text:async()=>source,json:async()=>assert.fail('Snapshot parsing must retain numeric source tokens.')};
    return response(200,{result:{id:'row'}});
  });
  const prepared=await call('POST','native-data/MongoDBOASIS/virtual-mappings/owned/snapshot/prepare',
    {rowId:'row'},{preserveMetadata:true});
  await call('POST','data/save-holon',{operationId:'one-save',holon:prepared.result});
  assert.equal(sent.length,2);
  assert.ok(sent[1].init.body.includes('"points":9007199254740993'));
  assert.ok(sent[1].init.body.includes('"maximum":9223372036854775807'));
});

test('new import forms use the native-data connection contract', () => {
  const start = html.indexOf('const OWN_FIELDS =');
  const end = html.indexOf('\n};', start);
  assert.ok(start >= 0 && end > start);
  const definitions = vm.runInNewContext(html.slice(start, end + 3) + ' OWN_FIELDS;');
  for (const source of ['LocalFileOASIS', 'NATSJetStreamOASIS', 'CloudflareD1OASIS', 'LitestreamOASIS', 'TigrisOASIS', 'NostrOASIS', 'MatrixOASIS', 'DenoDeployOASIS', 'EthereumOASIS', 'MemcachedOASIS', 'CloudflareOASIS', 'DaprOASIS', 'DruidOASIS', 'AppwriteOASIS', 'NetlifyBlobsOASIS', 'WakuOASIS', 'OptimismOASIS', 'BaseOASIS', 'BlueSkyOASIS', 'BitcoinOASIS', 'TablelandOASIS', 'XRPLOASIS', 'StellarOASIS', 'NEAROASIS', 'AlgoliaOASIS', 'UrbitOASIS', 'AptosOASIS', 'SuiOASIS', 'PinotOASIS', 'TemporalOASIS', 'TRONOASIS', 'MarqoOASIS', 'FaunaOASIS', 'ConvexOASIS', 'ScrollOASIS', 'HashgraphOASIS', 'LineaOASIS', 'PolygonOASIS', 'BNBChainOASIS', 'BasechainOASIS', 'ArbitrumOASIS', 'AvalancheOASIS', 'XataOASIS', 'MonadOASIS', 'RoninOASIS', 'CosmosBlockChainOASIS', 'CelestiaOASIS', 'FantomOASIS', 'PolybaseOASIS', 'AbstractOASIS', 'BerachainOASIS', 'SeiOASIS', 'ZkSyncOASIS', 'ImmutableZkEVMOASIS', 'ZcashOASIS', 'FlowOASIS', 'TONOASIS', 'RadixOASIS', 'AlgorandOASIS', 'StarknetOASIS', 'ElrondOASIS', 'PolkadotOASIS', 'BittensorOASIS', 'CardanoOASIS', 'StoryProtocolOASIS', 'RootstockOASIS', 'DecentralandOASIS', 'EclipseOASIS', 'AkashOASIS', 'EASOASIS', 'GUNOASIS', 'FarcasterOASIS', 'BlockscoutOASIS', 'WormholeOASIS', 'SignProtocolOASIS', 'LayerZeroV2OASIS', 'FilecoinOASIS', 'EOSIOOASIS', 'TelosOASIS', 'BlockStackOASIS', 'ChainflipOASIS', 'EigenLayerOASIS', 'LayerZeroOASIS', 'HyperlaneOASIS', 'deBridgeOASIS', 'AxelarOASIS', 'ChainLinkOASIS', 'ENSOASIS', 'SynapseOASIS', 'GoldskyOASIS', 'LensOASIS', 'LensV2OASIS', 'ProofOfHumanityOASIS', 'SafeOASIS', 'PushProtocolOASIS', 'ENSOffchainOASIS', 'WorldIDOASIS', 'SuiZkLoginOASIS', 'PolygonIDOASIS', 'TheSandboxOASIS', 'ChainlinkFunctionsOASIS', 'BiconomyOASIS', 'CloudinaryOASIS', 'LitProtocolOASIS', 'PimlicoOASIS', 'ZeroDevOASIS', 'XMTPOASIS', 'ReservoirOASIS', 'MidenOASIS', 'EspressoSystemsOASIS', 'StargateOASIS', 'FhenixOASIS', 'CivicOASIS', 'LivepeerOASIS', 'AztecOASIS', 'PinataOASIS', 'OrbitDBOASIS', 'AlchemyOASIS', 'GitcoinPassportOASIS', 'ConnextOASIS', 'ReclaimProtocolOASIS', 'SelfProtocolOASIS', 'zkPassOASIS', 'HolonymOASIS', 'ScuttlebuttOASIS', 'SubqueryOASIS', 'TheGraphOASIS', 'SEEDSOASIS', 'DiscordOASIS', 'TelegramOASIS', 'FastlyOASIS', 'CeramicOASIS', 'OracleObjectStorageOASIS', 'ThreeFoldOASIS', 'OrionProtocolOASIS', 'QuickNodeOASIS', 'GelatoNetworkOASIS', 'TenderlyOASIS', 'RitualOASIS', 'ZkSyncSSOOASIS', 'OnionOASIS', 'HoloOASIS', 'CargoOASIS', 'AnkrOASIS', 'CovalentOASIS', 'DuneAnalyticsOASIS', 'LoomOASIS', 'WRLD3DOASIS', 'MapboxOASIS', 'GoogleMapsOASIS', 'HEREMapsOASIS', 'DatabricksOASIS', 'PrivyOASIS', 'InfuraOASIS', 'ActivityPubOASIS', 'GoogleCloudOASIS', 'SnowflakeOASIS', 'RedshiftOASIS', 'MoralisOASIS', 'MoralisStreamsOASIS', 'NansenOASIS', 'PrivyServerWalletsOASIS', 'MotherDuckOASIS'])
    assert.ok(html.includes('<option value="' + source + '" data-own-only>'));
  assert.equal(definitions.LocalFileOASIS.file.accept, '.json');
  assert.equal(definitions.LocalFileOASIS.file.inMemory, true);
  assert.equal(Array.from(definitions.NATSJetStreamOASIS.fields, field => field.key).join(','), 'url,token,username,password');
  assert.equal(Array.from(definitions.CloudflareD1OASIS.fields, field => field.key).join(','), 'accountId,databaseId,apiToken');
  assert.equal(definitions.LitestreamOASIS.file.accept, '.db,.sqlite,.sqlite3');
  assert.equal(definitions.TigrisOASIS.fields.find(field => field.key === 'secretAccessKey').secret, true);
  assert.equal(Array.from(definitions.NostrOASIS.fields, field => field.key).join(','), 'relayUrl,eventIds');
  assert.equal(Array.from(definitions.MatrixOASIS.fields, field => field.key).join(','), 'homeserver,accessToken');
  assert.equal(definitions.MatrixOASIS.fields[1].secret, true);
  assert.equal(Array.from(definitions.DenoDeployOASIS.fields, field => field.key).join(','), 'connectUrl,accessToken,prefixes');
  assert.equal(definitions.DenoDeployOASIS.fields[1].secret, true);
  assert.equal(Array.from(definitions.EthereumOASIS.fields, field => field.key).join(','), 'rpcUrl,chainId,contract,fromBlock,toBlock');
  assert.equal(definitions.EthereumOASIS.fields[0].secret, true);
  assert.equal(Array.from(definitions.MemcachedOASIS.fields, field => field.key).join(','), "endpoint,keys");
  assert.equal(Array.from(definitions.CloudflareOASIS.fields, field => field.key).join(','), "accountId,namespaceId,apiToken,prefix");
  assert.equal(definitions.CloudflareOASIS.fields.find(field => field.key === "apiToken").secret, true);
  assert.equal(Array.from(definitions.DaprOASIS.fields, field => field.key).join(','), "endpoint,storeName,keys,apiToken");
  assert.equal(definitions.DaprOASIS.fields.find(field => field.key === "apiToken").secret, true);
  assert.equal(Array.from(definitions.DruidOASIS.fields, field => field.key).join(','), "endpoint,datasource,keyColumn,startUtc,endUtc,apiToken");
  assert.equal(definitions.DruidOASIS.fields.find(field => field.key === "apiToken").secret, true);
  assert.equal(Array.from(definitions.AppwriteOASIS.fields, field => field.key).join(','), "endpoint,projectId,databaseId,collectionId,apiKey");
  assert.equal(definitions.AppwriteOASIS.fields.find(field => field.key === "apiKey").secret, true);
  assert.equal(Array.from(definitions.NetlifyBlobsOASIS.fields, field => field.key).join(','), "siteId,storeName,accessToken,prefix,runtimeEndpoint");
  assert.equal(definitions.NetlifyBlobsOASIS.fields.find(field => field.key === "accessToken").secret, true);
  assert.equal(Array.from(definitions.WakuOASIS.fields, field => field.key).join(','), "endpoint,pubsubTopic,contentTopic,hashes,apiToken");
  assert.equal(definitions.WakuOASIS.fields.find(field => field.key === "apiToken").secret, true);
  assert.equal(Array.from(definitions.OptimismOASIS.fields, field => field.key).join(','), "rpcUrl,chainId,contract,fromBlock,toBlock");
  assert.equal(definitions.OptimismOASIS.fields.find(field => field.key === "rpcUrl").secret, true);
  assert.equal(Array.from(definitions.BaseOASIS.fields, field => field.key).join(','), "rpcUrl,chainId,contract,fromBlock,toBlock");
  assert.equal(definitions.BaseOASIS.fields.find(field => field.key === "rpcUrl").secret, true);
  assert.equal(Array.from(definitions.BlueSkyOASIS.fields, field => field.key).join(','), "endpoint,repoDid,collection");
  assert.equal(Array.from(definitions.BitcoinOASIS.fields, field => field.key).join(','), "rpcUrl,network,txids,username,password");
  assert.equal(definitions.BitcoinOASIS.fields.find(field => field.key === "rpcUrl").secret, true);
  assert.equal(definitions.BitcoinOASIS.fields.find(field => field.key === "password").secret, true);
  assert.equal(Array.from(definitions.TablelandOASIS.fields, field => field.key).join(','), "endpoint,chainId,tableName,keyColumn");
  assert.equal(Array.from(definitions.XRPLOASIS.fields, field => field.key).join(','), "rpcUrl,transactionHashes");
  assert.equal(definitions.XRPLOASIS.fields.find(field => field.key === "rpcUrl").secret, true);
  assert.equal(Array.from(definitions.StellarOASIS.fields, field => field.key).join(','), "rpcUrl,networkPassphrase,transactionHashes");
  assert.equal(Array.from(definitions.NEAROASIS.fields, field => field.key).join(','), "rpcUrl,chainId,signerId,transactionHashes");
  assert.equal(definitions.NEAROASIS.fields.find(field => field.key === "rpcUrl").secret, true);
  assert.equal(Array.from(definitions.AlgoliaOASIS.fields, field => field.key).join(','), "storyIds,applicationId,indexName,apiKey");
  assert.ok(Array.from(definitions.AlgoliaOASIS.fields).every(field => field.optional));
  assert.equal(definitions.AlgoliaOASIS.fields.find(field => field.key === "apiKey").secret, true);
  assert.equal(Array.from(definitions.UrbitOASIS.fields, field => field.key).join(","), "endpoint,loginCode,scryPath,keyField");
  assert.equal(definitions.UrbitOASIS.fields.find(field => field.key === "loginCode").secret, true);
  assert.equal(Array.from(definitions.AptosOASIS.fields, field => field.key).join(","), "rpcUrl,chainId,transactionHashes");
  assert.equal(definitions.AptosOASIS.fields.find(field => field.key === "rpcUrl").secret, true);
  assert.equal(Array.from(definitions.SuiOASIS.fields, field => field.key).join(","), "endpoint,genesisDigest,transactionDigests");
  assert.equal(definitions.SuiOASIS.fields.find(field => field.key === "endpoint").secret, true);
  assert.equal(Array.from(definitions.PinotOASIS.fields, field => field.key).join(","), "endpoint,table,keyColumn,apiToken");
  assert.equal(definitions.PinotOASIS.fields.find(field => field.key === "apiToken").secret, true);
  assert.equal(Array.from(definitions.TemporalOASIS.fields, field => field.key).join(","), "endpoint,namespace,workflowId,runId,apiKey");
  assert.equal(definitions.TemporalOASIS.fields.find(field => field.key === "apiKey").secret, true);
  assert.equal(Array.from(definitions.TRONOASIS.fields, field => field.key).join(","), "endpoint,genesisBlockId,transactionHashes,apiKey");
  assert.equal(definitions.TRONOASIS.fields.find(field => field.key === "apiKey").secret, true);
  assert.equal(Array.from(definitions.MarqoOASIS.fields, field => field.key).join(","), "endpoint,indexName,documentIds,apiKey");
  assert.equal(definitions.MarqoOASIS.fields.find(field => field.key === "apiKey").secret, true);
  assert.equal(Array.from(definitions.FaunaOASIS.fields, field => field.key).join(","), "endpoint,collection,apiKey");
  assert.equal(definitions.FaunaOASIS.fields.find(field => field.key === "apiKey").secret, true);
  assert.equal(Array.from(definitions.ConvexOASIS.fields, field => field.key).join(","), "endpoint,tableName,deployKey");
  assert.equal(definitions.ConvexOASIS.fields.find(field => field.key === "deployKey").secret, true);
  assert.equal(Array.from(definitions.ScrollOASIS.fields, field => field.key).join(","), "rpcUrl,chainId,contract,fromBlock,toBlock");
  assert.equal(definitions.ScrollOASIS.fields.find(field => field.key === "rpcUrl").secret, true);
  assert.equal(Array.from(definitions.HashgraphOASIS.fields, field => field.key).join(","), "endpoint,accountId,fromTimestamp,toTimestamp");
  for (const provider of ["LineaOASIS", "PolygonOASIS"]) {
    assert.equal(Array.from(definitions[provider].fields, field => field.key).join(","), "rpcUrl,chainId,contract,fromBlock,toBlock");
    assert.equal(definitions[provider].fields.find(field => field.key === "rpcUrl").secret, true);
  }
  for (const source of ["LineaOASIS", "PolygonOASIS", "BNBChainOASIS", "BasechainOASIS", "ArbitrumOASIS", "AvalancheOASIS", "MonadOASIS", "RoninOASIS", "FantomOASIS", "AbstractOASIS", "BerachainOASIS", "SeiOASIS", "ZkSyncOASIS"]) {
    assert.equal(Array.from(definitions[source].fields, field => field.key).join(","), "rpcUrl,chainId,contract,fromBlock,toBlock");
    assert.equal(definitions[source].fields.find(field => field.key === "rpcUrl").secret, true);
  }
  for (const source of ["CosmosBlockChainOASIS", "CelestiaOASIS"]) {
    assert.equal(Array.from(definitions[source].fields, field => field.key).join(","), "rpcUrl,chainId,transactionHashes");
    assert.equal(definitions[source].fields.find(field => field.key === "rpcUrl").secret, true);
  }
  assert.equal(Array.from(definitions.ZcashOASIS.fields, f => f.key).join(","), "rpcUrl,network,txids,username,password");
  assert.equal(Array.from(definitions.StarknetOASIS.fields, f => f.key).join(","), "rpcUrl,chainId,transactionHashes");
  assert.equal(Array.from(definitions.ElrondOASIS.fields, f => f.key).join(","), "endpoint,chainId,transactionHashes");
  assert.equal(Array.from(definitions.PolkadotOASIS.fields, f => f.key).join(","), "rpcUrl,genesisHash,fromBlock,toBlock");
  assert.equal(Array.from(definitions.BittensorOASIS.fields, f => f.key).join(","), "rpcUrl,genesisHash,fromBlock,toBlock");
  assert.equal(Array.from(definitions.CardanoOASIS.fields, f => f.key).join(","), "endpoint,networkMagic,transactionHashes,apiToken");
  assert.equal(Array.from(definitions.StoryProtocolOASIS.fields, f => f.key).join(","), "rpcUrl,chainId,contract,fromBlock,toBlock");
  assert.equal(Array.from(definitions.RootstockOASIS.fields, f => f.key).join(","), "rpcUrl,chainId,contract,fromBlock,toBlock,blockHash");
  assert.equal(Array.from(definitions.DecentralandOASIS.fields, f => f.key).join(","), "endpoint,entityIds");
  assert.equal(Array.from(definitions.EclipseOASIS.fields, f => f.key).join(","), "rpcUrl,genesisHash,signatures");
  assert.equal(Array.from(definitions.AkashOASIS.fields, f => f.key).join(","), "rpcUrl,chainId,transactionHashes");
  assert.equal(Array.from(definitions.EASOASIS.fields, f => f.key).join(","), "attestationUids");
  assert.equal(Array.from(definitions.GUNOASIS.fields, f => f.key).join(","), "relayUrl,souls");
  assert.equal(Array.from(definitions.FarcasterOASIS.fields, f => f.key).join(","), "endpoint,fid,castHashes,apiKey");
  assert.equal(Array.from(definitions.BlockscoutOASIS.fields, f => f.key).join(","), "endpoint,transactionHashes,apiKey");
  assert.equal(Array.from(definitions.WormholeOASIS.fields, f => f.key).join(","), "emitterChain,emitterAddress,sequences");
  assert.equal(Array.from(definitions.SignProtocolOASIS.fields, f => f.key).join(","), "attestationIds");
  assert.equal(Array.from(definitions.LayerZeroV2OASIS.fields, f => f.key).join(","), "messageGuids");
  assert.equal(Array.from(definitions.FilecoinOASIS.fields, f => f.key).join(","), "rpcUrl,anchorHeight,messageCids,apiKey");
  assert.equal(Array.from(definitions.EOSIOOASIS.fields, f => f.key).join(","), "endpoint,blockIds");
  assert.equal(Array.from(definitions.TelosOASIS.fields, f => f.key).join(","), "endpoint,blockIds");
  assert.equal(Array.from(definitions.BlockStackOASIS.fields, f => f.key).join(","), "endpoint,transactionHashes,apiKey");
  assert.equal(Array.from(definitions.ChainflipOASIS.fields, f => f.key).join(","), "rpcUrl,genesisHash,fromBlock,toBlock");
  assert.equal(Array.from(definitions.EigenLayerOASIS.fields, f => f.key).join(","), "rpcUrl,chainId,contract,fromBlock,toBlock");
  assert.equal(Array.from(definitions.LayerZeroOASIS.fields, f => f.key).join(","), "messageGuids");
  assert.equal(Array.from(definitions.HyperlaneOASIS.fields, f => f.key).join(","), "messageIds");
  assert.equal(Array.from(definitions.SynapseOASIS.fields, f => f.key).join(","), "transactionIds");
  assert.equal(Array.from(definitions.GoldskyOASIS.fields, f => f.key).join(","), "endpoint,entity,fields,entityIds");
  assert.equal(Array.from(definitions.LensOASIS.fields, f => f.key).join(","), "rpcUrl,chainId,contract,fromBlock,toBlock");
  assert.equal(Array.from(definitions.LensV2OASIS.fields, f => f.key).join(","), "rpcUrl,chainId,contract,fromBlock,toBlock");
  assert.equal(Array.from(definitions.ProofOfHumanityOASIS.fields, f => f.key).join(","), "addresses,ethereumBlock,gnosisBlock");
  assert.equal(Array.from(definitions.SafeOASIS.fields, f => f.key).join(","), "rpcUrl,chainId,contract,fromBlock,toBlock");
  assert.equal(Array.from(definitions.PushProtocolOASIS.fields, f => f.key).join(","), "channelAddresses");
  assert.equal(Array.from(definitions.WRLD3DOASIS.fields, f => f.key).join(','), 'buildingId,levelId');
  assert.equal(definitions.DatabricksOASIS.file.key, "sourceBase64");
  assert.equal(Array.from(definitions.AzureStorageOASIS.fields, f => f.key).join(","), "publicAccount,publicContainer,publicBlobNames,url,accountName,accountKey,sasToken,containers,prefix");
  assert.ok(definitions.AzureStorageOASIS.fields.every(f => f.optional));
  assert.equal(definitions.AzureStorageOASIS.fields.find(f => f.key === "sasToken").secret, true);
  assert.equal(Array.from(definitions.TigrisOASIS.fields, f => f.key).join(","), "publicBucket,publicObjectKeys,endpoint,accessKeyId,secretAccessKey,sessionToken,region,buckets,prefix");
  assert.ok(definitions.TigrisOASIS.fields.every(f => f.optional));
  assert.equal(definitions.TigrisOASIS.fields.find(f => f.key === "secretAccessKey").secret, true);
  assert.equal(Array.from(definitions.AWSS3OASIS.fields, f => f.key).join(","), "publicBucket,publicRegion,publicObjectKeys,endpoint,accessKeyId,secretAccessKey,sessionToken,region,buckets,prefix");
  assert.ok(definitions.AWSS3OASIS.fields.every(f => f.optional));
  assert.equal(definitions.AWSS3OASIS.fields.find(f => f.key === "secretAccessKey").secret, true);
  assert.equal(Array.from(definitions.GoogleCloudOASIS.fields, f => f.key).join(","), "publicBucket,publicObjectNames,serviceAccountJson,accessToken,projectId,buckets,prefix");
  assert.equal(definitions.GoogleCloudOASIS.fields.find(f => f.key === "serviceAccountJson").secret, true);
  assert.equal(definitions.GoogleCloudOASIS.fields.find(f => f.key === "publicObjectNames").optional, true);
  assert.equal(Array.from(definitions.SnowflakeOASIS.fields, f => f.key).join(","), "account,warehouse,role,database,schema,table,key,token,programmaticAccessToken");
  assert.ok(definitions.SnowflakeOASIS.fields.slice(-2).every(f => f.secret && f.optional));
  assert.equal(definitions.RedshiftOASIS.file.useConnectionWhenSet, "host");
  assert.equal(definitions.RedshiftOASIS.fields.find(f => f.key === "columns").fileOnly, true);
  assert.ok(definitions.RedshiftOASIS.fields.filter(f => ["host","database","username","password"].includes(f.key)).every(f => f.connectionOnly && !f.optional));
  assert.equal(definitions.RedshiftOASIS.fields.find(f => f.key === "password").secret, true);
  assert.equal(definitions.RedshiftOASIS.file.key, "fileBase64");
  assert.equal(Array.from(definitions.MoralisOASIS.fields, f => f.key).join(","), "apiKey,transactionHashes");
  assert.ok(definitions.MoralisOASIS.fields[0].secret);
  assert.equal(Array.from(definitions.MoralisStreamsOASIS.fields, f => f.key).join(","), "apiKey,streamIds");
  assert.ok(definitions.MoralisStreamsOASIS.fields[0].secret);
  assert.equal(Array.from(definitions.NansenOASIS.fields, f => f.key).join(","), "apiKey,address,tokenAddresses,fromUtc,toUtc");
  assert.ok(definitions.NansenOASIS.fields[0].secret);
  assert.equal(Array.from(definitions.PrivyServerWalletsOASIS.fields, f => f.key).join(","), "appId,appSecret,walletIds");
  assert.ok(definitions.PrivyServerWalletsOASIS.fields[1].secret);
  assert.equal(Array.from(definitions.MotherDuckOASIS.fields, f => f.key).join(","), "database,schema,table,keyColumn,readerToken");
  assert.ok(definitions.MotherDuckOASIS.fields.find(f => f.key === "readerToken").secret);
  assert.equal(Array.from(definitions.RedshiftOASIS.fields.filter(f => !f.connectionOnly), f => f.key).join(","), "table,keyColumn,columns");
  assert.equal(Array.from(definitions.ActivityPubOASIS.fields, f => f.key).join(","), "instanceUrl,accessToken,publicStatusIds");
  assert.equal(definitions.ActivityPubOASIS.fields.find(f => f.key === "accessToken").secret, true);
  assert.equal(definitions.ActivityPubOASIS.fields.find(f => f.key === "publicStatusIds").optional, true);
  assert.equal(Array.from(definitions.InfuraOASIS.fields, f => f.key).join(","), "projectId,projectSecret,heights");
  assert.equal(definitions.InfuraOASIS.fields.find(f => f.key === "projectSecret").secret, true);
  assert.equal(definitions.InfuraOASIS.fields.find(f => f.key === "projectSecret").optional, true);
  assert.equal(Array.from(definitions.PrivyOASIS.fields, f => f.key).join(","), "appId");
  assert.equal(Array.from(definitions.DatabricksOASIS.fields, f => f.key).join(","), "notebookId,language");
  assert.equal(definitions.HEREMapsOASIS.file.key, "styleJsonBase64");
  assert.equal(Array.from(definitions.HEREMapsOASIS.fields, f => f.key).join(","), "styleId");
  assert.equal(definitions.GoogleMapsOASIS.file.key, "styleJsonBase64");
  assert.equal(Array.from(definitions.GoogleMapsOASIS.fields, f => f.key).join(","), "styleId");
  assert.equal(definitions.MapboxOASIS.file.key, "styleJsonBase64");
  assert.equal(Array.from(definitions.MapboxOASIS.fields, f => f.key).join(","), "styleId");
  assert.equal(definitions.WRLD3DOASIS.file.key, 'floorGeoJsonBase64');
  assert.equal(definitions.WRLD3DOASIS.file.maxBytes, 524288);
  assert.equal(Array.from(definitions.LoomOASIS.fields, f => f.key).join(","), "videoIds");
  assert.equal(Array.from(definitions.DuneAnalyticsOASIS.fields, f => f.key).join(","), "apiKey,executionId");
  assert.equal(definitions.DuneAnalyticsOASIS.fields.find(f => f.key === "apiKey").secret, true);
  assert.equal(Array.from(definitions.CovalentOASIS.fields, f => f.key).join(","), "apiKey,transactionHashes");
  assert.equal(definitions.CovalentOASIS.fields.find(f => f.key === "apiKey").secret, true);
  assert.equal(Array.from(definitions.AnkrOASIS.fields, f => f.key).join(","), "heights");
  assert.equal(Array.from(definitions.CargoOASIS.fields, f => f.key).join(","), "rpcUrl,chainId,contract,fromBlock,toBlock");
  assert.equal(definitions.CargoOASIS.fields.find(f => f.key === "rpcUrl").secret, true);
  assert.equal(Array.from(definitions.HoloOASIS.fields, f => f.key).join(","), "appId,keys,dnaHash,agentKey,appToken,capabilitySecret,signingKey,signingPrivateKey");
  assert.equal(definitions.HoloOASIS.fields.find(f => f.key === "appToken").secret, true);
  assert.equal(definitions.HoloOASIS.fields.find(f => f.key === "capabilitySecret").secret, true);
  assert.equal(definitions.HoloOASIS.fields.find(f => f.key === "signingPrivateKey").secret, true);
  assert.equal(Array.from(definitions.OnionOASIS.fields, f => f.key).join(","), "serviceUrl,serviceToken,encryptionKey,keys");
  assert.equal(definitions.OnionOASIS.fields.find(f => f.key === "serviceToken").secret, true);
  assert.equal(definitions.OnionOASIS.fields.find(f => f.key === "encryptionKey").secret, true);
  assert.equal(Array.from(definitions.ZkSyncSSOOASIS.fields, f => f.key).join(","), "rpcUrl,chainId,genesisHash,modules");
  assert.equal(Array.from(definitions.RitualOASIS.fields, f => f.key).join(","), "heights");
  assert.equal(Array.from(definitions.TenderlyOASIS.fields, f => f.key).join(","), "heights");
  assert.equal(Array.from(definitions.GelatoNetworkOASIS.fields, f => f.key).join(","), "heights");
  assert.equal(Array.from(definitions.QuickNodeOASIS.fields, f => f.key).join(","), "addresses");
  assert.equal(Array.from(definitions.OrionProtocolOASIS.fields, f => f.key).join(","), "events");
  assert.equal(Array.from(definitions.ThreeFoldOASIS.fields, f => f.key).join(","), "nodeIds");
  assert.match(definitions.ThreeFoldOASIS.fields[0].label, /comma-separated/);
  assert.equal(Array.from(definitions.OracleObjectStorageOASIS.fields, f => f.key).join(","), "region,namespace,bucket,keys");
  assert.equal(Array.from(definitions.CeramicOASIS.fields, f => f.key).join(","), "serviceUrl,serviceToken,streamId,keys");
  assert.equal(definitions.CeramicOASIS.fields.find(f => f.key === "serviceToken").secret, true);
  assert.equal(Array.from(definitions.FastlyOASIS.fields, f => f.key).join(","), "serviceUrl,serviceToken,keys");
  assert.equal(definitions.FastlyOASIS.fields.find(f => f.key === "serviceToken").secret, true);
  assert.equal(Array.from(definitions.TelegramOASIS.fields, f => f.key).join(","), "channel,postIds");
  assert.equal(Array.from(definitions.DiscordOASIS.fields, f => f.key).join(","), "invites");
  assert.equal(Array.from(definitions.SEEDSOASIS.fields, f => f.key).join(","), "settingKeys");
  assert.equal(Array.from(definitions.TheGraphOASIS.fields, f => f.key).join(","), "deployments");
  assert.equal(Array.from(definitions.SubqueryOASIS.fields, f => f.key).join(","), "heights");
  assert.equal(Array.from(definitions.ScuttlebuttOASIS.fields, f => f.key).join(","), "serviceUrl,serviceToken,feedId,keys");
  assert.equal(definitions.ScuttlebuttOASIS.fields.find(f => f.key === "serviceToken").secret, true);
  assert.equal(Array.from(definitions.HolonymOASIS.fields, f => f.key).join(","), "attestationIds");
  assert.equal(Array.from(definitions.zkPassOASIS.fields, f => f.key).join(","), "transactionHashes");
  assert.equal(Array.from(definitions.SelfProtocolOASIS.fields, f => f.key).join(","), "attestationIds");
  assert.equal(Array.from(definitions.ReclaimProtocolOASIS.fields, f => f.key).join(","), "networks");
  assert.equal(Array.from(definitions.ConnextOASIS.fields, f => f.key).join(","), "events");
  assert.equal(Array.from(definitions.GitcoinPassportOASIS.fields, f => f.key).join(","), "attestationUids");
  assert.equal(Array.from(definitions.AlchemyOASIS.fields, f => f.key).join(","), "contractAddress,tokenIds,apiKey");
  assert.equal(definitions.AlchemyOASIS.fields.find(f => f.key === "apiKey").secret, true);
  assert.equal(Array.from(definitions.OrbitDBOASIS.fields, f => f.key).join(","), "serviceUrl,serviceToken,address,prefix");
  assert.equal(definitions.OrbitDBOASIS.fields.find(f => f.key === "serviceToken").secret, true);
  assert.equal(Array.from(definitions.PinataOASIS.fields, f => f.key).join(","), "cids");
  assert.equal(Array.from(definitions.AztecOASIS.fields, f => f.key).join(","), "heights");
  assert.equal(Array.from(definitions.LivepeerOASIS.fields, f => f.key).join(","), "orchestratorAddresses");
  assert.equal(Array.from(definitions.CivicOASIS.fields, f => f.key).join(","), "networkIds");
  assert.equal(Array.from(definitions.FhenixOASIS.fields, f => f.key).join(","), "chainIds");
  assert.equal(Array.from(definitions.StargateOASIS.fields, f => f.key).join(","), "messageGuids");
  assert.equal(Array.from(definitions.EspressoSystemsOASIS.fields, f => f.key).join(","), "heights");
  assert.equal(Array.from(definitions.MidenOASIS.fields, f => f.key).join(","), "heights");
  assert.equal(Array.from(definitions.ReservoirOASIS.fields, f => f.key).join(","), "endpoint,contract,tokenIds,apiKey,accessToken");
  assert.ok(definitions.ReservoirOASIS.fields.filter(f => f.secret).every(f => f.optional));
  assert.equal(Array.from(definitions.XMTPOASIS.fields, f => f.key).join(","), "backendUrl,addresses");
  assert.equal(Array.from(definitions.ZeroDevOASIS.fields, f => f.key).join(","), "contracts");
  assert.equal(Array.from(definitions.PimlicoOASIS.fields, f => f.key).join(","), "chainIds");
  assert.equal(Array.from(definitions.LitProtocolOASIS.fields, f => f.key).join(","), "addresses");
  assert.equal(Array.from(definitions.CloudinaryOASIS.fields, f => f.key).join(","), "assets");
  assert.equal(Array.from(definitions.BiconomyOASIS.fields, f => f.key).join(","), "chainIds");
  assert.equal(Array.from(definitions.ChainlinkFunctionsOASIS.fields, f => f.key).join(","), "subscriptionIds");
  assert.equal(Array.from(definitions.TheSandboxOASIS.fields, f => f.key).join(","), "contracts");
  assert.equal(Array.from(definitions.PolygonIDOASIS.fields, f => f.key).join(","), "schemas");
  assert.equal(Array.from(definitions.SuiZkLoginOASIS.fields, f => f.key).join(","), "issuers");
  assert.equal(Array.from(definitions.WorldIDOASIS.fields, f => f.key).join(","), "components");
  assert.equal(Array.from(definitions.ENSOffchainOASIS.fields, f => f.key).join(","), "names,apiKey");
  assert.equal(definitions.ENSOffchainOASIS.fields.find(f => f.key === "apiKey").secret, true);
  assert.equal(Array.from(definitions.deBridgeOASIS.fields, f => f.key).join(","), "orderIds");
  assert.equal(Array.from(definitions.AxelarOASIS.fields, f => f.key).join(","), "rpcUrl,chainId,transactionHashes");
  assert.equal(Array.from(definitions.ChainLinkOASIS.fields, f => f.key).join(","), "rpcUrl,feed,roundIds");
  assert.equal(Array.from(definitions.ENSOASIS.fields, f => f.key).join(","), "rpcUrl,blockHeight,names");
  assert.equal(Array.from(definitions.AlgorandOASIS.fields, f => f.key).join(","), "endpoint,genesisId,genesisHash,fromRound,toRound,apiToken");
  assert.equal(definitions.AlgorandOASIS.fields.find(f => f.key === "apiToken").secret, true);
  assert.equal(Array.from(definitions.RadixOASIS.fields, f => f.key).join(","), "endpoint,network,fromStateVersion,toStateVersion");
  assert.equal(Array.from(definitions.FlowOASIS.fields, f => f.key).join(","), "endpoint,chainId,eventType,fromBlock,toBlock");
  assert.equal(Array.from(definitions.TONOASIS.fields, f => f.key).join(","), "endpoint,account,fromLt,toLt,apiKey");
  assert.equal(definitions.TONOASIS.fields.find(f => f.key === "apiKey").secret, true);
  assert.equal(Array.from(definitions.ImmutableZkEVMOASIS.fields, field => field.key).join(","), "rpcUrl,chainId,contract,fromBlock,toBlock,blockHash");
  assert.equal(Array.from(definitions.PolybaseOASIS.fields, field => field.key).join(","), "endpoint,collectionId,readSignature");
  assert.equal(definitions.PolybaseOASIS.fields.find(field => field.key === "readSignature").secret, true);
  assert.equal(Array.from(definitions.XataOASIS.fields, field => field.key).join(','), 'host,database,username,password,port,schema,tables,sslMode');
  assert.equal(definitions.XataOASIS.fields.find(field => field.key === 'password').secret, true);
  assert.equal(definitions.CloudflareD1OASIS.fields.find(field => field.key === 'apiToken').secret, true);
});
