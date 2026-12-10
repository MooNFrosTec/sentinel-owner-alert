require('../customer-mapping.js');
require('../customer-labels.js');

const assert = require('node:assert/strict');
const { createLabeler, sidebarLinks } = globalThis.SentinelOwnerAlertLabels;
const firstId = '11111111-2222-3333-4444-555555555555';
const secondId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const label = 'data-sentinel-owner-alert-customer';

function workspaceLink(id) {
  const attributes = new Map([
    ['href', `https://portal.azure.com#resource/subscriptions/${id}/resourcegroups/demo/providers/microsoft.securityinsightsarg/sentinel/shared`],
    ['title', 'Original title']
  ]);
  const properties = new Map();
  return {
    textContent: 'shared',
    ownerDocument: { defaultView: { getComputedStyle: () => ({ fontSize: '13px' }) } },
    getAttribute: (key) => attributes.get(key) ?? null,
    setAttribute: (key, value) => attributes.set(key, value),
    removeAttribute: (key) => attributes.delete(key),
    style: {
      getPropertyValue: (key) => properties.get(key) ?? '',
      setProperty: (key, value) => properties.set(key, value),
      removeProperty: (key) => properties.delete(key)
    }
  };
}

const first = workspaceLink(firstId);
const second = workspaceLink(secondId);
function grid(headings, links) {
  return { querySelectorAll: (selector) => {
    if (selector === '[role="columnheader"]') return headings.map((textContent) => ({ textContent }));
    assert.equal(selector, '[role="gridcell"] a.fxBrowseGridNonSelectable[href]');
    return links;
  } };
}
const root = {
  querySelectorAll(selector) {
    assert.equal(selector, '.fui-DataGrid[role="grid"]');
    return [grid(['Name'], [first, second]), grid(['Name', 'Directory'], [workspaceLink(firstId)])];
  }
};

const links = sidebarLinks(root);
assert.deepEqual(links, [first, second]);
const originalHref = first.getAttribute('href');
const render = createLabeler();
render(links, new Map([[firstId, 'Customer A'], [secondId, 'Customer B']]));
assert.equal(first.getAttribute(label), 'Customer A');
assert.equal(second.getAttribute(label), 'Customer B');
assert.equal(first.getAttribute('href'), originalHref);
assert.equal(first.getAttribute('title'), 'Customer A (shared)');
assert.equal(first.textContent, 'shared');

render(links, new Map([[firstId, 'Updated customer']]));
assert.equal(first.getAttribute(label), 'Updated customer');
assert.equal(second.getAttribute(label), null);
assert.equal(second.getAttribute('title'), 'Original title');

render([], new Map());
assert.equal(first.getAttribute(label), null);
assert.equal(first.getAttribute('title'), 'Original title');

console.log('Workspace sidebar label tests passed.');
