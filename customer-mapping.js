(() => {
  const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
  const mappingLine = new RegExp(`^(?:"(${UUID})"|(${UUID}))\\s*={1,2}(?!=)\\s*(.+)$`, 'i');
  const subscriptionPath = new RegExp(`/(?:subscriptionId|subscriptions)/(${UUID})(?:/|$)`, 'i');
  const exactSubscriptionId = new RegExp(`^${UUID}$`, 'i');
  const sentinelBrowse = /^browse\/microsoft\.securityinsightsarg\/sentinel\/?$/i;
  const sentinelProvider = /\/providers\/Microsoft\.SecurityInsightsArg\/Sentinel\//i;
  const sentinelResource = /\/providers\/(?:Microsoft\.SecurityInsightsArg\/Sentinel|Microsoft\.OperationalInsights\/workspaces)\/[^/]+\/?$/i;
  const linkSelector = 'a[href], [role="link"][href]';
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

  function isWorkspaceRoute(route) {
    return /\/workspaceName\/[^/]+\/?$/i.test(route) || sentinelResource.test(route);
  }

  function workspaceSubscriptionId(href) {
    const route = portalRoute(href);
    return isWorkspaceRoute(route) ? subscriptionId(route) : '';
  }

  function workspaceLinks(container) {
    return [...container.querySelectorAll(linkSelector)].flatMap((link) => {
      const route = portalRoute(link.getAttribute('href'));
      if (!isWorkspaceRoute(route)) return [];
      const id = subscriptionId(route);
      return id ? [{ link, id, sentinel: sentinelProvider.test(route) }] : [];
    });
  }

  function browseRoots(document) {
    const roots = [document];
    for (const root of roots) {
      for (const element of root.querySelectorAll('*')) {
        if (element.shadowRoot) roots.push(element.shadowRoot);
        if (element.matches('iframe, frame') && element.getClientRects().length && element.contentDocument?.body) {
          roots.push(element.contentDocument);
        }
      }
    }
    return roots;
  }

  function readBrowseRows(root) {
    // Azure's newer browse view can lay out column headers and rows independently.
    // Use rendered positions to pair the Directory text with the Sentinel link in the same row.
    const document = root.ownerDocument || root;
    const links = workspaceLinks(root).flatMap(({ link, id }) => {
      const rect = link.getBoundingClientRect();
      return rect.width && rect.height && document.defaultView.getComputedStyle(link).visibility === 'visible'
        ? [{ id, rect }]
        : [];
    });
    if (!links.length) return null;

    const text = [];
    const walker = document.createTreeWalker(root.body || root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.textContent.replace(/\s+/g, ' ').trim();
      const parent = node.parentElement;
      if (!value || !parent || parent.closest('script, style, [hidden]') ||
        document.defaultView.getComputedStyle(parent).visibility !== 'visible') continue;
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
            label.left >= directory.left - 16 && label.left < group.rect.left - 16 &&
            label.top <= middle && label.bottom >= middle
          ).sort((a, b) => a.rect.left - b.rect.left);
          return { ids: new Set([id]), name: names.map(({ value }) => value).join(' ') };
        });
      if (rows.some(({ name }) => name)) return rows;
    }
    return null;
  }

  function readGridRows(root, isBrowsePage) {
    const gridSelector = 'table, [role="grid"], [role="treegrid"], [role="table"], .fui-DataGrid, .fui-Table';
    const rowSelector = 'tr, [role="row"], .fui-DataGridRow, .fui-TableRow';
    const headerSelector = 'th, [role="columnheader"], .fui-DataGridHeaderCell, .fui-TableHeaderCell';
    const cellSelector = `td, [role="cell"], [role="gridcell"], .fui-DataGridCell, .fui-TableCell, ${headerSelector}`;
    const readText = (node) => (node.innerText ?? node.textContent).replace(/\s+/g, ' ').trim();
    const result = [];
    let found = false;

    for (const grid of root.querySelectorAll(gridSelector)) {
      if (!grid.getClientRects().length) continue;
      const rows = [...grid.querySelectorAll(rowSelector)].filter((row) => row.closest(gridSelector) === grid);
      const getCells = (row) => [...row.querySelectorAll(cellSelector)].filter((cell) => cell.closest(rowSelector) === row);
      const columns = rows.map(getCells)
        .filter((cells) => cells.some((cell) => cell.matches(headerSelector)))
        .map((header) => {
          const names = header.map((cell) => [readText(cell), cell.getAttribute('aria-label'), cell.getAttribute('title')]
            .filter(Boolean).map((value) => value.trim().toLowerCase()));
          return {
            header,
            directoryIndex: names.findIndex((labels) => labels.some((label) => directoryLabels.includes(label))),
            subIndex: names.findIndex((labels) => labels.some((label) => ['subscription', 'předplatné'].includes(label)))
          };
        })
        .find(({ directoryIndex }) => directoryIndex >= 0);
      if (!columns) continue;
      const { header, directoryIndex, subIndex } = columns;

      const readRow = (row) => {
        const cells = getCells(row);
        const column = (index) => {
          if (index < 0) return null;
          const ariaIndex = header[index].getAttribute('aria-colindex');
          if (ariaIndex && cells.some((cell) => cell.hasAttribute('aria-colindex'))) {
            return cells.find((cell) => cell.getAttribute('aria-colindex') === ariaIndex);
          }
          return cells.length === header.length ? cells[index] : null;
        };
        const links = workspaceLinks(row).filter(({ link }) => link.closest(rowSelector) === row);
        const sentinel = links.some((entry) => entry.sentinel);
        const ids = new Set(links.map(({ id }) => id));
        if (!ids.size) {
          for (const link of column(subIndex)?.querySelectorAll(linkSelector) || []) {
            const id = subscriptionId(portalRoute(link.getAttribute('href')));
            if (id) ids.add(id);
          }
        }
        const directory = column(directoryIndex);
        return { sentinel, ids, name: directory ? readText(directory) : '' };
      };

      const data = rows.filter((row) => row.getClientRects().length &&
        !row.querySelector(headerSelector) && getCells(row).length).map(readRow);
      if (!isBrowsePage && !data.some((row) => row.sentinel)) continue;
      found = true;
      result.push(...data);
    }
    return { found, rows: result };
  }

  function readAzureMappings(root) {
    const isBrowsePage = sentinelBrowse.test(portalRoute(root.URL));
    const roots = isBrowsePage ? browseRoots(root) : [root];
    const rows = [];
    let found = false;
    for (const scope of roots) {
      const grid = readGridRows(scope, isBrowsePage);
      const browseRows = isBrowsePage ? readBrowseRows(scope) : null;
      const usableCount = (records) => records.filter(({ ids, name }) => ids.size === 1 && name && !/^[-–—]+$/.test(name)).length;
      const chosen = browseRows && usableCount(browseRows) > usableCount(grid.rows)
        ? { rows: browseRows, found: true }
        : grid;
      found ||= chosen.found;
      rows.push(...chosen.rows);
    }
    return { found, isBrowsePage, ...collectMappings(rows) };
  }

  function collectMappings(rows) {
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
    return { mappings: [...candidates], conflicts: conflicts.size, skipped };
  }

  function parseCsv(input, separator) {
    const records = [];
    let row = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < input.length; i += 1) {
      const char = input[i];
      if (char === '"' && (quoted || !cell)) {
        if (quoted && input[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = !quoted;
        }
      } else if (!quoted && (char === separator || char === '\n' || char === '\r')) {
        row.push(cell);
        cell = '';
        if (char !== separator) {
          if (row.some(Boolean)) records.push(row);
          row = [];
          if (char === '\r' && input[i + 1] === '\n') i += 1;
        }
      } else {
        cell += char;
      }
    }
    if (quoted) return [];
    if (cell || row.length) records.push([...row, cell]);
    return records;
  }

  function readAzureCsv(input) {
    const nameHeaders = [...directoryLabels, 'directory name', 'tenant name', 'customer name', 'název adresáře'];
    const idHeaders = ['id', 'resourceid', 'subscriptionid', 'subscription', 'předplatné', 'idpředplatného', 'idprostředku'];
    const csv = input.replace(/^\uFEFF/, '');
    for (const delimiter of [',', ';', '\t']) {
      const [header, ...records] = parseCsv(csv, delimiter);
      if (!header) continue;
      const labels = header.map((cell) => cell.trim().toLowerCase());
      const nameIndex = labels.findIndex((label) => nameHeaders.includes(label));
      const idIndexes = labels.flatMap((label, index) => idHeaders.includes(label.replace(/[\s_-]+/g, '')) ? [index] : []);
      if (nameIndex < 0 || !idIndexes.length) continue;

      const rows = records.map((row) => {
        const ids = new Set();
        for (const index of idIndexes) {
          const value = (row[index] || '').trim();
          const id = exactSubscriptionId.test(value) ? value.toLowerCase() : subscriptionId(value);
          if (id) ids.add(id);
        }
        return { ids, name: (row[nameIndex] || '').replace(/\s+/g, ' ').trim() };
      });
      return collectMappings(rows);
    }
    return null;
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

  globalThis.SentinelOwnerAlertCustomers = { parseMappings, workspaceSubscriptionId, readAzureMappings, readAzureCsv, mergeAzureMappings };
})();
