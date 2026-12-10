(() => {
  const customers = globalThis.SentinelOwnerAlertCustomers;
  const label = 'data-sentinel-owner-alert-customer';
  const fontSize = '--sentinel-owner-alert-workspace-font-size';
  const frameOrigin = 'https://sandbox-1.reactblade.portal.azure.net';

  function sidebarLinks(root) {
    // Azure can switch between the compact sidebar and the full workspace list
    // while keeping the same workspace links. Neither layout needs a header.
    return root.querySelectorAll(':is(.fui-DataGrid, [role="grid"]) a.fxBrowseGridNonSelectable[href]');
  }

  function createLabeler() {
    const labeled = new Map();

    return (links, mappings) => {
      const pendingRemoval = new Set(labeled.keys());
      for (const link of links) {
        const name = mappings.get(customers.workspaceSubscriptionId(link.getAttribute('href')));
        if (!name) continue;
        pendingRemoval.delete(link);
        const doc = link.ownerDocument;
        const currentTitle = link.getAttribute('title');
        let previous = labeled.get(link);
        if (!previous) {
          previous = { title: currentTitle, hint: null, fontSize: link.style.getPropertyValue(fontSize) };
          labeled.set(link, previous);
          link.style.setProperty(fontSize, doc.defaultView.getComputedStyle(link).fontSize);
        }
        if (currentTitle !== previous.hint) previous.title = currentTitle;
        const workspace = link.textContent.replace(/\s+/g, ' ').trim();
        const hint = workspace ? `${name} (${workspace})` : name;
        if (currentTitle !== hint) link.setAttribute('title', hint);
        if (link.getAttribute(label) !== name) link.setAttribute(label, name);
        previous.hint = hint;
      }

      for (const link of pendingRemoval) {
        const previous = labeled.get(link);
        link.removeAttribute(label);
        if (previous.fontSize) link.style.setProperty(fontSize, previous.fontSize);
        else link.style.removeProperty(fontSize);
        if (link.getAttribute('title') === previous.hint) {
          if (previous.title === null) link.removeAttribute('title');
          else link.setAttribute('title', previous.title);
        }
        labeled.delete(link);
      }
    };
  }

  globalThis.SentinelOwnerAlertLabels = { createLabeler, sidebarLinks };
  if (typeof window === 'undefined' || window === window.top || location.origin !== frameOrigin ||
      globalThis.sentinelSidebarLabelsStarted) return;
  globalThis.sentinelSidebarLabelsStarted = true;

  async function startSidebarLabels() {
    // Azure's frame may hide its parent origin after navigation. Verify it
    // with the browser's sender metadata before reading any stored mappings.
    const response = await chrome.runtime.sendMessage({ type: 'AUTHORIZE_WORKSPACE_LABELS' });
    if (!response?.ok) return;

    const updateLabels = createLabeler();
    let mappings = new Map();
    let renderQueued = false;
    let storageChanged = false;
    function render() {
      updateLabels(mappings.size ? sidebarLinks(document) : [], mappings);
    }

    const observer = new MutationObserver(() => {
      if (!mappings.size || renderQueued) return;
      renderQueued = true;
      queueMicrotask(() => {
        renderQueued = false;
        render();
      });
    });
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['href', 'class', 'title', label]
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.customerMappingText) return;
      storageChanged = true;
      mappings = customers.parseMappings(changes.customerMappingText.newValue).mappings;
      render();
    });
    const { customerMappingText } = await chrome.storage.local.get({ customerMappingText: '' });
    if (!storageChanged) {
      mappings = customers.parseMappings(customerMappingText).mappings;
      render();
    }
  }

  startSidebarLabels().catch((error) => console.warn('[Sentinel Owner Alert] Sidebar labels:', error));
})();
