// Turns an answer from GET api/ochain/verify/{holonId} into words. Used by the WEB4 sandbox and, as the same file, by OPORTAL.
(function (root) {
  'use strict';

  const GUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const STATUSES = {
    Verified: ['ok', 'Verified', 'Nothing here has changed since the fingerprint you kept.'],
    Consistent: ['ok', 'No problem found', 'Everything stored agrees with itself. Some things cannot be proven from stored data alone:'],
    Broken: ['bad', 'Changed outside OASIS', 'Something no longer matches the stamp made when it was saved.'],
    Suspect: ['bad', 'Suspect', 'A stamp is missing or does not fit, although there should be one.'],
    Conflict: ['bad', 'Providers disagree', 'Two providers hold different versions. Nothing was repaired.'],
    Partial: ['warn', 'Partly protected', 'Everything with a stamp matches, but some holons or versions have none.'],
    Unprotected: ['warn', 'Not protected', 'This holon has no stamp. It was saved while OCHAIN was off for it.'],
    Unavailable: ['warn', 'Could not be checked', 'The check could not be finished.']
  };
  const REPLICAS = {
    Same: ['ok', 'Same version'], Behind: ['warn', 'Not caught up yet'], Ahead: ['warn', 'Has a newer version'],
    Conflict: ['bad', 'Different version'], Broken: ['bad', 'Does not match its stamp'], StampMissing: ['bad', 'Stamp missing'],
    OnlyThisHasStamp: ['bad', 'Has a stamp the checked copy lacks'], Unprotected: ['warn', 'No stamp'],
    Missing: ['warn', 'No copy here'], Unavailable: ['warn', 'Could not be read']
  };

  function isHolonId(value) {
    return GUID.test(value || '') && value !== '00000000-0000-0000-0000-000000000000';
  }

  function path(id, { replicas = false, anchors = false, knownRoot = '' } = {}) {
    if (!isHolonId(id)) throw new Error('Enter a holon ID, for example 1a2b3c4d-1111-2222-3333-444455556666.');
    if (knownRoot && !/^[0-9a-f]{64}$/i.test(knownRoot)) throw new Error('A fingerprint has 64 characters, 0 to 9 and a to f.');
    return 'ochain/verify/' + id + '?includeReplicas=' + !!replicas + '&includeAnchors=' + !!anchors +
      (knownRoot ? '&knownRoot=' + knownRoot : '');
  }

  /** Throws when the answer is not a check of the holon that was asked for. */
  function describe(value, id, { anchors = false } = {}) {
    if (typeof value?.holonId !== 'string' || value.holonId.toLowerCase() !== String(id).toLowerCase())
      throw new Error('The answer is not for the holon you asked about.');
    const status = STATUSES[value.status];
    if (!status) throw new Error('The API did not return a check result.');
    const count = number => Number.isSafeInteger(number) ? number : 0;
    const facts = [
      ['Holons checked', count(value.checkedHolons)],
      ['Versions checked', count(value.checkedVersions)]
    ];
    if (count(value.unprotectedHolons)) facts.push(['Holons without a stamp', count(value.unprotectedHolons)]);
    if (count(value.unprotectedVersions)) facts.push(['Versions without a stamp', count(value.unprotectedVersions)]);
    if (anchors) facts.push(['Versions on a chain', count(value.anchoredVersions)], ['Not on a chain yet', count(value.notAnchoredVersions)]);
    const details = [];
    const mismatch = value.firstMismatch;
    if (mismatch) {
      const depth = Array.isArray(mismatch.path) ? mismatch.path.length - 1 : 0;
      const where = !isHolonId(mismatch.holonId) ? 'A holon you cannot see'
        : 'Holon ' + mismatch.holonId + (depth > 0 ? ' (' + depth + (depth === 1 ? ' level' : ' levels') + ' below)' : '');
      details.push(where + ', version ' + count(mismatch.version) + ': ' + (mismatch.reason || 'it does not match.'));
    } else if (value.status === 'Consistent' && Array.isArray(value.notProven) && value.notProven.length)
      details.push(...value.notProven.map(String));
    else if (value.message) details.push(String(value.message));
    if (value.trustedProvider) details.push('The copy on ' + value.trustedProvider + ' is the one with proof behind it.');
    return {
      tone: status[0], title: status[1], text: status[2], facts, details,
      root: typeof value.root === 'string' ? value.root : null,
      replicas: (Array.isArray(value.replicas) ? value.replicas : []).map(item => {
        const [tone, label] = REPLICAS[item?.state] || ['warn', 'Unknown'];
        return { provider: String(item?.provider ?? 'Unknown provider'), tone, label };
      })
    };
  }

  /** Draws a description into host with text nodes only. Class names start with prefix. */
  function render(document, host, view, prefix) {
    const add = (parent, tag, name, text) => {
      const node = document.createElement(tag);
      if (name) node.className = prefix + name;
      if (text != null) node.textContent = text;
      parent.appendChild(node);
      return node;
    };
    host.replaceChildren();
    const banner = add(host, 'div', '-banner ' + prefix + '-' + view.tone);
    add(banner, 'strong', '', view.title);
    add(banner, 'span', '', view.text);
    for (const detail of view.details) add(host, 'p', '-detail', detail);
    const facts = add(host, 'div', '-stats-grid');
    for (const [label, value] of view.facts) {
      const card = add(facts, 'div', '-stat-card');
      add(card, 'div', '-stat-label', label);
      add(card, 'div', '-stat-value', String(value));
    }
    if (view.replicas.length) {
      const list = add(host, 'ul', '-replicas');
      for (const replica of view.replicas) {
        const row = add(list, 'li', '-replica');
        add(row, 'span', '', replica.provider);
        add(row, 'span', '-' + replica.tone, replica.label);
      }
    }
    if (view.root) {
      const more = add(host, 'details', '-root');
      add(more, 'summary', '', 'Fingerprint of this holon and everything below it');
      add(more, 'p', '-detail', 'Keep it somewhere else and enter it next time. Then the check can show that nothing changed.');
      add(more, 'code', '', view.root);
    }
  }

  const api = { isHolonId, path, describe, render };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OChainView = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
