const DEFAULTS = {
  enabled: true,
  volume: 0.8,
  intervalSeconds: 2,
  targetOwner: 'SOC_Tier_1',
  focusModeEnabled: false,
  focusMyOwner: '',
  focusView: 'queueMine',
  focusHideOthers: true,
  notifyOnExisting: false,
  repeatWhilePresent: false,
  repeatSoundSeconds: 10,
  customSoundDataUrl: '',
  customSoundName: '',
  customSoundSize: 0,
  customSoundStoredAt: '',
  desktopNotifications: true,
  customCriticalHighlightEnabled: true,
  severityFilterEnabled: false,
  severityFilter: {
    Critical: true,
    High: true,
    Medium: true,
    Low: true,
    Informational: true,
    Unknown: true
  },
  scheduleEnabled: false,
  scheduleStart: '08:00',
  scheduleEnd: '18:00',
  scheduleDays: [1, 2, 3, 4, 5],
  autoRefreshBannerEnabled: true,
  autoRefreshSoundEnabled: false,
  autoRefreshSoundSeconds: 60,
  autoRefreshAutoEnable: false,
  lastStatus: {
    loaded: false,
    enabled: true,
    isSentinel: false,
    checks: 0,
    rows: 0,
    targetRows: 0,
    nonTargetRows: 0,
    eligibleRows: 0,
    customCriticalRows: 0,
    focusQueueRows: 0,
    focusMineRows: 0,
    focusOtherRows: 0,
    visibleRows: [],
    rememberedRows: [],
    lastCheck: null,
    lastCheckTs: 0,
    lastOwner: '',
    lastSeverity: '',
    lastAlert: '',
    lastIncident: '',
    lastError: '',
    scheduleAllowed: true,
    scheduleReason: '',
    autoRefreshFound: false,
    autoRefreshEnabled: null,
    autoRefreshLabel: '',
    autoRefreshLastAlert: ''
  }
};

function t(key, substitutions, fallback = '') {
  try {
    return chrome.i18n.getMessage(key, substitutions) || fallback || key;
  } catch (error) {
    return fallback || key;
  }
}

async function ensureDefaults() {
  const current = await chrome.storage.local.get({
    ...DEFAULTS,
    severityLevels: null,
    includeUnknownSeverity: true
  });
  const toSet = {};

  for (const [key, value] of Object.entries(DEFAULTS)) {
    if (current[key] === undefined) toSet[key] = value;
  }

  const severityFilter = { ...DEFAULTS.severityFilter, ...(current.severityFilter || {}) };
  if (current.severityLevels && typeof current.severityLevels === 'object') {
    toSet.severityFilter = {
      Critical: current.severityLevels.critical !== false,
      High: current.severityLevels.high !== false,
      Medium: current.severityLevels.medium !== false,
      Low: current.severityLevels.low !== false,
      Informational: current.severityLevels.informational !== false,
      Unknown: current.includeUnknownSeverity !== false
    };
  } else if (JSON.stringify(severityFilter) !== JSON.stringify(current.severityFilter || {})) {
    toSet.severityFilter = severityFilter;
  }

  if (current.scheduleDays && !Array.isArray(current.scheduleDays) && typeof current.scheduleDays === 'object') {
    toSet.scheduleDays = Object.entries(current.scheduleDays)
      .filter((entry) => entry[1] !== false)
      .map((entry) => Number(entry[0]))
      .filter((day) => day >= 0 && day <= 6);
  }

  if (Object.keys(toSet).length) await chrome.storage.local.set(toSet);
}

chrome.runtime.onInstalled.addListener(() => {
  ensureDefaults().catch(console.error);
  syncSidebarScript().catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  ensureDefaults().catch(console.error);
  syncSidebarScript().catch(console.error);
});

const sidebarScriptId = 'sentinel-workspace-labels';
const sidebarOrigin = 'https://sandbox-1.reactblade.portal.azure.net';
let sidebarScriptQueue = Promise.resolve();

function syncSidebarScript() {
  sidebarScriptQueue = sidebarScriptQueue.catch(() => {}).then(async () => {
    if (!chrome.scripting) return;
    const granted = await chrome.permissions.contains({
      permissions: ['scripting'],
      origins: [`${sidebarOrigin}/*`]
    });
    const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [sidebarScriptId] });
    if (granted && !registered.length) {
      await chrome.scripting.registerContentScripts([{
        id: sidebarScriptId,
        matches: [`${sidebarOrigin}/*`],
        css: ['customer-labels.css'],
        js: ['customer-mapping.js', 'customer-labels.js'],
        allFrames: true,
        runAt: 'document_idle',
        persistAcrossSessions: true
      }]);
    } else if (!granted && registered.length) {
      await chrome.scripting.unregisterContentScripts({ ids: [sidebarScriptId] });
    }
  });
  return sidebarScriptQueue;
}

for (const event of [chrome.permissions.onAdded, chrome.permissions.onRemoved]) {
  event.addListener(() => syncSidebarScript().catch(console.error));
}

const notificationTargets = new Map();

function notificationTargetKey(notificationId) {
  return `notificationTarget:${notificationId}`;
}

function safePortalUrl(value) {
  try {
    const url = new URL(value || '');
    return url.origin === 'https://portal.azure.com' ? url.href : '';
  } catch (error) {
    return '';
  }
}

function isAzureSidebarSender(sender) {
  if (!(sender?.frameId > 0) || !safePortalUrl(sender.tab?.url)) return false;
  try {
    return new URL(sender.url).origin === sidebarOrigin;
  } catch {
    return false;
  }
}

