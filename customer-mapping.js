(() => {
  const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
  const mappingLine = new RegExp(`^(?:"(${UUID})"|(${UUID}))\\s*={1,2}(?!=)\\s*(.+)$`, 'i');
  const subscriptionPath = new RegExp(`/(?:subscriptionId|subscriptions)/(${UUID})(?:/|$)`, 'i');
  const sentinelBrowse = /^browse\/microsoft\.securityinsightsarg\/sentinel\/?$/i;
  const sentinelProvider = /\/providers\/Microsoft\.SecurityInsightsArg\/Sentinel\//i;
  const sentinelResource = /\/providers\/(?:Microsoft\.SecurityInsightsArg\/Sentinel|Microsoft\.OperationalInsights\/workspaces)\/[^/]+\/?$/i;
  const directoryLabels = ['directory', 'adresář'];
  const resourceGroupLabels = ['resource group', 'skupina prostředků'];

  function parseMappings(input) {
    const mappings = new Map();
    const errors = [];
    String(input || '').split(/\r?\n/).forEach((rawLine, index) => {
      let line = rawLine.trim().replace(/;$/, '').trimEnd();
      if (!line) return;
      if (line.startsWith('(') && line.endsWith(')')) line = line.slice(1, -1).trim();
      line = line.replace(/;$/, '').trimEnd();
      const match = mappingLine.exec(line);
      const name = match && match[3].trim();
      const quoted = name && name.length >= 2 && name.startsWith('"') && name.endsWith('"');
      const label = quoted ? name.slice(1, -1).trim() : name;
      if (!label || (!quoted && label.startsWith('='))) {
        errors.push({ line: index + 1, type: 'invalid' });
        return;
      }

      const id = (match[1] || match[2]).toLowerCase();
      if (mappings.has(id)) {
        errors.push({ line: index + 1, type: 'duplicate' });
        return;
      }
      mappings.set(id, label);
    });
    return { mappings, errors };
  }

  function portalRoute(href) {
    try {
      const url = new URL(href, 'https://portal.azure.com');
      if (url.origin !== 'https://portal.azure.com') return '';
      return decodeURIComponent(url.hash.slice(1) || url.pathname).split(/[?#]/, 1)[0];
    } catch {
      return '';
    }
  }

  function subscriptionId(route) {
    return subscriptionPath.exec(route)?.[1].toLowerCase() || '';
  }

  function workspaceSubscriptionId(href) {
    const route = portalRoute(href);
    if (!/\/workspaceName\/[^/]+\/?$/i.test(route) && !sentinelResource.test(route)) return '';
    return subscriptionId(route);
  }

  function readBrowseRows(root) {
    // Azure's newer browse view can lay out column headers and rows independently.
    // Use rendered positions to pair the Directory text with the Sentinel link in the same row.
    const links = [...root.querySelectorAll('a[href]')].flatMap((link) => {
      const route = portalRoute(link.getAttribute('href'));
      const id = sentinelProvider.test(route) && subscriptionId(route);
      if (!id) return [];
      const rect = link.getBoundingClientRect();
      return rect.width && rect.height ? [{ id, rect }] : [];
    });
    if (!links.length || !root.body) return null;

    const text = [];
    const walker = root.createTreeWalker(root.body, NodeFilter.SHOW_TEXT);
    const range = root.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.textContent.replace(/\s+/g, ' ').trim();
      if (!value || node.parentElement.closest('script, style, [hidden], [aria-hidden="true"]')) continue;
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width && rect.height) text.push({ value, rect });
    }

    const groups = text.filter(({ value }) => resourceGroupLabels.includes(value.toLowerCase()));
    const headers = text.filter(({ value }) => directoryLabels.includes(value.toLowerCase()));
    headers.sort((a, b) => b.rect.top - a.rect.top);
    for (const { rect: directory } of headers) {
      const group = groups.find(({ rect }) => rect.left > directory.right && Math.abs(rect.top - directory.top) < 8);
      if (!group) continue;

      const rows = links.filter(({ rect }) => rect.top > directory.bottom && rect.left < directory.left)
        .map(({ id, rect }) => {
          const middle = (rect.top + rect.bottom) / 2;
          const names = text.filter(({ rect: label }) =>
            label.left >= directory.left - 4 && label.left < group.rect.left - 4 &&
            label.top <= middle && label.bottom >= middle
          ).sort((a, b) => a.rect.left - b.rect.left);
          return { ids: new Set([id]), name: names.map(({ value }) => value).join(' ') };
        });
      if (rows.some(({ name }) => name)) return rows;
    }
    return null;
  }

  function readGridRows(root, isBrowsePage) {
    const gridSelector = 'table, [role="grid"], [role="treegrid"], [role="table"]';
    const rowSelector = 'tr, [role="row"]';
    const cellSelector = 'td, th, [role="cell"], [role="gridcell"], [role="columnheader"]';
    const readText = (node) => (node.innerText ?? node.textContent).replace(/\s+/g, ' ').trim();
    const result = [];
    let found = false;

    for (const grid of root.querySelectorAll(gridSelector)) {
      if (!grid.getClientRects().length) continue;
      const rows = [...grid.querySelectorAll(rowSelector)].filter((row) => row.closest(gridSelector) === grid);
      const getCells = (row) => [...row.querySelectorAll(cellSelector)].filter((cell) => cell.closest(rowSelector) === row);
      const columns = rows.map(getCells)
        .filter((cells) => cells.some((cell) => cell.matches('th, [role="columnheader"]')))
        .map((header) => {
          const names = header.map((cell) => readText(cell).toLowerCase());
          return {
            header,
            nameIndex: names.findIndex((name) => ['name', 'název'].includes(name)),
            directoryIndex: names.findIndex((name) => directoryLabels.includes(name)),
            subIndex: names.findIndex((name) => ['subscription', 'předplatné'].includes(name))
          };
        })
        .find(({ nameIndex, directoryIndex, subIndex }) => ![nameIndex, directoryIndex, subIndex].includes(-1));
      if (!columns) continue;
      const { header, nameIndex, directoryIndex, subIndex } = columns;

      const readRow = (row) => {
        const cells = getCells(row);
        const column = (index) => {
          const ariaIndex = header[index].getAttribute('aria-colindex');
          return (ariaIndex && cells.find((cell) => cell.getAttribute('aria-colindex') === ariaIndex)) || cells[index];
        };
        const resourceLinks = [...(column(nameIndex)?.querySelectorAll('a[href]') || [])];
        const resourceRoutes = resourceLinks.map((link) => portalRoute(link.getAttribute('href')));
        const sentinel = resourceRoutes.some((route) => sentinelProvider.test(route));
        const subscriptionLinks = [...(column(subIndex)?.querySelectorAll('a[href]') || [])];
        const ids = new Set(subscriptionLinks.map((link) => subscriptionId(portalRoute(link.getAttribute('href')))).filter(Boolean));
        resourceRoutes.filter((route) => sentinelResource.test(route)).forEach((route) => {
          const id = subscriptionId(route);
          if (id) ids.add(id);
        });
        const directory = column(directoryIndex);
        return { sentinel, ids, name: directory ? readText(directory) : '' };
      };

      const data = rows.filter((row) => row.getClientRects().length &&
        !row.querySelector('th, [role="columnheader"]') && getCells(row).length).map(readRow);
      if (!isBrowsePage && !data.some((row) => row.sentinel)) continue;
      found = true;
      result.push(...data);
    }
    return { found, rows: result };
  }

  function readAzureMappings(root) {
    const isBrowsePage = sentinelBrowse.test(portalRoute(root.URL));
    const grid = readGridRows(root, isBrowsePage);
    const browseRows = isBrowsePage ? readBrowseRows(root) : null;
    const usableCount = (rows) => rows.filter(({ ids, name }) => ids.size === 1 && name && !/^[-–—]+$/.test(name)).length;
    const { rows, found } = browseRows && usableCount(browseRows) > usableCount(grid.rows)
      ? { rows: browseRows, found: true }
      : grid;
    const candidates = new Map();
    const conflicts = new Set();
    let skipped = 0;

    for (const { ids, name } of rows) {
      if (ids.size !== 1 || !name || /^[-–—]+$/.test(name)) {
        skipped += 1;
        continue;
      }
      const [id] = ids;
      if (candidates.has(id) && candidates.get(id) !== name) conflicts.add(id);
      else candidates.set(id, name);
    }

    for (const id of conflicts) candidates.delete(id);
    return { found, isBrowsePage, mappings: [...candidates], conflicts: conflicts.size, skipped };
  }

  function mergeAzureMappings(input, imported) {
    const { mappings } = parseMappings(input);
    const additions = [];
    for (const [id, name] of imported) {
      if (mappings.has(id)) continue;
      additions.push(`${id} = "${name}"`);
      mappings.set(id, name);
    }
    return {
      text: additions.length ? [input.trimEnd(), ...additions].filter(Boolean).join('\n') : input,
      added: additions.length
    };
  }

  globalThis.SentinelOwnerAlertCustomers = { parseMappings, workspaceSubscriptionId, readAzureMappings, mergeAzureMappings };
})();
