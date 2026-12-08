require('../customer-mapping.js');

const assert = require('node:assert/strict');
const { parseMappings, workspaceSubscriptionId, mergeAzureMappings, readAzureCsv, readAzureMappings } = globalThis.SentinelOwnerAlertCustomers;

const firstId = '11111111-2222-3333-4444-555555555555';
const secondId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const input = [
  `${firstId} = Firma A`,
  `("${secondId.toUpperCase()}" == "Firma B";)`
].join('\r\n');

const { mappings, errors } = parseMappings(input);
assert.deepEqual([...mappings], [[firstId, 'Firma A'], [secondId, 'Firma B']]);
assert.deepEqual(errors, []);
assert.equal(parseMappings('').mappings.size, 0);
assert.deepEqual(parseMappings(`\n${input}\n${secondId} = Duplicate\ninvalid`).errors, [
  { line: 4, type: 'duplicate' },
  { line: 5, type: 'invalid' }
]);

const blade = `#blade/Microsoft_Azure_Security_Insights/MainMenuBlade/subscriptionId/${firstId}/resourceGroup/demo/workspaceName/shared`;
const resource = `/subscriptions/${secondId.toUpperCase()}/resourceGroups/demo/providers/Microsoft.OperationalInsights/workspaces/shared`;
assert.equal(workspaceSubscriptionId(blade), firstId);
assert.equal(workspaceSubscriptionId(`#${encodeURIComponent(resource)}`), secondId);
assert.equal(workspaceSubscriptionId(resource + '/providers/Microsoft.SecurityInsights/incidents/123'), '');
assert.equal(workspaceSubscriptionId('https://example.com' + resource), '');
assert.equal(workspaceSubscriptionId(resource.replace('Microsoft.OperationalInsights/workspaces', 'microsoft.securityinsightsarg/sentinel')), secondId);

const draft = `${firstId} = Ruční název`;
const merged = mergeAzureMappings(draft, [[firstId, 'Directory A'], [secondId, 'Firma "B";']]);
assert.equal(merged.added, 1);
assert.deepEqual([...parseMappings(merged.text).mappings], [[firstId, 'Ruční název'], [secondId, 'Firma "B";']]);
assert.deepEqual(mergeAzureMappings(merged.text, [[secondId, 'Another name']]), { text: merged.text, added: 0 });

assert.deepEqual(readAzureCsv(`\uFEFF"Directory","Resource ID"\r\n"Firma B, ""Ltd""","${resource}"`), {
  mappings: [[secondId, 'Firma B, "Ltd"']], conflicts: 0, skipped: 0
});
assert.deepEqual(readAzureCsv(`Subscription ID;Directory\n${firstId};A\n${firstId};A\n${secondId};B\n${secondId};C\ninvalid;D`), {
  mappings: [[firstId, 'A']], conflicts: 1, skipped: 1
});
assert.equal(readAzureCsv('Name,Subscription\nworkspace,Production'), null);
assert.equal(readAzureCsv('Directory,Resource ID\n"Unclosed'), null);