async function rememberNotificationTarget(notificationId, target) {
  notificationTargets.set(notificationId, target);
  if (chrome.storage.session) {
    await chrome.storage.session.set({ [notificationTargetKey(notificationId)]: target });
  }
}

async function getNotificationTarget(notificationId) {
  const remembered = notificationTargets.get(notificationId);
  if (remembered) return remembered;
  if (!chrome.storage.session) return null;
  const key = notificationTargetKey(notificationId);
  const stored = await chrome.storage.session.get(key);
  return stored[key] || null;
}

async function forgetNotificationTarget(notificationId) {
  notificationTargets.delete(notificationId);
  if (chrome.storage.session) {
    await chrome.storage.session.remove(notificationTargetKey(notificationId));
  }
}

function buildNotificationMessage(message) {
  const lines = [];
  if (message.severity) lines.push(t('severityLabel', [message.severity], `Severity: ${message.severity}`));
  if (message.owner) lines.push(t('ownerLabel', [message.owner], `Owner: ${message.owner}`));
  if (message.reason) lines.push(t('reasonLabel', [message.reason], `Reason: ${message.reason}`));
  return lines.length ? lines.join('\n') : (message.text || t('notificationDefault', undefined, 'Owner changed to target owner.'));
}

async function updateBadge(sender, message) {
  if (!sender || !sender.tab || !sender.tab.id) return;

  let text = '';
  let color = '#777777';
  if (message.enabled === false) {
    text = 'OFF';
    color = '#777777';
  } else if (message.isSentinel === false) {
    text = '';
    color = '#777777';
  } else if (message.autoRefreshFound === true && message.autoRefreshEnabled === false) {
    text = 'REF';
    color = '#c62828';
  } else if (Number(message.eligibleRows || 0) > 0) {
    text = String(message.eligibleRows).slice(0, 4);
    color = '#2e7d32';
  } else {
    text = 'OK';
    color = '#1976d2';
  }

  await chrome.action.setBadgeText({ tabId: sender.tab.id, text });
  await chrome.action.setBadgeBackgroundColor({ tabId: sender.tab.id, color });
  await chrome.action.setTitle({
    tabId: sender.tab.id,
    title: t('badgeTitle', [
      String(message.rows || 0),
      String(message.targetRows || 0),
      String(message.eligibleRows || 0),
      message.autoRefreshFound ? (message.autoRefreshEnabled ? 'ON' : 'OFF') : t('unknown')
    ])
  });
}

async function createNotification(message, sender) {
  const tabId = sender && sender.tab ? sender.tab.id : null;
  const windowId = sender && sender.tab ? sender.tab.windowId : null;
  const notificationId = `sentinel-owner-alert-${Date.now()}-${Math.random().toString(16).slice(2)}`;

  await chrome.notifications.create(notificationId, {
    type: 'basic',
    iconUrl: 'icon128.png',
    title: message.title ? `Sentinel: ${message.title}` : t('notificationAssigned', undefined, 'Sentinel incident assigned'),
    message: buildNotificationMessage(message),
    priority: message.severity === 'High' || message.severity === 'Critical' ? 2 : 1
  });

  await rememberNotificationTarget(notificationId, {
    tabId,
    windowId,
    url: safePortalUrl(message.href) || safePortalUrl(sender && sender.tab ? sender.tab.url : '')
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'AUTHORIZE_WORKSPACE_LABELS') {
    sendResponse({ ok: isAzureSidebarSender(sender) });
    return;
  }

  (async () => {
    if (message?.type === 'ENABLE_WORKSPACE_LABELS') {
      await syncSidebarScript();
      sendResponse({ ok: true });
      return;
    }
    await ensureDefaults();

    if (message && message.type === 'SENTINEL_OWNER_ALERT') {
      const cfg = await chrome.storage.local.get({ desktopNotifications: true });
      if (cfg.desktopNotifications !== false) {
        await createNotification(message, sender);
      }
    }

    if (message && message.type === 'SENTINEL_SCAN_STATUS') {
      await updateBadge(sender, message);
    }

    if (message && message.type === 'TEST_DESKTOP_NOTIFICATION') {
      await createNotification({
        title: t('testNotification', undefined, 'Test notification'),
        severity: 'Test',
        owner: 'SOC_Tier_1',
        reason: t('manualTest', undefined, 'manual test from extension popup')
      }, sender);
    }

    sendResponse({ ok: true });
  })().catch((error) => {
    console.error('[Sentinel Owner Alert] background error:', error);
    sendResponse({ ok: false, error: String(error && error.message ? error.message : error) });
  });
  return true;
});

chrome.notifications.onClicked.addListener((notificationId) => {
  (async () => {
    const target = await getNotificationTarget(notificationId);
    await chrome.notifications.clear(notificationId);
    await forgetNotificationTarget(notificationId);
    if (!target || !target.tabId) return;

    const update = { active: true };
    if (target.url) update.url = target.url;
    await chrome.tabs.update(target.tabId, update).catch(() => {});
    if (target.windowId) {
      await chrome.windows.update(target.windowId, { focused: true }).catch(() => {});
    }
  })().catch((error) => console.warn('[Sentinel Owner Alert] notification click error:', error));
});

chrome.notifications.onClosed.addListener((notificationId) => {
  forgetNotificationTarget(notificationId).catch(() => {});
});
