(() => {
  const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
  const mappingLine = new RegExp(`^(?:"(${UUID})"|(${UUID}))\\s*={1,2}(?!=)\\s*(.+)$`, 'i');
  const subscriptionPath = new RegExp(`/(?:subscriptionId|subscriptions)/(${UUID})(?:/|$)`, 'i');

  function parseMappings(input) {
    const mappings = new Map();
    const errors = [];
    String(input || '').split(/\r?\n/).forEach((rawLine, index) => {
      let line = rawLine.trim().replace(/;$/, '').trimEnd();
      if (!line) return;
      if (line.startsWith('(') && line.endsWith(')')) line = line.slice(1, -1).trim();
      line = line.replace(/;$/, '').trimEnd();
      const match = mappingLine.exec(line);
      const name = match && match[3].trim().replace(/^"([^"]*)"$/, '$1').trim();
      if (!name || name.startsWith('=')) {
        errors.push({ line: index + 1, type: 'invalid' });
        return;
      }

      const id = (match[1] || match[2]).toLowerCase();
      if (mappings.has(id)) {
        errors.push({ line: index + 1, type: 'duplicate' });
        return;
      }
      mappings.set(id, name);
    });
    return { mappings, errors };
  }

  function workspaceSubscriptionId(href) {
    try {
      const url = new URL(href, 'https://portal.azure.com');
      if (url.origin !== 'https://portal.azure.com') return '';
      const route = decodeURIComponent(url.hash.slice(1) || url.pathname).split(/[?#]/, 1)[0];
      if (!/\/(?:workspaceName|providers\/Microsoft\.OperationalInsights\/workspaces)\/[^/]+\/?$/i.test(route)) return '';
      return subscriptionPath.exec(route)?.[1].toLowerCase() || '';
    } catch {
      return '';
    }
  }

  globalThis.SentinelOwnerAlertCustomers = { parseMappings, workspaceSubscriptionId };
})();
