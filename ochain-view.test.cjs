const test = require('node:test');
const assert = require('node:assert/strict');
const { isHolonId, path, describe } = require('./ochain-view.js');
const id = '11111111-2222-3333-4444-555555555555';
const child = '22222222-2222-3333-4444-555555555555';

test('the route names the holon and the chosen options', () => {
  assert.equal(path(id), `ochain/verify/${id}?includeReplicas=false&includeAnchors=false`);
  assert.equal(path(id, { replicas: true, anchors: true }), `ochain/verify/${id}?includeReplicas=true&includeAnchors=true`);
  for (const bad of ['', 'x', '../admin', '00000000-0000-0000-0000-000000000000', undefined]) {
    assert.equal(isHolonId(bad), false);
    assert.throws(() => path(bad), /Enter a holon ID/);
  }
});

test('a verified holon shows its counts and fingerprint', () => {
  const view = describe({ holonId: id.toUpperCase(), status: 'Verified', checkedHolons: 3, checkedVersions: 7, root: 'ab' }, id);
  assert.equal(view.tone, 'ok');
  assert.deepEqual(view.facts, [['Holons checked', 3], ['Versions checked', 7]]);
  assert.equal(view.root, 'ab');
});

test('without a kept fingerprint the answer is not Verified and says what is not proven', () => {
  const view = describe({ holonId: id, status: 'Consistent', message: 'All 1 stamped holons match.', notProven: ['Whether newer versions were removed.'] }, id);
  assert.equal(view.title, 'No problem found');
  assert.deepEqual(view.details, ['Whether newer versions were removed.']);
});

test('a kept fingerprint is sent, and a wrong one is refused before anything is sent', () => {
  const root = 'ab'.repeat(32);
  assert.ok(path(id, { knownRoot: root }).endsWith('&knownRoot=' + root));
  for (const bad of ['ab', 'zz'.repeat(32), root + '&x=1']) assert.throws(() => path(id, { knownRoot: bad }), /64 characters/);
});

test('a tampered child is named with its depth and reason', () => {
  const view = describe({ holonId: id, status: 'Broken', firstMismatch: { holonId: child, version: 2, reason: 'The content does not match.', path: [id, child] } }, id);
  assert.equal(view.tone, 'bad');
  assert.deepEqual(view.details, [`Holon ${child} (1 level below), version 2: The content does not match.`]);
});

test('a holon the reader cannot see is not named', () => {
  const view = describe({ holonId: id, status: 'Broken', firstMismatch: { holonId: '00000000-0000-0000-0000-000000000000', version: 1, reason: 'Hidden.', path: [] } }, id);
  assert.match(view.details[0], /^A holon you cannot see, version 1/);
});

test('replicas, the trusted provider and anchors are reported', () => {
  const view = describe({ holonId: id, status: 'Conflict', trustedProvider: 'MongoDBOASIS', anchoredVersions: 1, notAnchoredVersions: 2,
    replicas: [{ provider: 'SQLLiteDBOASIS', state: 'Conflict' }, { provider: 'Neo4jOASIS', state: 'Same' }] }, id, { anchors: true });
  assert.deepEqual(view.replicas.map(item => item.tone), ['bad', 'ok']);
  assert.match(view.details.at(-1), /MongoDBOASIS/);
  assert.deepEqual(view.facts.slice(-2), [['Versions on a chain', 1], ['Not on a chain yet', 2]]);
});

test('an answer for another holon or without a known status is refused', () => {
  assert.throws(() => describe({ holonId: child, status: 'Verified' }, id), /not for the holon/);
  assert.throws(() => describe({ holonId: id, status: 'Fine' }, id), /did not return/);
});

test('the sandbox page loads the module before it is used', () => {
  const html = require('node:fs').readFileSync(`${__dirname}/web4-sandbox.html`, 'utf8');
  assert.ok(html.indexOf('src="ochain-view.js') > 0 && html.indexOf('src="ochain-view.js') < html.indexOf('OChainView.'));
  for (const name of ['id', 'btn', 'example', 'known', 'replicas', 'anchors', 'note', 'result']) assert.ok(html.includes(`id="oc-${name}"`), name);
});
