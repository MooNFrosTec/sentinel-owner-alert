require('../customer-mapping.js');

const assert = require('node:assert/strict');
const { parseMappings, workspaceSubscriptionId, mergeAzureMappings } = globalThis.SentinelOwnerAlertCustomers;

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

console.log('Customer mapping tests passed.');