// Browse view hosted in a closed shadow root without a semantic table.
const rect = (left, top, width) => ({ left, top, width, height: 20, right: left + width, bottom: top + 20 });
const headerFragments = [
  ['Directory', rect(220, 10, 70)],
  ['Resource group', rect(420, 16, 100)]
];
const directoryFragments = [['Firma A', rect(220, 59, 80)]];
const link = {
  getAttribute: () => '#resource' + resource.replace('Microsoft.OperationalInsights/workspaces', 'microsoft.securityinsightsarg/sentinel'),
  getBoundingClientRect: () => rect(20, 50, 100)
};
const document = {
  URL: 'https://portal.azure.com/#browse/microsoft.securityinsightsarg%2Fsentinel',
  defaultView: { getComputedStyle: () => ({ visibility: 'visible' }) },
  createTreeWalker: (scope) => {
    const fragments = scope === closedRoot ? directoryFragments : headerFragments;
    const nodes = fragments.map(([textContent, bounds]) => ({
      textContent, bounds, parentElement: { closest: () => null }
    }));
    return { nextNode: () => nodes.shift() };
  },
  createRange: () => ({
    selectNodeContents(node) { this.bounds = node.bounds; },
    getBoundingClientRect() { return this.bounds; }
  }),
  querySelectorAll: (selector) => selector === '*' ? [icon, failingElement, host, inaccessibleFrame] : []
};
const htmlNamespace = 'http://www.w3.org/1999/xhtml';
const icon = { namespaceURI: 'http://www.w3.org/2000/svg', matches: () => false };
const failingElement = { namespaceURI: htmlNamespace, matches: () => false };
const host = {
  localName: 'div',
  namespaceURI: htmlNamespace,
  matches: () => false,
  shadowRoot: null
};
const inaccessibleFrame = {
  localName: 'iframe',
  matches: (selector) => selector.includes('iframe'),
  getClientRects: () => [rect(0, 0, 300)],
  contentDocument: null
};
const closedRoot = { ownerDocument: document, querySelectorAll: (selector) => selector.startsWith('a[href]') ? [link] : [] };
globalThis.NodeFilter = { SHOW_TEXT: 4 };
const inspected = [];
globalThis.chrome = { dom: { openOrClosedShadowRoot: (element) => {
  inspected.push(element);
  if (element === failingElement) throw new TypeError('Fixture shadow root read failed');
  return element === host ? closedRoot : null;
} } };
assert.deepEqual(readAzureMappings(document), {
  found: true, isBrowsePage: true, mappings: [[secondId, 'Firma A']], conflicts: 0, skipped: 0,
  diagnostics: { roots: 2, workspaceLinks: 1, directoryHeaders: 1, unreadableFrames: 1, shadowReadErrors: 1 }
});
assert.deepEqual(inspected, [failingElement, host]);
delete globalThis.chrome;
assert.deepEqual(readAzureMappings(document).diagnostics, { roots: 1, workspaceLinks: 0, directoryHeaders: 0, unreadableFrames: 1, shadowReadErrors: 0 });

// A Fluent grid can hide its Subscription column and render duplicate workspace names.
const visible = () => [rect(0, 0, 1)];
const makeLink = (path) => ({
  textContent: 'Same workspace',
  getAttribute: () => `https://portal.azure.com#resource${path}`
});
const makeCell = (textContent, links = [], columnIndex = null) => ({
  textContent,
  getAttribute: (name) => name === 'aria-colindex' ? columnIndex : null,
  hasAttribute: (name) => name === 'aria-colindex' && columnIndex !== null,
  querySelectorAll: () => links
});
const headerCells = [
  makeCell('Name', [], '1'),
  makeCell('Directory', [], '2')
];
headerCells.forEach((cell) => {
  cell.matches = (selector) => selector.includes('.fui-DataGridHeaderCell');
});
const sentinelPath = resource.replace('Microsoft.OperationalInsights/workspaces', 'microsoft.securityinsightsarg/sentinel');
const gridRows = [
  headerCells,
  [makeCell('Customer A', [], '2'), makeCell('Same workspace', [makeLink(sentinelPath)], '1')],
  [makeCell('Same workspace', [makeLink(sentinelPath.replace(secondId.toUpperCase(), firstId))], '1'), makeCell('Customer B', [], '2')]
].map((cells, index) => {
  const row = {
    getClientRects: visible,
    closest: () => grid,
    querySelector: (selector) => index === 0 && selector.includes('.fui-DataGridHeaderCell') ? cells[0] : null,
    querySelectorAll: (selector) => selector.startsWith('a[href]') ? cells.flatMap((cell) => cell.querySelectorAll()) : cells
  };
  cells.forEach((cell) => {
    cell.matches ||= () => false;
    cell.closest = () => row;
    cell.querySelectorAll().forEach((anchor) => { anchor.closest = () => row; });
  });
  return row;
});
const grid = {
  getClientRects: visible,
  querySelectorAll: (selector) => selector.includes('.fui-DataGridRow') ? gridRows : []
};
const fluentDocument = {
  URL: document.URL,
  querySelectorAll: (selector) => selector.includes('.fui-DataGrid') ? [grid] : []
};
assert.deepEqual(readAzureMappings(fluentDocument), {
  found: true, isBrowsePage: true, mappings: [[secondId, 'Customer A'], [firstId, 'Customer B']], conflicts: 0, skipped: 0,
  diagnostics: { roots: 1, workspaceLinks: 0, directoryHeaders: 0, unreadableFrames: 0, shadowReadErrors: 0 }
});
const browseFrame = { ...fluentDocument, URL: 'https://sandbox-1.reactblade.portal.azure.net/browser' };
assert.deepEqual(readAzureMappings(browseFrame, { browseFrame: true }).mappings, [
  [secondId, 'Customer A'], [firstId, 'Customer B']
]);

console.log('Customer mapping tests passed.');
