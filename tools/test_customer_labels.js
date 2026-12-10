require('../customer-mapping.js');
require('../customer-labels.js');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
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
let visibleLinks = [first, second];
const root = {
  querySelectorAll(selector) {
    assert.equal(selector, ':is(.fui-DataGrid, [role="grid"]) a.fxBrowseGridNonSelectable[href]');
    return visibleLinks;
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

// Closing the workspace detail can replace the grid links with new elements.
const replacement = workspaceLink(firstId);
visibleLinks = [replacement];
const savedMappings = new Map([[firstId, 'Customer A']]);
render(sidebarLinks(root), savedMappings);
assert.equal(replacement.getAttribute(label), 'Customer A');
replacement.removeAttribute(label);
replacement.setAttribute('title', 'Re-rendered title');
render(sidebarLinks(root), savedMappings);
assert.equal(replacement.getAttribute(label), 'Customer A');
render([], new Map());
assert.equal(replacement.getAttribute('title'), 'Re-rendered title');

async function testReload() {
  const frameOrigin = 'https://sandbox-1.reactblade.portal.azure.net';
  const portal = 'https://portal.azure.com/#view/Microsoft_Azure_Security_Insights/MainMenuBlade';
  let onMessage;
  const event = { addListener() {} };
  const background = {
    runtime: {
      onInstalled: event,
      onStartup: event,
      onMessage: { addListener(listener) { onMessage = listener; } }
    },
    permissions: { onAdded: event, onRemoved: event },
    notifications: { onClicked: event, onClosed: event }
  };
  const readScript = (file) => fs.readFileSync(require.resolve('../' + file), 'utf8');
  vm.runInNewContext(readScript('background.js'), { chrome: background, URL });
  const sender = { url: frameOrigin + '/browse', tab: { url: portal }, frameId: 7 };
  const stored = { customerMappingText: firstId + ' = Saved customer' };

  async function loadFrame(senderInfo) {
    const newLink = workspaceLink(firstId);
    visibleLinks = [newLink];
    let reads = 0;
    const frame = {
      window: { top: {} },
      location: { origin: frameOrigin, ancestorOrigins: ['null'] },
      document: { ...root, documentElement: {} },
      MutationObserver: class { observe() {} },
      SentinelOwnerAlertCustomers: globalThis.SentinelOwnerAlertCustomers,
      console,
      chrome: {
        runtime: {
          sendMessage: (message) => new Promise((resolve) => onMessage(message, senderInfo, resolve))
        },
        storage: {
          onChanged: event,
          local: { get: async () => { reads += 1; return stored; } }
        }
      }
    };
    vm.runInNewContext(readScript('customer-labels.js'), frame);
    await new Promise(setImmediate);
    return { label: newLink.getAttribute(label), reads };
  }

  assert.deepEqual(await loadFrame(sender), { label: 'Saved customer', reads: 1 });
  assert.deepEqual(await loadFrame(sender), { label: 'Saved customer', reads: 1 });
  assert.deepEqual(await loadFrame({ ...sender, tab: { url: 'https://example.com' } }), { label: null, reads: 0 });
  assert.deepEqual(await loadFrame({ ...sender, url: 'https://example.com' }), { label: null, reads: 0 });
}

testReload().then(() => console.log('Workspace sidebar label and reload tests passed.')).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
