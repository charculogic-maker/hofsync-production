import {
  activateAuthLoopBreaker,
  canStartFirestoreLiveListeners,
  clearAuthLoopBreaker,
  enforceAuthLoopBreakerShell,
  ensureFirebaseAuthForTenant,
  getAuthContext,
  getTenantId,
  hideAppShellForAuthLockdown,
  initAuthModule,
  isAuthLoopBreakerActive,
  isFirebaseAuthActiveForTenant,
  isHelperUser,
  isOfficeUser,
  loginTenant,
  logoutTenant,
  promptLogin,
  registerFirebaseCoreReady,
  shutdownFirestoreClient,
  verifyAdminAction,
  waitForAuthReady,
  waitForAuthReadyOrNull,
  waitForFirebaseUser,
} from './auth.js';
import {
  addPendingSync,
  flushErrorTelemetry,
  flushPendingSyncs,
  refreshSyncConnectivityUi,
  getDeadPendingSyncs,
  getPendingSyncs,
  initSyncEngine,
  qaState,
  requeueDeadPendingSyncs,
  reportCriticalError,
  resetPendingSyncRetries,
  clearAllPendingSyncQueues,
  removeQueuedMutation,
  savePendingSyncs,
  updateSyncIndicator,
  writeFirestoreDocOrQueue,
} from './sync.js';
import {
  closeScanner,
  initScannerEngine,
  isScannerOverlayOpen,
  openScanner,
  resumeScannerListening,
} from './scanner.js';
import {
  activateHaccpTab,
  initHaccpModule,
  startHaccpLiveSync,
} from './haccp.js';
import {
  activateChargenDokuTab,
  activateThekenbuchPanel,
  initTraceabilityModule,
  stopChargenDokuBookView,
} from './traceability.js';
import {
  activateMhdTab,
  activateReceivingTab,
  getMhdProducts,
  applyReceivingMetzgereiVisibility,
  handleMhdBarcodeScan,
  handleMhdScannerStatus,
  initMhdModule,
  refreshReceivingTabUiSafe,
  renderMhdList,
  startMhdLiveSync,
  syncMhdSaveBarKeyboardOffset,
  bindMhdSaveBarViewportSync,
  closeMhdQtyNumpad,
  closeReceivingQtyNumpad,
  closeReceivingMhdEditor,
  updateMhdAdminSearchVisibility,
} from './mhd.js';
import {
  addRetterBoxCandidate,
  initRetterBoxModule,
  refreshRetterBoxModule,
} from './retter-box.js';
import {
  activateBatchesTab,
  activateKitchenTab,
  disableProductionModule,
  initProductionModule,
  loadProductionBatchesFromCloud,
  loadRecipesFromCloud,
  syncRecipeAdminFormVisibility,
} from './production.js';
import {
  activateAveryLabelsTab,
  disableAveryLabelsModule,
  initAveryLabelsModule,
} from './avery-labels.js';
import {
  BeffeCalcEngine,
  formatNumber,
  pickLatestFleischpreiseDoc,
} from './beffe_calc.js';
import {
  activateCutGlossaryTab,
  initCutGlossaryModule,
} from './cuts.js';
import {
  activateCounterRecipesTab,
  initCounterRecipesModule,
} from './recipes-counter.js';
import {
  activateTeamboardTab,
  initTeamboardModule,
  refreshTeamboardAdminPanel,
} from './teamboard.js';
import {
  initCustomerOrdersModule,
} from './customer-orders.js';
import { activateOrdersHubTab, activateTeamHubTab } from './team-tab.js';
import {
  ensureTeamEmployeesLoaded,
  extractActiveEmployeeNames,
  getTeamConfigDocId,
  getTeamEmployees,
  getTeamGroups,
  initTeamConfigModule,
  refreshAdminTeamConfigPanel,
  syncPushRegistration,
  verifyEmployeePin,
} from './team-config.js';
import { initQuickAlertModule } from './quick-alert.js';
import { initGermanDateInputs } from './date-input.js';
import { initDiscountMatrixUi } from './discount-matrix-ui.js';
import {
  getGlobalTenantId,
  getTenantCollection,
  getTenantCollectionPath,
  initTenantDb,
  canonicalTenantId,
  normalizeTenantId,
  setGlobalTenantId,
  tenantIdsMatch,
} from './tenant-db.js';
import { FIREBASE_BOOT_GRACE_MS, resolveFirebaseConfig, resolveFirebaseProjectKey, toFirebaseSdkConfig } from './firebase-config.js';
import {
  assertFirebaseProjectIsolation,
  ensureFirebaseApp,
  ensureFirestorePersistentCache,
  handleEmergencyLogoutParam,
  installSecretLogoutGestures,
  isEmergencyLogoutRequested,
} from './firebase-init.js';
import {
  createHttpsCallable,
  FUNCTIONS_REGION,
  getRegionalFunctions,
  resolveFunctionsBaseUrl,
} from './firebase-functions.js';
import { initAppCheckModule, waitForAppCheckReady } from './app-check.js';
import { areLocalFirebaseEmulatorsAttached } from './firebase-emulator.js';
import {
  applyEffectiveModulesToBranding,
  effectiveModulesEqual,
  hasAnyAdminModuleEnabled,
  hasModule,
  isKitchenModuleVisibleForSession,
  isTenantModuleEnabled,
  loadTenantEnabledModules,
  normalizeRoleModuleDefaults,
  normalizeTenantRoleForModules,
  publishEffectiveModules,
  readActiveEmployeeFromStorage,
  readCachedEffectiveModules,
  resolveTabsForClaimRole,
  stripLegacyKnowledgeDenials,
  subscribeTenantEnabledModules,
} from './tenant-modules.js';
import { getTenantDefaultTeam, getTerminalSettings, loadTenantShopSettings } from './tenant-settings.js';
import {
  initDevDashboard,
  isDevDashboardRoute,
  isTenantAdmin,
  showDevDashboardLoginRequired,
  useTenantAdminAuth,
} from './dev-dashboard.js';
import { initAppVersionUi } from './app-version.js';
import { initRemoteReloadWatcher } from './remote-reload.js';
import {
  consumeTenantAdminRedirectToast,
  isPlatformSuperAdmin,
} from './tenant-admin-auth.js';
import { logAndMapOperatorError } from './operator-errors.js';
import {
  ACTIVE_EMPLOYEE_STORAGE_KEY,
  ACTIVE_AREA_STORAGE_KEY,
  clearTeamboardTenantStorage,
  LEGACY_SHIFT_STORAGE_KEY,
  persistTemporaryActiveEmployee,
  readScopedLocalStorageValue,
  scopedTeamboardStorageKey,
  SOFT_LOCK_ACTIVE_EMPLOYEE_KEY,
  writeScopedLocalStorageValue,
} from './teamboard-storage.js';

// ⚡ Notausgang: ganz oben vor jedem Auth-/Routing-Check prüfen.
// Bei ?logout=true / ?forceLogout=true sofort abmelden, Cache leeren, sauber neu laden.
const EMERGENCY_LOGOUT_REQUESTED = isEmergencyLogoutRequested();
if (EMERGENCY_LOGOUT_REQUESTED) {
  void handleEmergencyLogoutParam();
}
installSecretLogoutGestures();


const PIN_PROTECTED_TABS = new Set(['teamboard', 'team', 'orders', 'mhd', 'receiving', 'chargenDoku', 'haccp']);
/** Soft-Lock (Mitarbeiter-Picker nach Idle) nur in diesen Laden-Alltags-Tabs. */
const OPERATIVE_SOFT_LOCK_TABS = PIN_PROTECTED_TABS;
const PROFILE_LAST_ACTION_STORAGE_KEY = 'charculogic_profile_last_action';
const PROFILE_GUEST_NAMES_KEY = 'charculogic_profile_guest_names';
const BULLETIN_ACK_STORAGE_PREFIX = 'charculogic_bulletin_ack';
const BULLETIN_DOC_ID = 'current';
const TERMINAL_DEVICE_TOKEN_KEY = 'charculogic_terminal_device_token';
const CACHED_TENANT_ID_KEY = 'charculogic_cached_tenant_id';
const AUTH_LOCAL_STORAGE_MARKERS = [
  CACHED_TENANT_ID_KEY,
  ACTIVE_EMPLOYEE_STORAGE_KEY,
  TERMINAL_DEVICE_TOKEN_KEY,
  PROFILE_LAST_ACTION_STORAGE_KEY,
  PROFILE_GUEST_NAMES_KEY,
  ACTIVE_AREA_STORAGE_KEY,
  LEGACY_SHIFT_STORAGE_KEY,
];
const PROFILE_SESSION_IDLE_MS = 10 * 60 * 1000;
const EMPLOYEE_INACTIVITY_MS = 600_000;
const EMPLOYEE_ACTIVITY_EVENTS = ['touchstart', 'pointerdown', 'click', 'keydown'];
/** Soft-Lock Speicherschlüssel laut Spec (zusätzlich zum mandanten-scoped Key). */
const SOFT_LOCK_EMPLOYEE_STORAGE_KEY = SOFT_LOCK_ACTIVE_EMPLOYEE_KEY;
const EMPLOYEE_PICKER_FALLBACK = ['Paddy', 'Laden-Team', 'Küche', 'Metzgerei', 'Büro'];
const EMPTY_TEAM_ROSTER_TIP = 'Tipp: Lege im Büro unter Nutzer deine Mitarbeiter an.';
const CACHED_EMPLOYEES_STORAGE_KEY = 'charculogic.cachedEmployees';
/** Soft-Lock: nie endlos „Lade Mitarbeiter…“ – nach Timeout Fallback + Retry. */
const EMPLOYEE_PICKER_LOAD_TIMEOUT_MS = 5000;
const PROFILE_OTHER_LABEL = 'Andere';
const INVENTORY_PROFILE_TABS = new Set(['mhd', 'receiving', 'chargenDoku']);
const UPDATE_TOAST_DISMISSED_SESSION_KEY = 'hofsync.updateToastDismissed';
function isEmployeePinRequired(branding = window.BRANDING) {
  if (isFirebaseRoleAuth(branding)) return false;
  if (getTerminalSettings().bypassPin === true) return false;
  return branding?.modules?.employeePin !== false;
}

function isFirebaseRoleAuth(branding = window.BRANDING) {
  return branding?.modules?.employeeAuth === 'firebase';
}

function isProfileEmployeeAuth(branding = window.BRANDING) {
  return branding?.modules?.employeeAuth === 'profile';
}

function resolveFirebaseEmployeeName(authSession = getAuthContext()) {
  const profile = authSession?.profile || {};
  const fromProfile = String(profile.displayName || profile.name || '').trim();
  if (fromProfile) return fromProfile;
  const fromAuth = String(authSession?.user?.displayName || '').trim();
  if (fromAuth) return fromAuth;
  const emailLocal = String(authSession?.email || '').split('@')[0];
  return emailLocal || 'Mitarbeiter';
}

function syncFirebaseEmployeeSession(authSession = getAuthContext()) {
  if (!isFirebaseRoleAuth()) return '';
  const employeeName = resolveFirebaseEmployeeName(authSession);
  if (!employeeName) return '';
  const teamLoginCard = document.getElementById('team-login-card');
  if (teamLoginCard) teamLoginCard.hidden = true;
  updateEmployeeSessionBadge(persistActiveEmployeeSession(employeeName));
  return employeeName;
}

function isTeamSessionName(employeeName, branding = window.BRANDING) {
  const cleanName = String(employeeName || '').trim();
  if (!cleanName) return true;
  const normalized = cleanName.toLowerCase();
  if (normalized.startsWith('team ') || normalized.endsWith('-team') || normalized.endsWith(' team')) return true;
  return cleanName === resolveTeamSessionName(branding);
}

function isNamedProfileSession(employeeName, branding = window.BRANDING) {
  const cleanName = String(employeeName || '').trim();
  if (!cleanName) return false;
  return !isTeamSessionName(cleanName, branding);
}

function profileLastActionStorageKey() {
  return scopedTeamboardStorageKey(
    PROFILE_LAST_ACTION_STORAGE_KEY,
    normalizeTenantId(getGlobalTenantId() || getTenantId()),
  );
}

function touchProfileLastActionTime() {
  // Soft-Lock-Timer mitziehen: Scan/Schreib-Aktivität zählt auch ohne Touch-Event.
  if (typeof resetEmployeeInactivityTimer === 'function') {
    try { resetEmployeeInactivityTimer(); } catch (_) { /* noop */ }
  }
  if (!isProfileEmployeeAuth()) return;
  try {
    localStorage.setItem(profileLastActionStorageKey(), new Date().toISOString());
  } catch (err) {
    console.warn('[CharcuLogic Profile] lastActionTime konnte nicht gespeichert werden:', err);
  }
}

function clearProfileLastActionTime() {
  try {
    localStorage.removeItem(profileLastActionStorageKey());
  } catch (_) { /* noop */ }
}

function clearSoftLockEmployeeMirror() {
  try {
    localStorage.removeItem(SOFT_LOCK_EMPLOYEE_STORAGE_KEY);
  } catch (_) { /* noop */ }
  try {
    const tenantId = normalizeTenantId(getGlobalTenantId() || getTenantId());
    if (tenantId) {
      localStorage.removeItem(scopedTeamboardStorageKey(SOFT_LOCK_EMPLOYEE_STORAGE_KEY, tenantId));
    }
  } catch (_) { /* noop */ }
}

function writeSoftLockEmployeeMirror(employeeName) {
  const cleanName = String(employeeName || '').trim();
  if (!cleanName) {
    clearSoftLockEmployeeMirror();
    return;
  }
  try {
    localStorage.setItem(SOFT_LOCK_EMPLOYEE_STORAGE_KEY, cleanName);
  } catch (_) { /* noop */ }
  try {
    writeScopedLocalStorageValue(
      SOFT_LOCK_EMPLOYEE_STORAGE_KEY,
      resolveInventoryStorageTenantKey(),
      cleanName,
    );
  } catch (_) { /* noop */ }
}

function clearProfileSession() {
  try {
    localStorage.removeItem(activeEmployeeStorageKey());
    localStorage.removeItem(ACTIVE_EMPLOYEE_STORAGE_KEY);
  } catch (err) {
    console.warn('[CharcuLogic Profile] Session konnte nicht gelöscht werden:', err);
  }
  clearSoftLockEmployeeMirror();
  clearProfileLastActionTime();
  window.dispatchEvent(new CustomEvent('charculogic:active-employee-changed', {
    detail: { employeeName: '' },
  }));
  updateEmployeeSessionBadge('');
}

function clearNamedProfileSession(branding = window.BRANDING) {
  const current = readActiveEmployee();
  if (!current) return false;
  clearProfileSession();
  if (!isProfileEmployeeAuth(branding) && !isEmployeePinRequired(branding)) {
    configureTeamSessionWithoutPin(branding);
  }
  return true;
}

function purgeInvalidProfileSession(branding = window.BRANDING) {
  if (!isProfileEmployeeAuth(branding)) return;
  const current = readActiveEmployee();
  if (!current) return;
  if (!isNamedProfileSession(current, branding)) {
    clearProfileSession();
  }
}

function profileGuestNamesStorageKey() {
  return scopedTeamboardStorageKey(
    PROFILE_GUEST_NAMES_KEY,
    normalizeTenantId(getGlobalTenantId() || getTenantId()),
  );
}

function readProfileGuestNames() {
  try {
    const raw = readScopedLocalStorageValue(
      PROFILE_GUEST_NAMES_KEY,
      normalizeTenantId(getGlobalTenantId() || getTenantId()),
    );
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((name) => String(name).trim()).filter(Boolean)
      : [];
  } catch (_) {
    return [];
  }
}

function rememberProfileGuestName(name) {
  const cleanName = String(name || '').trim();
  if (!cleanName) return;
  const next = [
    cleanName,
    ...readProfileGuestNames().filter((entry) => entry.toLowerCase() !== cleanName.toLowerCase()),
  ].slice(0, 12);
  try {
    writeScopedLocalStorageValue(
      PROFILE_GUEST_NAMES_KEY,
      resolveInventoryTenantId(),
      JSON.stringify(next),
    );
  } catch (err) {
    console.warn('[CharcuLogic Profile] Gastnamen konnten nicht gespeichert werden:', err);
  }
}

function getSortedProfilePickerEmployees() {
  const blocked = new Set([
    PROFILE_OTHER_LABEL.toLowerCase(),
    resolveTeamSessionName().toLowerCase(),
  ]);
  return getTeamEmployees()
    .map((name) => String(name).trim())
    .filter((name) => (
      name
      && !blocked.has(name.toLowerCase())
      && !isTeamSessionName(name)
      && !isHiddenSoftLockEmployeeName(name)
    ))
    .sort((left, right) => left.localeCompare(right, 'de', { sensitivity: 'base' }));
}

function expireProfileSessionIfIdle(branding = window.BRANDING) {
  if (!isProfileEmployeeAuth(branding)) return false;
  const current = readActiveEmployee();
  if (!isNamedProfileSession(current, branding)) return false;

  let lastRaw = '';
  try {
    lastRaw = readScopedLocalStorageValue(
      PROFILE_LAST_ACTION_STORAGE_KEY,
      resolveInventoryStorageTenantKey(),
    ) || '';
  } catch (_) { /* noop */ }

  if (!lastRaw) {
    touchProfileLastActionTime();
    return false;
  }

  const lastMs = Date.parse(lastRaw);
  if (Number.isNaN(lastMs) || (Date.now() - lastMs) <= PROFILE_SESSION_IDLE_MS) {
    return false;
  }

  clearNamedProfileSession(branding);
  return true;
}

function isAdvancedKaeseUpgradeEnabled(branding = window.BRANDING) {
  return branding?.advancedKaeseUpgrade === true;
}

function normalizeProfileCapabilityKey(name = '') {
  return String(name || '').trim().toLowerCase();
}

function resolveProfileCapabilities(employeeName, branding = window.BRANDING) {
  const capabilities = branding?.profileCapabilities;
  if (!capabilities || typeof capabilities !== 'object') return null;
  const target = normalizeProfileCapabilityKey(employeeName);
  if (!target) return null;
  const match = Object.entries(capabilities).find(
    ([profileName]) => normalizeProfileCapabilityKey(profileName) === target,
  );
  return match ? match[1] : null;
}

function bulletinAckStorageBaseKey(employeeName) {
  return `${BULLETIN_ACK_STORAGE_PREFIX}_${normalizeProfileCapabilityKey(employeeName)}`;
}

function readLocalBulletinAck(employeeName) {
  return readScopedLocalStorageValue(
    bulletinAckStorageBaseKey(employeeName),
    resolveInventoryStorageTenantKey(),
  );
}

function writeLocalBulletinAck(employeeName, bulletinFingerprint) {
  writeScopedLocalStorageValue(
    bulletinAckStorageBaseKey(employeeName),
    resolveInventoryStorageTenantKey(),
    bulletinFingerprint,
  );
}

function resolveBulletinFingerprint(bulletin) {
  if (!bulletin) return '';
  const updatedAt = bulletin.updatedAt;
  if (updatedAt && typeof updatedAt.toDate === 'function') {
    return updatedAt.toDate().toISOString();
  }
  const rawUpdated = String(updatedAt || '').trim();
  if (rawUpdated) return rawUpdated;
  return String(bulletin.message || '').trim();
}

function isBulletinUnreadForEmployee(bulletin, employeeName) {
  const message = String(bulletin?.message || '').trim();
  if (!message) return false;
  const fingerprint = resolveBulletinFingerprint(bulletin);
  if (!fingerprint) return false;
  return readLocalBulletinAck(employeeName) !== fingerprint;
}

async function fetchCurrentBulletinDoc() {
  const tenantId = getGlobalTenantId() || getTenantId();
  if (!tenantId || !db) return null;
  try {
    const snap = await getTenantCollection('bulletinBoard').doc(BULLETIN_DOC_ID).get();
    return snap.exists ? snap.data() : null;
  } catch (err) {
    console.warn('[CharcuLogic Bulletin] Nachricht des Tages konnte nicht geladen werden:', err);
    return null;
  }
}

function readTerminalDeviceIdForAudit() {
  return readScopedLocalStorageValue(
    TERMINAL_DEVICE_TOKEN_KEY,
    resolveInventoryStorageTenantKey(),
  ) || 'laden-iphone';
}

async function persistBulletinConfirmationAudit(bulletin, employeeName, branding = window.BRANDING) {
  const cleanName = String(employeeName || '').trim();
  const message = String(bulletin?.message || '').trim();
  if (!cleanName || !message) return;

  const profile = resolveProfileCapabilities(cleanName, branding) || {};
  const confirmedAtIso = new Date().toISOString();
  const docId = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `ack_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const payload = {
    employeeName: cleanName,
    confirmedAt: confirmedAtIso,
    bulletinMessage: message,
    bulletinUpdatedAt: resolveBulletinFingerprint(bulletin),
    tenantId: getGlobalTenantId() || getTenantId(),
    deviceId: readTerminalDeviceIdForAudit(),
    profileEmail: String(profile.email || '').trim(),
  };

  try {
    const firebaseApi = typeof firebase !== 'undefined' ? firebase : null;
    const onlineData = firebaseApi?.firestore?.FieldValue
      ? { ...payload, confirmedAt: firebaseApi.firestore.FieldValue.serverTimestamp() }
      : payload;
    await writeFirestoreDocOrQueue({
      collectionPath: 'bulletinConfirmations',
      docId,
      op: 'set',
      onlineData,
      queueData: payload,
      offlineMessage: 'Bestätigung wird synchronisiert, sobald WLAN verfügbar ist.',
    });
  } catch (err) {
    console.warn('[CharcuLogic Bulletin] Audit-Bestätigung konnte nicht gespeichert werden:', err);
  }
}

let bulletinAckGatePromise = null;

function showBulletinAckGate(bulletin, employeeName) {
  if (bulletinAckGatePromise) return bulletinAckGatePromise;

  bulletinAckGatePromise = new Promise((resolve) => {
    document.getElementById('bulletin-ack-gate-overlay')?.remove();

    const message = String(bulletin?.message || '').trim();
    const updatedLabel = resolveBulletinFingerprint(bulletin)
      ? new Date(resolveBulletinFingerprint(bulletin)).toLocaleString('de-DE')
      : '';
    const author = String(bulletin?.author || '').trim();

    const body = document.createDocumentFragment();
    const kicker = document.createElement('div');
    kicker.className = 'bulletin-card-kicker';
    kicker.textContent = 'Nachricht des Tages';
    body.appendChild(kicker);

    if (updatedLabel || author) {
      const meta = document.createElement('div');
      meta.className = 'bulletin-card-meta';
      meta.textContent = [updatedLabel, author].filter(Boolean).join(' · ');
      body.appendChild(meta);
    }

    const text = document.createElement('p');
    text.className = 'bulletin-card-message';
    text.textContent = message;
    body.appendChild(text);

    const hint = document.createElement('p');
    hint.className = 'pin-auth-scan';
    hint.textContent = `Bitte als ${employeeName} lesen und bestätigen, bevor wir weiterarbeiten.`;
    body.appendChild(hint);

    const actions = document.createElement('div');
    actions.className = 'profile-gate-actions';

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'btn btn-primary profile-gate-btn';
    confirmBtn.dataset.bulletinAckConfirm = '1';
    confirmBtn.textContent = 'Gelesen & Bestätigt';
    actions.appendChild(confirmBtn);
    body.appendChild(actions);

    const { overlay } = buildProfileSessionOverlayShell(body);
    overlay.id = 'bulletin-ack-gate-overlay';

    const finish = async () => {
      writeLocalBulletinAck(employeeName, resolveBulletinFingerprint(bulletin));
      await persistBulletinConfirmationAudit(bulletin, employeeName);
      overlay.remove();
      bulletinAckGatePromise = null;
      window.showToast?.('Nachricht des Tages bestätigt.', 'success');
      resolve();
    };

    overlay.addEventListener('click', (event) => {
      if (event.target.closest('[data-bulletin-ack-confirm]')) {
        void finish();
      }
    });

    document.body.appendChild(overlay);
    confirmBtn.focus();
  });

  return bulletinAckGatePromise;
}

async function maybeShowBulletinAckInterceptor(employeeName, branding = window.BRANDING) {
  if (!isAdvancedKaeseUpgradeEnabled(branding)) return;
  const cleanName = String(employeeName || '').trim();
  if (!isNamedProfileSession(cleanName, branding)) return;

  const bulletin = await fetchCurrentBulletinDoc();
  if (!isBulletinUnreadForEmployee(bulletin, cleanName)) return;
  await showBulletinAckGate(bulletin, cleanName);
}

const PROFILE_TAB_ALIASES = {
  neu: 'receiving',
  wissen: 'knowledge',
  traceability: 'chargenDoku',
  herkunft: 'chargenDoku',
};

const BOTTOM_NAV_TAB_IDS = new Set(['teamboard', 'team', 'orders', 'mhd', 'receiving', 'chargenDoku', 'kitchen', 'avery', 'haccp', 'knowledge']);
/** Primärtabs in der Laden-Fußleiste (max. 4 + Mehr). */
const PRIMARY_BOTTOM_NAV_TAB_IDS = new Set(['mhd', 'receiving', 'orders', 'chargenDoku']);
/** Overflow unter „Mehr“: Start · Team · HACCP · Prod. · Etiketten · Auskunft. */
const MEHR_NAV_TAB_IDS = new Set(['teamboard', 'team', 'haccp', 'kitchen', 'avery', 'knowledge']);
/** Header-only: Zerlege-Glossar bleibt ohne eigenen Fußleisten-Tab (über Auskunft). */
const ADMIN_HEADER_ONLY_TAB_IDS = new Set(['cuts']);
/** Büro & Co. gehören am Smartphone nicht in die Fußleiste (Zugang über ⚙️). */
const DESKTOP_ONLY_NAV_TAB_IDS = new Set(['batches', 'buero']);
const MOBILE_NAV_MEDIA_QUERY = '(max-width: 768px)';
const MOBILE_OPS_DEFAULT_TAB = 'mhd';

/** Bottom-Nav-Reihenfolge für Fallback-Starttab (Primär zuerst, dann Mehr). */
const BOTTOM_NAV_TAB_PRIORITY = ['mhd', 'receiving', 'orders', 'chargenDoku', 'teamboard', 'team', 'haccp', 'kitchen', 'avery', 'knowledge'];

const TAB_ID_TO_MODULE_KEY = {
  teamboard: 'start',
  team: 'team',
  orders: 'orders',
  mhd: 'mhd',
  receiving: 'receiving',
  chargenDoku: 'chargenDoku',
  kitchen: 'kitchen',
  avery: 'averyLabels',
  haccp: 'haccp',
  knowledge: 'knowledge',
  cuts: 'knowledge',
  batches: 'buero',
};

function isMobileNavViewport() {
  try {
    return window.matchMedia(MOBILE_NAV_MEDIA_QUERY).matches;
  } catch (_) {
    return false;
  }
}

function isDesktopOnlyNavTab(tabId) {
  return DESKTOP_ONLY_NAV_TAB_IDS.has(String(tabId || ''));
}

function hasActiveFirebaseAuthUser() {
  try {
    if (typeof firebase === 'undefined' || !firebase.apps?.length) return false;
    return Boolean(firebase.auth().currentUser);
  } catch (_) {
    return false;
  }
}

function hasAuthenticatedTenantContext(authSession = getAuthContext()) {
  try {
    if (!hasActiveFirebaseAuthUser()) return false;
    const tenantId = normalizeTenantId(
      authSession?.tenantId || getTenantId() || getGlobalTenantId() || '',
    );
    return Boolean(tenantId);
  } catch (_) {
    return false;
  }
}

/** Header-⚙️ / Sidebar-Admin: nur Büro-Konten (Office/Admin). Auskunft liegt unter Mehr. */
function hasAdminModuleAccess(_branding = window.BRANDING, _employeeName) {
  try {
    if (!hasAuthenticatedTenantContext()) return false;
    return isOfficeUser();
  } catch (err) {
    console.warn('[CharcuLogic Admin] Admin-Modul-Zugriff konnte nicht geprüft werden:', err);
    return false;
  }
}

function resolveProfileAllowedTabsForSession(employeeName, branding = window.BRANDING) {
  const capabilities = resolveProfileCapabilities(employeeName, branding);
  return capabilities?.allowedTabs || [];
}

function resolveProfileAllowedTabIds(allowedTabs = []) {
  return new Set(
    allowedTabs.map((tabId) => PROFILE_TAB_ALIASES[tabId] || tabId),
  );
}

function isMehrNavTabAllowed(tab) {
  return Boolean(tab && !tab.hidden && tab.style.display !== 'none');
}

function countVisibleMehrNavTabs() {
  let count = 0;
  document.querySelectorAll('.nav-item--mehr[data-tab]').forEach((tab) => {
    if (isMehrNavTabAllowed(tab)) count += 1;
  });
  return count;
}

function countVisibleBottomNavTabs() {
  let count = 0;
  document.querySelectorAll('.bottom-nav .nav-item[data-tab]').forEach((tab) => {
    if (tab.classList.contains('nav-item--mehr')) return;
    if (tab.hidden || tab.style.display === 'none') return;
    count += 1;
  });
  const mehrWrap = document.getElementById('mehr-nav-accordion');
  const mehrTrigger = document.getElementById('mehr-nav-trigger');
  if (mehrWrap && !mehrWrap.hidden && mehrTrigger && !mehrTrigger.hidden && mehrTrigger.style.display !== 'none') {
    if (isMobileNavViewport()) {
      count += 1;
    } else {
      count += countVisibleMehrNavTabs();
    }
  }
  return count;
}

function closeMehrNavAccordion() {
  const popover = document.getElementById('mehr-nav-popover');
  const trigger = document.getElementById('mehr-nav-trigger');
  if (popover && isMobileNavViewport()) popover.hidden = true;
  trigger?.setAttribute('aria-expanded', 'false');
}

function syncMehrNavActiveState(activeTabId = AppState?.activeTab) {
  const trigger = document.getElementById('mehr-nav-trigger');
  if (!trigger) return;
  const isMehr = MEHR_NAV_TAB_IDS.has(String(activeTabId || ''));
  trigger.classList.toggle('active', isMehr && isMobileNavViewport());
}

function syncMehrNavOverflow() {
  const wrap = document.getElementById('mehr-nav-accordion');
  const popover = document.getElementById('mehr-nav-popover');
  const trigger = document.getElementById('mehr-nav-trigger');
  if (!wrap || !popover || !trigger) return;

  const visibleOverflow = countVisibleMehrNavTabs();
  const show = visibleOverflow > 0;
  wrap.hidden = !show;
  wrap.style.display = show ? '' : 'none';
  trigger.hidden = !show;
  trigger.style.display = show ? '' : 'none';

  const desktop = !isMobileNavViewport();
  document.body.classList.toggle('mehr-nav-desktop', desktop);
  if (!show) {
    popover.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.classList.remove('active');
    return;
  }

  if (desktop) {
    // Sidebar: Overflow-Tabs immer sichtbar, Trigger ausgeblendet.
    popover.hidden = false;
    trigger.hidden = true;
    trigger.style.display = 'none';
    trigger.setAttribute('aria-expanded', 'true');
    trigger.classList.remove('active');
  } else {
    // Smartphone: Popover zu, Trigger sichtbar; aktiv wenn Overflow-Tab offen.
    if (trigger.getAttribute('aria-expanded') !== 'true') {
      popover.hidden = true;
    }
    syncMehrNavActiveState();
  }
}

function bindMehrNavAccordion() {
  const trigger = document.getElementById('mehr-nav-trigger');
  const popover = document.getElementById('mehr-nav-popover');
  const accordion = document.getElementById('mehr-nav-accordion');
  if (!trigger || !popover || !accordion || trigger.dataset.bound === '1') return;
  trigger.dataset.bound = '1';

  const placePopover = () => {
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(260, Math.max(200, window.innerWidth - 16));
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - width / 2), window.innerWidth - width - 8);
    popover.style.position = 'fixed';
    popover.style.left = `${left}px`;
    popover.style.right = 'auto';
    popover.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 8)}px`;
    popover.style.top = 'auto';
    popover.style.width = `${width}px`;
    popover.style.zIndex = '1200';
  };

  trigger.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isMobileNavViewport()) return;
    const willOpen = popover.hidden;
    closeAdminNavAccordion();
    if (!willOpen) {
      closeMehrNavAccordion();
      return;
    }
    placePopover();
    popover.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
  });

  popover.querySelectorAll('.nav-item--mehr[data-tab]').forEach((item) => {
    item.addEventListener('click', () => {
      if (isMobileNavViewport()) closeMehrNavAccordion();
    });
  });

  document.addEventListener('click', (event) => {
    if (popover.hidden || !isMobileNavViewport()) return;
    if (accordion.contains(event.target)) return;
    closeMehrNavAccordion();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMehrNavAccordion();
  });

  window.addEventListener('resize', () => {
    syncMehrNavOverflow();
  });
}

function scrollActiveNavTabIntoView({ smooth = true } = {}) {
  const scrollEl = document.getElementById('bottom-nav-scroll');
  if (!scrollEl) return;
  const active = scrollEl.querySelector('.nav-item.active, .mehr-nav-trigger.active');
  if (!active || active.hidden || active.style.display === 'none') return;

  try {
    active.scrollIntoView({
      behavior: smooth ? 'smooth' : 'auto',
      block: 'nearest',
      inline: 'center',
    });
  } catch (_) {
    active.scrollIntoView(false);
  }
}

function getAppNavRoot() {
  return document.getElementById('bottom-nav')
    || document.getElementById('sidebar')
    || document.querySelector('.bottom-nav.app-nav')
    || document.querySelector('.bottom-nav');
}

function syncBottomNavTabLayout() {
  const nav = getAppNavRoot();
  if (!nav) return;

  bindMehrNavAccordion();
  syncMehrNavOverflow();

  const visibleCount = countVisibleBottomNavTabs();
  // Smartphone: operative Tabs gleichmäßig verteilen — kein horizontaler Scroll.
  const scrollable = !isMobileNavViewport() && visibleCount > 5;

  nav.classList.toggle('bottom-nav--scrollable', scrollable);
  nav.classList.toggle('bottom-nav--compact', !scrollable);
  nav.classList.toggle('bottom-nav--mobile-ops', isMobileNavViewport());
  nav.classList.toggle('bottom-nav--has-mehr', !document.getElementById('mehr-nav-accordion')?.hidden);
  nav.classList.remove('bottom-nav--three-tabs', 'bottom-nav--five-tabs', 'bottom-nav--six-tabs');

  requestAnimationFrame(() => {
    scrollActiveNavTabIntoView({ smooth: false });
  });
}

window.scrollActiveNavTabIntoView = scrollActiveNavTabIntoView;

function isAdminHeaderModuleActive() {
  return document.body.classList.contains('admin-module-view');
}

function closeAdminHeaderDropdownMenu() {
  try {
    const dropdown = document.getElementById('admin-header-dropdown');
    const menu = document.getElementById('admin-header-dropdown-menu');
    const trigger = document.getElementById('admin-header-dropdown-btn');
    dropdown?.classList.remove('is-open');
    // Im Profil-Popover bleiben Admin-Einträge sichtbar, solange das Popover offen ist.
    if (menu && !dropdown?.classList.contains('header-profile-admin')) {
      menu.hidden = true;
    }
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
  } catch (err) {
    console.warn('[CharcuLogic Admin] Dropdown-Menü konnte nicht geschlossen werden:', err);
  }
}

function clearAdminModuleViewState() {
  try {
    document.body?.classList.remove('admin-module-view');
    document.querySelectorAll('.admin-header-dropdown-item').forEach((item) => {
      item.classList.remove('is-active');
    });
    closeAdminHeaderDropdownMenu();
  } catch (err) {
    console.warn('[CharcuLogic Admin] Admin-Modul-Ansicht konnte nicht zurückgesetzt werden:', err);
  }
}

function hideAdminHeaderDropdown() {
  try {
    const dropdown = document.getElementById('admin-header-dropdown');
    if (!dropdown) return;
    dropdown.hidden = true;
    dropdown.style.display = 'none';
    clearAdminModuleViewState();
  } catch (err) {
    console.warn('[CharcuLogic Admin] Admin-Dropdown konnte nicht ausgeblendet werden:', err);
  }
}

function closeAdminNavAccordion() {
  const popover = document.getElementById('admin-nav-popover');
  const trigger = document.getElementById('admin-nav-trigger');
  if (popover) popover.hidden = true;
  trigger?.setAttribute('aria-expanded', 'false');
}

function bindAdminNavAccordion() {
  const trigger = document.getElementById('admin-nav-trigger');
  const popover = document.getElementById('admin-nav-popover');
  const accordion = document.getElementById('admin-nav-accordion');
  if (!trigger || !popover || !accordion || trigger.dataset.bound === '1') return;
  trigger.dataset.bound = '1';

  const placePopover = () => {
    const rect = trigger.getBoundingClientRect();
    const width = 240;
    const left = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8);
    popover.style.position = 'fixed';
    popover.style.left = `${left}px`;
    popover.style.right = 'auto';
    popover.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 8)}px`;
    popover.style.top = 'auto';
    popover.style.width = `${width}px`;
    popover.style.zIndex = '1200';
  };

  trigger.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const willOpen = popover.hidden;
    closeAdminNavAccordion();
    closeMehrNavAccordion();
    if (!willOpen) return;
    placePopover();
    popover.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
  });

  popover.querySelector('#tab-batches')?.addEventListener('click', (event) => {
    event.preventDefault();
    closeAdminNavAccordion();
    void openAdminDropdownModule('buero');
  });

  popover.querySelector('#tab-retterbox')?.addEventListener('click', (event) => {
    event.preventDefault();
    closeAdminNavAccordion();
    void openAdminDropdownModule('retterbox');
  });

  popover.querySelector('#nav-admin-dashboard')?.addEventListener('click', () => {
    closeAdminNavAccordion();
  });

  document.addEventListener('click', (event) => {
    if (popover.hidden) return;
    if (accordion.contains(event.target)) return;
    closeAdminNavAccordion();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeAdminNavAccordion();
  });
}

function syncAdminNavZone(authSession = getAuthContext()) {
  try {
    const zone = document.getElementById('app-nav-admin-zone');
    if (!zone) return;
    bindAdminNavAccordion();
    const user = typeof firebase !== 'undefined' ? firebase.auth?.()?.currentUser : null;
    const show = hasAuthenticatedTenantContext(authSession) && isOfficeUser(authSession);
    zone.hidden = !show;
    zone.style.display = show ? '' : 'none';
    if (!show) closeAdminNavAccordion();
    document.body.classList.toggle('has-admin-nav', show);
    document.body.classList.toggle('role-super-admin', isPlatformSuperAdmin(user));
    syncAdminHeaderDashboardLink(authSession);
  } catch (err) {
    console.warn('[CharcuLogic Admin] Verwaltungs-Navigation fehlgeschlagen:', err);
    const zone = document.getElementById('app-nav-admin-zone');
    if (zone) {
      zone.hidden = true;
      zone.style.display = 'none';
    }
    document.body.classList.remove('has-admin-nav');
    document.body.classList.remove('role-super-admin');
  }
}

function bindTenantAdminNavGuard() {
  const links = [
    document.getElementById('nav-admin-dashboard'),
    document.getElementById('admin-header-dashboard-link'),
  ].filter(Boolean);

  links.forEach((link) => {
    if (link.dataset.guardBound === '1') return;
    link.dataset.guardBound = '1';
    link.addEventListener('click', (event) => {
      const session = getAuthContext();
      const user = typeof firebase !== 'undefined' ? firebase.auth?.()?.currentUser : null;
      if (isTenantAdmin(user, session)) {
        closeAdminHeaderDropdownMenu();
        closeAdminNavAccordion();
        return;
      }
      event.preventDefault();
      syncAdminNavZone(session);
      syncAdminHeaderDashboardLink(session);
      window.showToast?.('Die Verwaltung ist nur für Betriebs-Admins.', 'warning');
    });
  });
}

function enforceTenantAdminRouteOrLeave(authSession = getAuthContext()) {
  if (!isDevDashboardRoute()) return true;
  const user = typeof firebase !== 'undefined' ? firebase.auth?.()?.currentUser : null;
  if (!user?.uid) {
    showDevDashboardLoginRequired();
    return false;
  }
  const gate = useTenantAdminAuth({
    user,
    authContext: authSession,
    redirect: true,
    redirectTo: '/',
  });
  if (!gate.allowed && gate.needsLogin) {
    showDevDashboardLoginRequired();
    return false;
  }
  return gate.allowed;
}

function syncAppShellLayout(pageId) {
  try {
    const activeId = pageId || document.querySelector('.page.active')?.id || '';
    const isDevDashboard = activeId === 'page-dev-dashboard'
      || document.body.classList.contains('is-dev-dashboard')
      || document.body.classList.contains('dev-dashboard-view');
    const wide = window.matchMedia('(min-width: 1024px)').matches;
    let preferPhone = false;
    try {
      preferPhone = sessionStorage.getItem('charculogic_prefer_phone_shell') === '1';
    } catch (_) { /* noop */ }
    // Nach Rückkehr von /dev-dashboard bewusst die Smartphone-Simulation behalten.
    document.body.classList.toggle('app-shell-sidebar', wide && !isDevDashboard && !preferPhone);

    const navBrand = document.getElementById('app-nav-brand');
    if (navBrand) {
      const sidebar = document.body.classList.contains('app-shell-sidebar');
      navBrand.setAttribute('aria-hidden', sidebar ? 'false' : 'true');
    }
    syncSidebarFacilityUserCard();
  } catch (err) {
    console.warn('[CharcuLogic Layout] App-Shell-Layout fehlgeschlagen:', err);
  }
}

/**
 * Sidebar-Topkarte: Betriebsname + aktuelle Person (Name / Initialen).
 */
function syncSidebarFacilityUserCard(employeeName = readActiveEmployee()) {
  try {
    const branding = window.BRANDING || {};
    const facilityEl = document.getElementById('app-nav-facility-name');
    if (facilityEl) {
      facilityEl.textContent = branding.betriebsName || branding.displayName || resolveHeaderBrandName();
    }

    const nameEl = document.getElementById('app-nav-user-name');
    const initialsEl = document.getElementById('app-nav-user-initials');
    if (!nameEl && !initialsEl) return;

    let resolved = String(employeeName || '').trim();
    if (!resolved) {
      try {
        const authSession = getAuthContext() || {};
        resolved = resolveFirebaseEmployeeName(authSession);
        if (!resolved || resolved === 'Mitarbeiter') {
          const user = typeof firebase !== 'undefined' ? firebase.auth?.()?.currentUser : null;
          resolved = String(user?.displayName || user?.email?.split('@')[0] || '').trim();
        }
      } catch (_) { /* noop */ }
    }

    const display = resolved || 'Nicht angemeldet';
    if (nameEl) nameEl.textContent = display;
    if (initialsEl) initialsEl.textContent = initialsFromDisplayName(display);
  } catch (err) {
    console.warn('[CharcuLogic Layout] Sidebar-Nutzerkarte fehlgeschlagen:', err);
  }
}

function initialsFromDisplayName(name = '') {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length || parts[0] === 'Nicht' || parts[0] === '–') return '–';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

window.syncAppShellLayout = syncAppShellLayout;

function syncAdminHeaderDropdown(branding = window.BRANDING) {
  try {
    const dropdown = document.getElementById('admin-header-dropdown');
    if (!dropdown) return;
    // Desktop: Admin nur in der Sidebar — kein paralleles Header-⚙️.
    if (!isMobileNavViewport()) {
      hideAdminHeaderDropdown();
      return;
    }
    if (!hasAuthenticatedTenantContext()) {
      hideAdminHeaderDropdown();
      return;
    }
    const authSession = getAuthContext();
    const user = typeof firebase !== 'undefined' ? firebase.auth?.()?.currentUser : null;
    const showModules = hasAdminModuleAccess(branding) && hasAnyAdminModuleEnabled(branding);
    // Am Smartphone bleibt /dev-dashboard über ⚙️ erreichbar (Fußleisten-Admin ausgeblendet).
    const showDashboard = isTenantAdmin(user, authSession);
    const show = showModules || showDashboard;
    dropdown.hidden = !show;
    dropdown.style.display = show ? '' : 'none';
    if (!show) {
      clearAdminModuleViewState();
    } else {
      syncAdminHeaderDropdownItems(branding);
      syncAdminHeaderDashboardLink(authSession);
    }
  } catch (err) {
    console.warn('[CharcuLogic Admin] Admin-Dropdown-Sichtbarkeit fehlgeschlagen:', err);
    hideAdminHeaderDropdown();
  }
}

function syncAdminHeaderDropdownItems(branding = window.BRANDING) {
  try {
    const canModules = hasAuthenticatedTenantContext() && hasAdminModuleAccess(branding);
    const sessionTabs = resolveSessionAllowedTabs(getAuthContext());
    const itemModuleMap = {
      buero: isTenantModuleEnabled('buero', branding),
      retterbox: isTenantModuleEnabled('buero', branding)
        && (
          branding?.modules?.retterBox === true
          || window.BRANDING?.modules?.retterBox === true
          || isTenantModuleEnabled('retterBox', branding)
        ),
    };
    /** Admin-Dropdown-Eintrag → Session-Tab (Rollenfilter, damit Employee kein Büro sieht). */
    const itemAccessTab = {
      buero: 'batches',
      retterbox: 'batches',
    };
    document.querySelectorAll('.admin-header-dropdown-item[data-admin-module]').forEach((item) => {
      const moduleKey = item.getAttribute('data-admin-module');
      if (moduleKey === 'dashboard') return;
      const accessTab = itemAccessTab[moduleKey];
      const roleAllows = !accessTab || sessionTabs.has(accessTab);
      const enabled = canModules && itemModuleMap[moduleKey] !== false && roleAllows;
      item.hidden = !enabled;
      item.style.display = enabled ? '' : 'none';
    });
    syncAdminHeaderDashboardLink();
  } catch (err) {
    console.warn('[CharcuLogic Admin] Admin-Dropdown-Einträge konnten nicht aktualisiert werden:', err);
  }
}

/**
 * /dev-dashboard im Header-Zahnrad — am Smartphone ohne Admin-Fußleisten-Tab.
 * Nur Betriebs-Admin / Super-Admin.
 */
function syncAdminHeaderDashboardLink(authSession = getAuthContext()) {
  try {
    const link = document.getElementById('admin-header-dashboard-link');
    if (!link) return;
    const user = typeof firebase !== 'undefined' ? firebase.auth?.()?.currentUser : null;
    const show = hasAuthenticatedTenantContext(authSession) && isTenantAdmin(user, authSession);
    link.hidden = !show;
    link.style.display = show ? '' : 'none';
  } catch (err) {
    console.warn('[CharcuLogic Admin] Header-Verwaltungs-Link fehlgeschlagen:', err);
    const link = document.getElementById('admin-header-dashboard-link');
    if (link) {
      link.hidden = true;
      link.style.display = 'none';
    }
  }
}

function hideAdminTabsFromBottomNav() {
  document.querySelectorAll('.nav-item[data-tab]').forEach((tab) => {
    const tabId = tab.getAttribute('data-tab');
    if (!ADMIN_HEADER_ONLY_TAB_IDS.has(tabId)) return;
    tab.hidden = true;
    tab.style.display = 'none';
  });
}

function applyProfileCapabilityTabFilter(branding = window.BRANDING) {
  if (!isProfileEmployeeAuth(branding)) return;

  const employeeName = readActiveEmployee();
  const allowedTabs = resolveProfileAllowedTabsForSession(employeeName, branding);
  if (!allowedTabs.length) return;

  const allowed = resolveProfileAllowedTabIds(allowedTabs);
  const haccpModuleOn = isModuleEnabledForUi('haccp', branding);
  document.querySelectorAll('.nav-item[data-tab]').forEach((tab) => {
    if (tab.hidden) return;
    const tabId = tab.getAttribute('data-tab');
    if (tabId === 'batches') return;
    // HACCP bleibt für alle Profile sichtbar, wenn das Modul freigeschaltet ist.
    if (tabId === 'haccp') {
      tab.style.display = haccpModuleOn ? '' : 'none';
      tab.hidden = !haccpModuleOn;
      return;
    }
    if (!BOTTOM_NAV_TAB_IDS.has(tabId)) {
      tab.style.display = 'none';
      return;
    }
    tab.style.display = allowed.has(tabId) ? '' : 'none';
  });
  hideAdminTabsFromBottomNav();
  syncBottomNavTabLayout();
}

function isProfileKitchenReadOnly(branding = window.BRANDING) {
  if (!isProfileEmployeeAuth(branding)) return false;
  const capabilities = resolveProfileCapabilities(readActiveEmployee(), branding);
  return capabilities?.kitchenReadOnly === true;
}

function applyProfileKitchenRestrictions(branding = window.BRANDING) {
  const readOnly = isProfileKitchenReadOnly(branding);
  document.body.classList.toggle('profile-kitchen-readonly', readOnly);

  if (!isProfileEmployeeAuth(branding)) {
    document.body.classList.remove('profile-kitchen-readonly');
    return;
  }

  [
    '#btn-document-recipe-batch',
    '#kitchen-wrs-panel',
    '.production-input-card',
    '.production-log-card',
  ].forEach((selector) => {
    document.querySelectorAll(selector).forEach((element) => {
      element.hidden = readOnly;
    });
  });

  const readOnlyHint = document.getElementById('kitchen-readonly-hint');
  if (readOnly) {
    if (!readOnlyHint) {
      const recipesPanel = document.getElementById('kitchen-recipes-panel');
      if (recipesPanel) {
        const hint = document.createElement('p');
        hint.id = 'kitchen-readonly-hint';
        hint.className = 'kitchen-readonly-hint';
        hint.textContent = 'Rezeptansicht für Kundenberatung — Produktion und Chargen sind für dein Profil gesperrt.';
        recipesPanel.insertAdjacentElement('afterbegin', hint);
      }
    }
  } else {
    readOnlyHint?.remove();
  }
}

window.applyProfileKitchenRestrictions = applyProfileKitchenRestrictions;

function persistNamedProfileSession(employeeName, branding = window.BRANDING) {
  const cleanName = persistActiveEmployeeSession(employeeName);
  if (cleanName && isProfileEmployeeAuth(branding) && isNamedProfileSession(cleanName, branding)) {
    touchProfileLastActionTime();
  }
  if (cleanName && isAdvancedKaeseUpgradeEnabled(branding)) {
    applyRoleBasedUi(getAuthContext());
    void maybeShowBulletinAckInterceptor(cleanName, branding);
  }
  return cleanName;
}

function buildProfileSessionOverlayShell(cardNode, { closable = true, onClose } = {}) {
  const overlay = document.createElement('div');
  overlay.className = 'profile-session-overlay';
  const card = document.createElement('div');
  card.className = 'pin-auth-card profile-session-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  if (closable) {
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'profile-session-close';
    closeBtn.setAttribute('aria-label', 'Schließen');
    closeBtn.dataset.profileClose = '1';
    closeBtn.textContent = '✕';
    card.appendChild(closeBtn);
  }
  card.appendChild(cardNode);
  overlay.appendChild(card);
  if (closable && typeof onClose === 'function') {
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay || event.target.closest('[data-profile-close]')) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    });
  }
  return { overlay, card };
}

function mountProfileOtherNameForm(card, { mandatory = true, onBack, onPick }) {
  const existingClose = card.querySelector('[data-profile-close]');
  card.replaceChildren();
  if (existingClose) card.appendChild(existingClose);

  const title = document.createElement('div');
  title.className = 'pin-auth-title';
  title.textContent = PROFILE_OTHER_LABEL;
  card.appendChild(title);

  const hint = document.createElement('p');
  hint.className = 'pin-auth-scan';
  hint.textContent = 'Bitte Namen eintragen – wir merken uns häufige Aushilfen auf diesem Gerät.';
  card.appendChild(hint);

  const guestNames = readProfileGuestNames();
  if (guestNames.length) {
    const guestList = document.createElement('div');
    guestList.className = 'profile-picker-list profile-guest-list';
    guestNames.forEach((name) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary profile-picker-btn';
      btn.dataset.profileGuestName = name;
      btn.textContent = name;
      guestList.appendChild(btn);
    });
    card.appendChild(guestList);
  }

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'input-text-touch profile-other-input';
  input.placeholder = 'Name der Aushilfe';
  input.autocomplete = 'name';
  input.maxLength = 48;
  card.appendChild(input);

  const actions = document.createElement('div');
  actions.className = 'profile-gate-actions';

  const confirmBtn = document.createElement('button');
  confirmBtn.type = 'button';
  confirmBtn.className = 'btn btn-primary profile-gate-btn';
  confirmBtn.dataset.profileOtherConfirm = '1';
  confirmBtn.textContent = 'Namen übernehmen';
  actions.appendChild(confirmBtn);

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'btn btn-secondary profile-gate-btn';
  backBtn.dataset.profileOtherBack = '1';
  backBtn.textContent = 'Zurück zur Liste';
  actions.appendChild(backBtn);

  card.appendChild(actions);

  const pickName = (name) => {
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      window.showToast?.('Bitte einen Namen eintragen.', 'warning');
      input.focus();
      return;
    }
    rememberProfileGuestName(cleanName);
    persistNamedProfileSession(cleanName);
    window.showToast?.(`Angemeldet als ${cleanName}`, 'success');
    onPick(cleanName);
  };

  card.onclick = (event) => {
    const guestName = event.target.closest('[data-profile-guest-name]')?.dataset.profileGuestName;
    if (guestName) {
      pickName(guestName);
      return;
    }
    if (event.target.closest('[data-profile-other-confirm]')) {
      pickName(input.value);
      return;
    }
    if (event.target.closest('[data-profile-other-back]')) {
      onBack();
    }
  };

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      pickName(input.value);
    }
  });

  input.focus();
}

function mountProfileEmployeePickerList(card, { mandatory = true, onPick, onOther, onLogout, onCancel }) {
  const existingClose = card.querySelector('[data-profile-close]');
  card.replaceChildren();
  if (existingClose) card.appendChild(existingClose);

  const employees = getSortedProfilePickerEmployees();

  const title = document.createElement('div');
  title.className = 'pin-auth-title';
  title.textContent = 'Mitarbeiter wechseln';
  card.appendChild(title);

  const hint = document.createElement('p');
  hint.className = 'pin-auth-scan';
  hint.textContent = mandatory
    ? 'Bitte auswählen, wer MHD und Wareneingang bearbeitet.'
    : 'Wer arbeitet gerade an der Theke?';
  card.appendChild(hint);

  const list = document.createElement('div');
  list.className = 'profile-picker-list';
  employees.forEach((name) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary profile-picker-btn';
    btn.dataset.profileName = name;
    btn.textContent = name;
    list.appendChild(btn);
  });

  const otherBtn = document.createElement('button');
  otherBtn.type = 'button';
  otherBtn.className = 'btn btn-secondary profile-picker-btn profile-picker-other';
  otherBtn.dataset.profileOther = '1';
  otherBtn.textContent = PROFILE_OTHER_LABEL;
  list.appendChild(otherBtn);
  card.appendChild(list);

  if (!mandatory) {
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-secondary profile-picker-cancel';
    cancelBtn.textContent = 'Abbrechen';
    card.appendChild(cancelBtn);
  }

  const logoutLink = document.createElement('button');
  logoutLink.type = 'button';
  logoutLink.className = 'profile-picker-logout-link';
  logoutLink.dataset.profileLogout = '1';
  logoutLink.textContent = 'Logout / Abmelden';
  card.appendChild(logoutLink);

  card.onclick = (event) => {
    if (event.target.closest('[data-profile-close]')) return;
    const picked = event.target.closest('[data-profile-name]')?.dataset.profileName;
    if (picked) {
      persistNamedProfileSession(picked);
      window.showToast?.(`Angemeldet als ${picked}`, 'success');
      onPick(picked);
      return;
    }
    if (event.target.closest('[data-profile-other]')) {
      onOther();
      return;
    }
    if (event.target.closest('[data-profile-logout]')) {
      onLogout?.();
      return;
    }
    if (!mandatory && event.target.closest('.profile-picker-cancel')) {
      if (typeof onCancel === 'function') onCancel();
      else onPick('');
    }
  };

  list.querySelector('button')?.focus();
}

function openProfileEmployeePicker(options = {}) {
  const mandatory = options.mandatory !== false;

  return new Promise((resolve) => {
    if (!getSortedProfilePickerEmployees().length) {
      window.showToast?.('Keine Mitarbeiterprofile hinterlegt.', 'warning');
      resolve('');
      return;
    }

    document.getElementById('profile-picker-overlay')?.remove();
    document.getElementById('team-switcher-overlay')?.remove();

    const close = (pickedName = '') => {
      overlay.remove();
      resolve(pickedName);
    };

    const { overlay, card } = buildProfileSessionOverlayShell(document.createDocumentFragment(), {
      closable: !mandatory,
      onClose: () => close(''),
    });
    overlay.id = 'profile-picker-overlay';

    const showList = () => {
      mountProfileEmployeePickerList(card, {
        mandatory,
        onPick: (pickedName) => close(pickedName),
        onCancel: () => close(''),
        onOther: () => {
          const existingClose = card.querySelector('[data-profile-close]');
          card.replaceChildren();
          if (existingClose) card.appendChild(existingClose);
          mountProfileOtherNameForm(card, {
            mandatory,
            onBack: showList,
            onPick: (pickedName) => close(pickedName),
          });
        },
        onLogout: () => {
          close('');
          clearProfileSession();
          void logoutTenant().catch((err) => {
            console.warn('[CharcuLogic Auth] logoutTenant aus Profil-Modal fehlgeschlagen:', err);
          });
        },
      });
    };

    showList();
    document.body.appendChild(overlay);
  });
}

function openPinTeamSwitcher(options = {}) {
  const mandatory = options.mandatory === true;

  return new Promise((resolve) => {
    const employees = getSortedProfilePickerEmployees();
    if (!employees.length) {
      window.showToast?.('Keine Mitarbeiter hinterlegt.', 'warning');
      resolve('');
      return;
    }

    document.getElementById('team-switcher-overlay')?.remove();
    document.getElementById('profile-picker-overlay')?.remove();

    let selectedName = '';
    let enteredPin = '';

    const body = document.createDocumentFragment();
    const title = document.createElement('div');
    title.className = 'pin-auth-title';
    title.id = 'team-switcher-title';
    title.textContent = 'Mitarbeiter wechseln';
    body.appendChild(title);

    const hint = document.createElement('p');
    hint.className = 'pin-auth-scan';
    hint.textContent = 'Namen tippen, dann 4-stellige PIN eingeben.';
    body.appendChild(hint);

    const list = document.createElement('div');
    list.className = 'profile-picker-list';
    employees.forEach((name) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-primary profile-picker-btn';
      btn.dataset.teamSwitchName = name;
      btn.textContent = name;
      list.appendChild(btn);
    });
    body.appendChild(list);

    const selectedLabel = document.createElement('div');
    selectedLabel.className = 'team-switcher-selected';
    selectedLabel.hidden = true;
    body.appendChild(selectedLabel);

    const pinBlock = document.createElement('div');
    pinBlock.className = 'team-switcher-pin-block';
    pinBlock.hidden = true;
    pinBlock.innerHTML = `
      <div class="pin-auth-dots" id="team-switcher-pin-dots">
        <span></span><span></span><span></span><span></span>
      </div>
      <div class="pin-auth-keypad">
        ${['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', 'X'].map((key) =>
          `<button type="button" class="pin-auth-key" data-pin-key="${key}">${key === 'X' ? '⌫' : key}</button>`
        ).join('')}
      </div>
    `;
    body.appendChild(pinBlock);

    if (!mandatory) {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-secondary profile-picker-cancel';
      cancelBtn.dataset.teamSwitchCancel = '1';
      cancelBtn.textContent = 'Abbrechen';
      body.appendChild(cancelBtn);
    }

    const close = (pickedName = '') => {
      overlay.remove();
      resolve(pickedName);
    };

    const { overlay, card } = buildProfileSessionOverlayShell(body, {
      closable: !mandatory,
      onClose: () => close(''),
    });
    overlay.id = 'team-switcher-overlay';
    card.setAttribute('aria-labelledby', 'team-switcher-title');

    const dots = Array.from(pinBlock.querySelectorAll('#team-switcher-pin-dots span'));
    const updateDots = () => {
      dots.forEach((dot, index) => dot.classList.toggle('filled', index < enteredPin.length));
    };

    const selectEmployee = (name) => {
      selectedName = String(name || '').trim();
      enteredPin = '';
      updateDots();
      list.querySelectorAll('[data-team-switch-name]').forEach((btn) => {
        btn.classList.toggle('is-selected', btn.dataset.teamSwitchName === selectedName);
      });
      selectedLabel.hidden = !selectedName;
      selectedLabel.textContent = selectedName ? `PIN für ${selectedName}` : '';
      pinBlock.hidden = !selectedName;
    };

    const failPin = () => {
      window.showToast?.('Falsche PIN. Bitte erneut versuchen.', 'error');
      enteredPin = '';
      updateDots();
      card.classList.add('pin-shake');
      setTimeout(() => card.classList.remove('pin-shake'), 260);
    };

    const submitPin = async () => {
      if (!selectedName || enteredPin.length !== 4) return;
      const ok = await verifyEmployeePin(selectedName, enteredPin);
      if (!ok) {
        failPin();
        return;
      }
      persistActiveEmployeeSession(selectedName);
      touchProfileLastActionTime();
      window.showToast?.(`Angemeldet als ${selectedName}`, 'success');
      close(selectedName);
    };

    card.addEventListener('click', (event) => {
      if (event.target.closest('[data-profile-close]')) return;

      const name = event.target.closest('[data-team-switch-name]')?.dataset.teamSwitchName;
      if (name) {
        selectEmployee(name);
        return;
      }

      if (event.target.closest('[data-team-switch-cancel]')) {
        close('');
        return;
      }

      const key = event.target.closest('[data-pin-key]')?.dataset.pinKey;
      if (!key || !selectedName) return;
      if (key === 'X') {
        enteredPin = enteredPin.slice(0, -1);
        updateDots();
        return;
      }
      if (key === 'C') {
        enteredPin = '';
        updateDots();
        return;
      }
      if (!/^\d$/.test(key) || enteredPin.length >= 4) return;
      enteredPin += key;
      updateDots();
      if (enteredPin.length === 4) {
        void submitPin();
      }
    });

    document.body.appendChild(overlay);
    list.querySelector('button')?.focus();
  });
}

/**
 * Header-Schnellwechsler: Soft-Lock Modal (#modal-employee-picker).
 * Bei PIN-Pflicht bleibt der PIN-Switcher als Fallback für geschützte Aktionen.
 */
function showTeamSwitcher(options = {}) {
  if (isFirebaseRoleAuth()) {
    window.showToast?.('Mitarbeiterwechsel läuft hier über die Betriebs-Anmeldung.', 'info');
    return Promise.resolve(readActiveEmployee());
  }
  if (isEmployeePinRequired() && options.preferPin === true) {
    return openPinTeamSwitcher(options);
  }
  return openEmployeePickerModal(options);
}

function openPinModal(options = {}) {
  return showTeamSwitcher(options);
}

const employeePickerState = {
  mandatory: false,
  resolve: null,
  bound: false,
  loadToken: 0,
};

function escapeEmployeePickerHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Test-/Agent-Konten nicht im Soft-Lock-Picker zeigen (Auth bleibt nutzbar). */
function isHiddenSoftLockEmployeeName(name) {
  const clean = String(name || '').trim();
  if (!clean) return true;
  if (/^cursor\s*agent\b/i.test(clean)) return true;
  if (/^cursor-agent\b/i.test(clean)) return true;
  return false;
}

function normalizeEmployeePickerNames(list = []) {
  const names = [];
  (Array.isArray(list) ? list : []).forEach((entry) => {
    const clean = String(entry || '').trim();
    if (!clean || isHiddenSoftLockEmployeeName(clean)) return;
    if (names.some((name) => name.toLowerCase() === clean.toLowerCase())) return;
    names.push(clean);
  });
  return names;
}

function isPlaceholderTeamEmployeeList(list = []) {
  const placeholders = new Set(['mitarbeiter 1', 'mitarbeiter 2']);
  const cleaned = normalizeEmployeePickerNames(list);
  return cleaned.length > 0
    && cleaned.every((name) => placeholders.has(name.toLowerCase()));
}

/**
 * Kanonische Soft-Lock-Liste = dieselbe Quelle wie Teamboard/Team-Config:
 * tenants/{tenantId}/settings/teamDashboard.employees
 * Ergänzend: settings/profile.defaultTeam / __tenantDefaultTeam, danach Gäste.
 */
async function loadEmployeePickerNamesFromFirestore() {
  const tenantId = canonicalTenantId(getGlobalTenantId() || getTenantId());
  const sources = [];
  let employeeList = [];

  try {
    const fromTeamDashboard = await ensureTeamEmployeesLoaded();
    const active = extractActiveEmployeeNames(fromTeamDashboard);
    if (active.length) {
      employeeList = normalizeEmployeePickerNames(active);
      sources.push(`settings/${getTeamConfigDocId()}`);
    }
  } catch (err) {
    console.warn('[HofSync Soft-Lock] teamDashboard nicht lesbar:', err);
  }

  // Memory-State falls One-Shot noch leer war (Listener schon gelaufen).
  if (!employeeList.length) {
    try {
      const cached = extractActiveEmployeeNames(getTeamEmployees());
      if (cached.length) {
        employeeList = normalizeEmployeePickerNames(cached);
        sources.push('team-config-memory');
      }
    } catch (_) { /* noop */ }
  }

  // Profil-DefaultTeam, wenn teamDashboard noch Platzhalter/leer ist.
  if (!employeeList.length || isPlaceholderTeamEmployeeList(employeeList)) {
    try {
      const fromProfile = extractActiveEmployeeNames(getTenantDefaultTeam());
      if (fromProfile.length && !isPlaceholderTeamEmployeeList(fromProfile)) {
        employeeList = normalizeEmployeePickerNames([
          ...employeeList.filter((name) => !isPlaceholderTeamEmployeeList([name])),
          ...fromProfile,
        ]);
        sources.push('settings/profile.defaultTeam');
      }
    } catch (err) {
      console.warn('[HofSync Soft-Lock] defaultTeam nicht lesbar:', err);
    }
  }

  // Auth-Mitarbeiter-Collection nur als Ergänzung (aktive Einträge mit Anzeigenamen).
  try {
    const database = typeof db !== 'undefined' && db ? db : null;
    if (tenantId && database) {
      const nestedSnap = await database.collection('tenants').doc(tenantId).collection('employees').get();
      const nestedNames = [];
      nestedSnap.docs.forEach((docSnap) => {
        const data = docSnap.data() || {};
        if (data.disabled === true || data.active === false || data.status === 'inactive') return;
        const name = String(data.displayName || data.name || '').trim();
        if (name) nestedNames.push(name);
      });
      if (nestedNames.length) {
        employeeList = normalizeEmployeePickerNames([...employeeList, ...nestedNames]);
        sources.push('tenants/{id}/employees');
      }
    }
  } catch (err) {
    console.warn('[HofSync Soft-Lock] tenants/.../employees nicht lesbar:', err);
  }

  try {
    employeeList = normalizeEmployeePickerNames([
      ...employeeList,
      ...readProfileGuestNames(),
    ]);
  } catch (_) { /* noop */ }

  // Gleiche Filter wie Profil-/PIN-Picker: keine anonymen Team-Sessions.
  const blocked = new Set([
    PROFILE_OTHER_LABEL.toLowerCase(),
    resolveTeamSessionName().toLowerCase(),
  ]);
  employeeList = employeeList
    .filter((name) => name && !blocked.has(name.toLowerCase()) && !isTeamSessionName(name))
    .sort((left, right) => left.localeCompare(right, 'de', { sensitivity: 'base' }));

  if (!employeeList.length) {
    employeeList = [...EMPLOYEE_PICKER_FALLBACK];
    sources.push('fallback');
  }

  console.log('[HofSync] Geladene Mitarbeiter für Mandant:', employeeList, {
    tenantId: tenantId || '(ohne)',
    sources,
  });

  writeCachedEmployeePickerList(employeeList);
  return employeeList;
}

function readCachedEmployeePickerList() {
  try {
    const raw = localStorage.getItem(CACHED_EMPLOYEES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return normalizeEmployeePickerNames(Array.isArray(parsed) ? parsed : []);
  } catch (_) {
    return [];
  }
}

function writeCachedEmployeePickerList(employeeList = []) {
  const cleaned = normalizeEmployeePickerNames(employeeList);
  if (!cleaned.length) return;
  try {
    localStorage.setItem(CACHED_EMPLOYEES_STORAGE_KEY, JSON.stringify(cleaned));
  } catch (_) { /* private mode / quota */ }
}

function employeePickerListsEqual(left = [], right = []) {
  if (left.length !== right.length) return false;
  return left.every((name, index) => name === right[index]);
}

function withEmployeePickerLoadTimeout(promise, ms = EMPLOYEE_PICKER_LOAD_TIMEOUT_MS) {
  let timerId = 0;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = window.setTimeout(() => {
      reject(new Error(`Mitarbeiterliste Timeout nach ${ms}ms`));
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timerId) window.clearTimeout(timerId);
  });
}

function renderEmployeePickerList(names = [], { showRetry = false, hint = '' } = {}) {
  const listEl = document.getElementById('employee-picker-list');
  if (!listEl) return;
  const items = normalizeEmployeePickerNames(names);
  const hintHtml = hint
    ? `<p class="pin-auth-scan employee-picker-load-hint">${escapeEmployeePickerHtml(hint)}</p>`
    : '';
  const retryHtml = showRetry
    ? '<button type="button" class="btn btn-secondary profile-picker-btn" data-employee-picker-retry="1">Erneut laden</button>'
    : '';
  listEl.innerHTML = `${hintHtml}${items.map((name) => (
    `<button type="button" class="btn btn-primary profile-picker-btn" data-employee-picker-name="${escapeEmployeePickerHtml(name)}">${escapeEmployeePickerHtml(name)}</button>`
  )).join('')}
  ${retryHtml}
  <button type="button" class="btn btn-secondary profile-picker-btn profile-picker-other" data-employee-picker-other="1">${escapeEmployeePickerHtml(PROFILE_OTHER_LABEL)}</button>`;
}

function refreshEmployeePickerNames({ forceFallbackOnError = true } = {}) {
  const listEl = document.getElementById('employee-picker-list');
  const cachedEmployees = readCachedEmployeePickerList();
  const hasCache = cachedEmployees.length > 0;
  const loadToken = (employeePickerState.loadToken || 0) + 1;
  employeePickerState.loadToken = loadToken;

  if (!hasCache && listEl) {
    listEl.innerHTML = '<p class="pin-auth-scan">Lade Mitarbeiter…</p>';
  }

  return withEmployeePickerLoadTimeout(loadEmployeePickerNamesFromFirestore())
    .then((names) => {
      if (employeePickerState.loadToken !== loadToken || !isEmployeePickerOpen()) return names;
      if (hasCache && employeePickerListsEqual(cachedEmployees, names)) return names;
      renderEmployeePickerList(names);
      if (!hasCache) listEl?.querySelector('button')?.focus();
      return names;
    })
    .catch((err) => {
      console.warn('[HofSync Soft-Lock] Mitarbeiterliste Timeout/Fallback:', err);
      if (employeePickerState.loadToken !== loadToken || !isEmployeePickerOpen()) return cachedEmployees;
      if (hasCache) {
        window.showToast?.('Aktuelle Liste konnte nicht aktualisiert werden – Cache bleibt sichtbar.', 'warning');
        return cachedEmployees;
      }
      if (!forceFallbackOnError) return [];
      const fallback = [...EMPLOYEE_PICKER_FALLBACK];
      renderEmployeePickerList(fallback, {
        showRetry: true,
        hint: 'Laden dauerte zu lange – Standardnamen nutzen oder erneut versuchen.',
      });
      listEl?.querySelector('button')?.focus();
      return fallback;
    });
}

function promptOtherEmployeeName() {
  const entered = window.prompt?.('Namen eintragen (Aushilfe / Gast):', '') || '';
  const cleanName = String(entered || '').trim();
  if (!cleanName) {
    window.showToast?.('Bitte einen Namen eintragen.', 'warning');
    return;
  }
  rememberProfileGuestName(cleanName);
  selectEmployeeFromPicker(cleanName);
}

function isEmployeePickerOpen() {
  const modal = document.getElementById('modal-employee-picker');
  return Boolean(modal?.classList.contains('is-open'));
}

function syncEmployeePickerMandatoryUi(mandatory) {
  const modal = document.getElementById('modal-employee-picker');
  const closeBtn = document.getElementById('employee-picker-close');
  if (!modal) return;
  modal.classList.toggle('is-mandatory', Boolean(mandatory));
  if (closeBtn) {
    closeBtn.hidden = Boolean(mandatory);
    closeBtn.disabled = Boolean(mandatory);
  }
}

function closeEmployeePickerModal({ force = false, pickedName = '' } = {}) {
  const modal = document.getElementById('modal-employee-picker');
  if (!modal) return false;
  if (employeePickerState.mandatory && !force && !readActiveEmployee()) {
    window.showToast?.('Bitte zuerst einen Namen wählen.', 'warning');
    return false;
  }
  modal.classList.remove('is-open', 'is-mandatory');
  modal.hidden = true;
  modal.setAttribute('aria-hidden', 'true');
  employeePickerState.mandatory = false;
  const resolve = employeePickerState.resolve;
  employeePickerState.resolve = null;
  if (typeof resolve === 'function') resolve(pickedName || readActiveEmployee());
  return true;
}

function selectEmployeeFromPicker(name) {
  const cleanName = String(name || '').trim();
  if (!cleanName) return;
  persistActiveEmployeeSession(cleanName);
  // PROD.-Tab sofort an Mitarbeiter-RBAC koppeln (kein Warten auf async Listener).
  // Aktuellen Tab (z. B. Neu/Wareneingang) nur verlassen, wenn er danach unzulässig ist.
  applyModuleVisibility(window.BRANDING || {});
  ensureActiveTabAllowed();
  window.showToast?.(`Angemeldet als ${cleanName}`, 'success');
  closeEmployeePickerModal({ force: true, pickedName: cleanName });
}

function bindEmployeePickerModalOnce() {
  if (employeePickerState.bound) return;
  const modal = document.getElementById('modal-employee-picker');
  if (!modal) return;
  employeePickerState.bound = true;

  modal.addEventListener('click', (event) => {
    const picked = event.target.closest('[data-employee-picker-name]')?.dataset?.employeePickerName;
    if (picked) {
      event.preventDefault();
      selectEmployeeFromPicker(picked);
      return;
    }
    if (event.target.closest('[data-employee-picker-retry]')) {
      event.preventDefault();
      void refreshEmployeePickerNames();
      return;
    }
    if (event.target.closest('[data-employee-picker-other]')) {
      event.preventDefault();
      promptOtherEmployeeName();
      return;
    }
    if (event.target.closest('[data-employee-picker-close]')) {
      event.preventDefault();
      closeEmployeePickerModal({ force: false });
      return;
    }
    if (event.target === modal) {
      event.preventDefault();
      if (!employeePickerState.mandatory) {
        closeEmployeePickerModal({ force: false });
      }
    }
  });
}

function openEmployeePickerModal(options = {}) {
  const mandatory = options.mandatory === true;
  bindEmployeePickerModalOnce();

  return new Promise((resolve) => {
    const modal = document.getElementById('modal-employee-picker');
    if (!modal) {
      resolve('');
      return;
    }

    if (typeof employeePickerState.resolve === 'function') {
      employeePickerState.resolve(readActiveEmployee());
    }
    employeePickerState.resolve = resolve;
    employeePickerState.mandatory = mandatory;

    const listEl = document.getElementById('employee-picker-list');
    const cachedEmployees = readCachedEmployeePickerList();
    const hasCache = cachedEmployees.length > 0;

    // Stale-While-Revalidate: Cache sofort rendern, Firestore mit Timeout im Hintergrund.
    if (hasCache) {
      renderEmployeePickerList(cachedEmployees);
    } else if (listEl) {
      listEl.innerHTML = '<p class="pin-auth-scan">Lade Mitarbeiter…</p>';
    }
    syncEmployeePickerMandatoryUi(mandatory);
    modal.hidden = false;
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    if (hasCache) {
      listEl?.querySelector('button')?.focus();
    }

    void refreshEmployeePickerNames();
  });
}

function clearActiveEmployeeForSoftLock() {
  try {
    // Kamera nicht weiterlaufen lassen, wenn die Sitzung gesperrt wird.
    closeScanner();
  } catch (_) { /* noop */ }
  try {
    localStorage.removeItem(activeEmployeeStorageKey());
    localStorage.removeItem(ACTIVE_EMPLOYEE_STORAGE_KEY);
  } catch (_) { /* noop */ }
  clearSoftLockEmployeeMirror();
  clearProfileLastActionTime();
  window.dispatchEvent(new CustomEvent('charculogic:active-employee-changed', {
    detail: { employeeName: '' },
  }));
  updateEmployeeSessionBadge('');
  // Sicherer Fallback: PROD. ausblenden, bis wieder jemand mit Rechten gewählt wird.
  // Tab nur wechseln, wenn der aktuelle (z. B. Neu/Wareneingang) danach unzulässig ist.
  applyModuleVisibility(window.BRANDING || {});
  ensureActiveTabAllowed();
}

let employeeInactivityTimerId = null;
let employeeInactivityTrackerBound = false;
let adminDashboardIdleLogoutInFlight = false;

function isDevDashboardContext() {
  try {
    if (typeof isDevDashboardRoute === 'function' && isDevDashboardRoute()) return true;
  } catch (_) { /* noop */ }
  try {
    return Boolean(
      document.body?.classList?.contains('is-dev-dashboard')
      || document.body?.classList?.contains('dev-dashboard-view')
      || document.documentElement?.classList?.contains('is-dev-dashboard-html'),
    );
  } catch (_) {
    return false;
  }
}

function isOperativeSoftLockTab(tabId = getCurrentActiveTabId()) {
  // Dev-Dashboard ist Verwaltung, kein Laden-Operativ-Tab.
  if (isDevDashboardContext()) return false;
  return OPERATIVE_SOFT_LOCK_TABS.has(String(tabId || ''));
}

/**
 * Dev-Dashboard Idle: Admin-Re-Login statt Soft-Lock-Mitarbeiter-Picker.
 */
async function handleAdminDashboardIdleTimeout() {
  if (adminDashboardIdleLogoutInFlight) return;
  adminDashboardIdleLogoutInFlight = true;
  try {
    try {
      closeEmployeePickerModal({ force: true });
    } catch (_) { /* noop */ }

    try {
      showDevDashboardLoginRequired();
    } catch (err) {
      console.warn('[HofSync] Dev-Dashboard Idle-Gate fehlgeschlagen:', err);
    }

    try {
      window.showToast?.('Admin-Sitzung abgelaufen. Bitte erneut anmelden.', 'warning');
    } catch (_) { /* noop */ }

    try {
      await logoutTenant({ clearPersistence: true });
    } catch (err) {
      console.warn('[HofSync] Admin-Idle-Logout fehlgeschlagen:', err);
      try {
        if (typeof firebase !== 'undefined' && typeof firebase.auth === 'function') {
          await firebase.auth().signOut();
        }
      } catch (_) { /* noop */ }
    }

    try {
      promptLogin('Sitzung abgelaufen. Bitte erneut als Betriebs-Admin anmelden.');
    } catch (err) {
      console.warn('[HofSync] Admin-Login nach Idle fehlgeschlagen:', err);
      try {
        window.promptLogin?.('Sitzung abgelaufen. Bitte erneut als Betriebs-Admin anmelden.');
      } catch (_) { /* noop */ }
    }
  } finally {
    adminDashboardIdleLogoutInFlight = false;
  }
}

function handleEmployeeInactivityTimeout() {
  employeeInactivityTimerId = null;
  if (isFirebaseRoleAuth()) return;

  // Verwaltung: Soft-Lock gehört nicht hierher — Admin-Login erzwingen.
  if (isDevDashboardContext()) {
    void handleAdminDashboardIdleTimeout();
    return;
  }

  // Soft-Lock nur in Operativ-Tabs (MHD, Wareneingang, Packtisch, …).
  if (!isOperativeSoftLockTab()) {
    return;
  }

  // Serien-Scan am Kamerabildschirm: oft ohne Touch → kein Soft-Lock-Sprung nach MHD.
  if (typeof isScannerOverlayOpen === 'function' && isScannerOverlayOpen()) {
    resetEmployeeInactivityTimer();
    return;
  }
  clearActiveEmployeeForSoftLock();
  updateEmployeeSessionBadge('');
  void openEmployeePickerModal({ mandatory: true });
}

function resetEmployeeInactivityTimer() {
  if (employeeInactivityTimerId) {
    clearTimeout(employeeInactivityTimerId);
    employeeInactivityTimerId = null;
  }
  if (isFirebaseRoleAuth()) return;
  if (document.getElementById('auth-screen') && !document.getElementById('auth-screen')?.hidden) {
    return;
  }
  if (document.body?.classList?.contains('auth-lock-open')) {
    return;
  }
  employeeInactivityTimerId = setTimeout(handleEmployeeInactivityTimeout, EMPLOYEE_INACTIVITY_MS);
}

function bindEmployeeInactivityTracker() {
  if (employeeInactivityTrackerBound) return;
  employeeInactivityTrackerBound = true;
  const onActivity = () => {
    resetEmployeeInactivityTimer();
  };
  EMPLOYEE_ACTIVITY_EVENTS.forEach((eventName) => {
    document.addEventListener(eventName, onActivity, { passive: true, capture: true });
  });
  resetEmployeeInactivityTimer();
}

/**
 * Anzeigename des eingeloggten Auth-Kontos (Betriebs-Admin / Firebase-User).
 */
function resolveLoggedInAuthDisplayName(authSession = getAuthContext()) {
  try {
    const fromSession = resolveFirebaseEmployeeName(authSession);
    if (fromSession && fromSession !== 'Mitarbeiter') return fromSession;
  } catch (_) { /* noop */ }
  try {
    const user = typeof firebase !== 'undefined' ? firebase.auth?.()?.currentUser : null;
    const fromUser = String(user?.displayName || '').trim();
    if (fromUser) return fromUser;
    const emailLocal = String(user?.email || authSession?.email || '').split('@')[0].trim();
    if (emailLocal) return emailLocal;
  } catch (_) { /* noop */ }
  return '';
}

/**
 * Prüft, ob in settings/teamDashboard echte Mitarbeiter hinterlegt sind
 * (ohne EMPLOYEE_PICKER_FALLBACK / Profil-Gäste).
 */
async function hasConfiguredTeamDashboardEmployees() {
  try {
    const fromTeamDashboard = await ensureTeamEmployeesLoaded();
    const active = normalizeEmployeePickerNames(extractActiveEmployeeNames(fromTeamDashboard));
    if (active.length && !isPlaceholderTeamEmployeeList(active)) return true;
  } catch (err) {
    console.warn('[HofSync Soft-Lock] teamDashboard-Check fehlgeschlagen:', err);
  }
  try {
    const cached = normalizeEmployeePickerNames(extractActiveEmployeeNames(getTeamEmployees()));
    if (cached.length && !isPlaceholderTeamEmployeeList(cached)) return true;
  } catch (_) { /* noop */ }
  return false;
}

/**
 * Fail-Safe: eingeloggter Auth-Admin ohne Team-Roster → temporary activeEmployee,
 * kein erzwungenes #modal-employee-picker.
 * @returns {Promise<string>} gesetzter Name oder '' wenn Soft-Lock weitergelten soll
 */
async function maybeBootstrapActiveEmployeeWithoutTeamRoster() {
  const authSession = getAuthContext();
  const uid = String(authSession?.uid || '').trim();
  let hasFirebaseUser = Boolean(uid);
  if (!hasFirebaseUser) {
    try {
      hasFirebaseUser = Boolean(typeof firebase !== 'undefined' && firebase.auth?.()?.currentUser);
    } catch (_) { /* noop */ }
  }
  if (!hasFirebaseUser) return '';

  const hasRoster = await hasConfiguredTeamDashboardEmployees();
  if (hasRoster) return '';

  const adminName = resolveLoggedInAuthDisplayName(authSession);
  if (!adminName) return '';

  const tenantId = resolveInventoryStorageTenantKey()
    || normalizeTenantId(getGlobalTenantId() || getTenantId());
  persistTemporaryActiveEmployee(tenantId, adminName);
  // Session-Spiegel + Badge/Events wie bei normaler Picker-Auswahl.
  persistActiveEmployeeSession(adminName);
  applyModuleVisibility(window.BRANDING || {});
  ensureActiveTabAllowed();
  try {
    closeEmployeePickerModal({ force: true, pickedName: adminName });
  } catch (_) { /* noop */ }
  window.showToast?.(EMPTY_TEAM_ROSTER_TIP, 'info');
  return adminName;
}

/**
 * Soft-Lock Guard: nach Login ohne activeEmployee Pflicht-Modal öffnen.
 * Nicht auf /dev-dashboard — dort gilt Admin-Auth, kein Laden-Picker.
 * Fail-Safe: leeres teamDashboard + Auth-Login → Admin-Name, kein Zwangs-Modal.
 */
async function ensureSoftLockEmployeeSelected() {
  if (isFirebaseRoleAuth()) return readActiveEmployee();
  if (isDevDashboardContext()) return readActiveEmployee();
  bindEmployeeInactivityTracker();
  const current = readActiveEmployee();
  if (current && !isTeamSessionName(current)) {
    updateEmployeeSessionBadge(current);
    resetEmployeeInactivityTimer();
    return current;
  }
  if (current && isTeamSessionName(current)) {
    // Anonyme Team-Session zählt nicht als persönliche Pflichtauswahl.
    clearActiveEmployeeForSoftLock();
  }
  const bootstrapped = await maybeBootstrapActiveEmployeeWithoutTeamRoster();
  if (bootstrapped) {
    updateEmployeeSessionBadge(bootstrapped);
    resetEmployeeInactivityTimer();
    return bootstrapped;
  }
  updateEmployeeSessionBadge('');
  return openEmployeePickerModal({ mandatory: true });
}

window.openEmployeePickerModal = openEmployeePickerModal;
window.ensureSoftLockEmployeeSelected = ensureSoftLockEmployeeSelected;
window.resetEmployeeInactivityTimer = resetEmployeeInactivityTimer;
window.handleEmployeeInactivityTimeout = handleEmployeeInactivityTimeout;
window.isDevDashboardContext = isDevDashboardContext;
window.isOperativeSoftLockTab = isOperativeSoftLockTab;

function resolveTerminalAuthEmail(branding = window.BRANDING) {
  const fromSettings = String(getTerminalSettings().terminalUser || '').trim();
  if (fromSettings) return fromSettings;
  return String(branding?.terminalAuth?.email || '').trim();
}

async function ensureTenantFirebaseAuth(branding = window.BRANDING) {
  const tenantId = getGlobalTenantId() || getTenantId() || window.resolveEffectiveTenantId?.() || '';
  if (!tenantId) return false;

  if (isAuthLoopBreakerActive()) {
    enforceAuthLoopBreakerShell();
    await ensureFirebaseAuthForTenant(tenantId, {
      terminalEmail: resolveTerminalAuthEmail(branding),
      skipAutoRestore: true,
    });
    return false;
  }

  return ensureFirebaseAuthForTenant(tenantId, {
    terminalEmail: resolveTerminalAuthEmail(branding),
  });
}

function resolveInventoryTenantId() {
  return canonicalTenantId(
    getGlobalTenantId() || getTenantId() || window.resolveEffectiveTenantId?.() || '',
  );
}

function resolveInventoryStorageTenantKey() {
  return normalizeTenantId(resolveInventoryTenantId());
}

function isInventoryWriteReady(branding = window.BRANDING) {
  const tenantId = resolveInventoryTenantId();
  if (!tenantId || !isFirebaseAuthActiveForTenant(tenantId)) return false;
  if (isFirebaseRoleAuth(branding)) return Boolean(getAuthContext()?.uid);
  if (!isProfileEmployeeAuth(branding)) return true;
  return isNamedProfileSession(readActiveEmployee(), branding);
}

async function ensureInventoryProfileReadyForWrite(branding = window.BRANDING) {
  if (isFirebaseRoleAuth(branding)) {
    const tenantId = resolveInventoryTenantId();
    if (!tenantId) {
      window.showToast?.('Betriebs-Kontext fehlt. Bitte erneut anmelden.', 'warning');
      return false;
    }
    if (!isFirebaseAuthActiveForTenant(tenantId)) {
      window.showToast?.('Bitte zuerst anmelden.', 'warning');
      return false;
    }
    syncFirebaseEmployeeSession(getAuthContext());
    return true;
  }

  if (!isProfileEmployeeAuth(branding)) return true;

  const tenantId = resolveInventoryTenantId();
  if (!tenantId) {
    window.showToast?.('Betriebs-Kontext fehlt. Bitte Geräte-Zugang erneut bestätigen.', 'warning');
    return false;
  }

  let employeeName = readScopedLocalStorageValue(
    ACTIVE_EMPLOYEE_STORAGE_KEY,
    normalizeTenantId(tenantId),
  );
  const firebaseReady = await ensureTenantFirebaseAuth(branding);
  if (!firebaseReady) {
    window.showToast?.(
      'Betriebs-Anmeldung fehlt. Bitte den Geräte-Zugang am Laden-iPhone bestätigen.',
      'warning',
    );
    return false;
  }

  if (!isInventoryWriteReady(branding)) {
    const picked = employeeName || await requireProfileSessionForInventory();
    if (!picked || !isInventoryWriteReady(branding)) {
      window.showToast?.('Bitte zuerst dein Profil für den Wareneingang wählen.', 'warning');
      return false;
    }
    persistActiveEmployeeSession(picked);
    return true;
  }

  if (employeeName) {
    persistActiveEmployeeSession(employeeName);
  }

  expireProfileSessionIfIdle(branding);
  purgeInvalidProfileSession(branding);
  if (!isInventoryWriteReady(branding)) {
    window.showToast?.('Bitte zuerst dein Profil für den Wareneingang wählen.', 'warning');
    return false;
  }
  return true;
}

async function requireProfileSessionForInventory(options = {}) {
  const branding = window.BRANDING || {};
  if (!isProfileEmployeeAuth(branding)) {
    const existing = ensureEmployeeSessionForProtectedArea(branding) || readActiveEmployee();
    if (existing && !isTeamSessionName(existing) && options.forcePicker !== true) {
      return existing;
    }
    if (options.forcePicker !== true) {
      const bootstrapped = await maybeBootstrapActiveEmployeeWithoutTeamRoster();
      if (bootstrapped) return bootstrapped;
    }
    return openEmployeePickerModal({ mandatory: true });
  }

  const firebaseReady = await ensureTenantFirebaseAuth(branding);
  if (!firebaseReady) {
    window.showToast?.(
      'Betriebs-Anmeldung fehlt. Bitte den Geräte-Zugang am Laden-iPhone bestätigen.',
      'warning',
    );
    return '';
  }

  purgeInvalidProfileSession(branding);
  expireProfileSessionIfIdle(branding);

  const current = readActiveEmployee();
  if (isNamedProfileSession(current, branding) && options.forcePicker !== true) {
    return current;
  }

  if (options.forcePicker !== true) {
    const bootstrapped = await maybeBootstrapActiveEmployeeWithoutTeamRoster();
    if (bootstrapped) return bootstrapped;
  }

  const picked = await openEmployeePickerModal({ mandatory: true });
  return picked || '';
}

function showReceivingProfileGatekeeper(employeeName) {
  return new Promise((resolve) => {
    const cleanName = String(employeeName || '').trim();
    if (!cleanName) {
      resolve('skip');
      return;
    }

    document.getElementById('receiving-profile-gate-overlay')?.remove();

    const body = document.createDocumentFragment();
    const title = document.createElement('div');
    title.className = 'pin-auth-title';
    title.textContent = 'MHD-Wareneingang aktiv';
    body.appendChild(title);

    const hint = document.createElement('p');
    hint.className = 'pin-auth-scan';
    hint.textContent = `Angemeldet als: ${cleanName}`;
    body.appendChild(hint);

    const actions = document.createElement('div');
    actions.className = 'profile-gate-actions';

    const continueBtn = document.createElement('button');
    continueBtn.type = 'button';
    continueBtn.className = 'btn btn-primary profile-gate-btn';
    continueBtn.dataset.gateAction = 'continue';
    continueBtn.textContent = `Weiter als ${cleanName}`;
    actions.appendChild(continueBtn);

    const switchBtn = document.createElement('button');
    switchBtn.type = 'button';
    switchBtn.className = 'btn btn-secondary profile-gate-btn';
    switchBtn.dataset.gateAction = 'switch';
    switchBtn.textContent = 'Neu anmelden / Wechseln';
    actions.appendChild(switchBtn);

    const logoutBtn = document.createElement('button');
    logoutBtn.type = 'button';
    logoutBtn.className = 'btn btn-secondary profile-gate-btn';
    logoutBtn.dataset.gateAction = 'logout';
    logoutBtn.textContent = 'Abmelden';
    actions.appendChild(logoutBtn);

    body.appendChild(actions);

    const { overlay } = buildProfileSessionOverlayShell(body);
    overlay.id = 'receiving-profile-gate-overlay';

    const finish = (action) => {
      overlay.remove();
      resolve(action);
    };

    overlay.addEventListener('click', (event) => {
      const action = event.target.closest('[data-gate-action]')?.dataset.gateAction;
      if (!action) return;
      if (action === 'continue') {
        touchProfileLastActionTime();
        finish('continue');
        return;
      }
      if (action === 'logout') {
        clearProfileSession();
        void (async () => {
          overlay.remove();
          await requireProfileSessionForInventory({ forcePicker: true });
          finish('logout');
        })();
        return;
      }
      if (action === 'switch') {
        void (async () => {
          overlay.remove();
          clearProfileSession();
          await requireProfileSessionForInventory({ forcePicker: true });
          finish('switch');
        })();
      }
    });

    document.body.appendChild(overlay);
    continueBtn.focus();
  });
}

async function showReceivingProfileGatekeeperIfNeeded() {
  try {
    if (!isProfileEmployeeAuth()) return;
    const employeeName = await requireProfileSessionForInventory();
    if (!employeeName) return;
    await showReceivingProfileGatekeeper(employeeName);
  } catch (err) {
    console.warn('[CharcuLogic Profile] Wareneingang-Gatekeeper konnte nicht geöffnet werden:', err);
  }
}

async function ensureEmployeeSessionForProtectedAreaAsync(branding = window.BRANDING) {
  if (isProfileEmployeeAuth(branding)) {
    const firebaseReady = await ensureTenantFirebaseAuth(branding);
    if (!firebaseReady) return '';
    expireProfileSessionIfIdle(branding);
    purgeInvalidProfileSession(branding);
    const teamLoginCard = document.getElementById('team-login-card');
    if (teamLoginCard) teamLoginCard.hidden = true;
    const current = readActiveEmployee();
    return isNamedProfileSession(current, branding) ? current : '';
  }
  return ensureEmployeeSessionForProtectedArea(branding);
}

async function ensureInventoryProfileSessionForTab(tabId = AppState.activeTab) {
  if (!isProfileEmployeeAuth()) return readActiveEmployee();
  if (!INVENTORY_PROFILE_TABS.has(tabId)) {
    await ensureEmployeeSessionForProtectedAreaAsync();
    return readActiveEmployee();
  }
  return requireProfileSessionForInventory();
}

function resolveTeamSessionName(branding = window.BRANDING) {
  const betriebsName = String(branding?.betriebsName || 'Betrieb').trim();
  const shortName = betriebsName.split(/\s+/)[0] || betriebsName;
  return `Team ${shortName}`;
}

function persistActiveEmployeeSession(employeeName) {
  const cleanName = String(employeeName || '').trim();
  if (!cleanName) return '';
  try {
    writeScopedLocalStorageValue(
      ACTIVE_EMPLOYEE_STORAGE_KEY,
      resolveInventoryStorageTenantKey(),
      cleanName,
    );
    localStorage.removeItem(ACTIVE_EMPLOYEE_STORAGE_KEY);
  } catch (err) {
    console.warn('[CharcuLogic Session] Team-Sitzung konnte nicht gespeichert werden:', err);
  }
  writeSoftLockEmployeeMirror(cleanName);
  touchProfileLastActionTime();
  resetEmployeeInactivityTimer();
  window.dispatchEvent(new CustomEvent('charculogic:active-employee-changed', {
    detail: { employeeName: cleanName },
  }));
  updateEmployeeSessionBadge(cleanName);
  return cleanName;
}

function configureTeamSessionWithoutPin(branding = window.BRANDING) {
  const employeeName = resolveTeamSessionName(branding);
  const teamLoginCard = document.getElementById('team-login-card');
  if (teamLoginCard) teamLoginCard.hidden = true;
  return persistActiveEmployeeSession(employeeName);
}

function ensureEmployeeSessionForProtectedArea(branding = window.BRANDING) {
  expireProfileSessionIfIdle(branding);

  const teamLoginCard = document.getElementById('team-login-card');

  if (isProfileEmployeeAuth(branding)) {
    if (teamLoginCard) teamLoginCard.hidden = true;
    purgeInvalidProfileSession(branding);
    const tenantId = getGlobalTenantId() || getTenantId() || window.resolveEffectiveTenantId?.() || '';
    if (!isFirebaseAuthActiveForTenant(tenantId)) {
      void ensureTenantFirebaseAuth(branding);
      return '';
    }
    const current = readActiveEmployee();
    if (isNamedProfileSession(current, branding)) {
      return current;
    }
    return '';
  }

  if (!isEmployeePinRequired(branding)) {
    if (teamLoginCard) teamLoginCard.hidden = true;
    const current = readActiveEmployee();
    // Soft-Lock: keine anonyme „Team …“-Session mehr automatisch setzen.
    if (current && !isTeamSessionName(current)) return current;
    return '';
  }
  if (teamLoginCard && document.documentElement.dataset.fixedTerminal !== '1') {
    teamLoginCard.hidden = false;
  }
  return readActiveEmployee();
}

window.isEmployeePinRequired = isEmployeePinRequired;
window.isFirebaseRoleAuth = isFirebaseRoleAuth;
window.isProfileEmployeeAuth = isProfileEmployeeAuth;
window.isTeamSessionName = isTeamSessionName;
window.resolveFirebaseEmployeeName = resolveFirebaseEmployeeName;
window.resolveLoggedInAuthDisplayName = resolveLoggedInAuthDisplayName;
window.syncFirebaseEmployeeSession = syncFirebaseEmployeeSession;
window.resolveTeamSessionName = resolveTeamSessionName;
window.ensureEmployeeSessionForProtectedArea = ensureEmployeeSessionForProtectedArea;
window.touchProfileLastActionTime = touchProfileLastActionTime;
window.expireProfileSessionIfIdle = expireProfileSessionIfIdle;
window.showReceivingProfileGatekeeperIfNeeded = showReceivingProfileGatekeeperIfNeeded;
window.openProfileEmployeePicker = openProfileEmployeePicker;
window.showTeamSwitcher = showTeamSwitcher;
window.openPinModal = openPinModal;
window.openPinTeamSwitcher = openPinTeamSwitcher;
window.requireProfileSessionForInventory = requireProfileSessionForInventory;
window.ensureInventoryProfileSessionForTab = ensureInventoryProfileSessionForTab;
window.ensureEmployeeSessionForProtectedAreaAsync = ensureEmployeeSessionForProtectedAreaAsync;
window.ensureTenantFirebaseAuth = ensureTenantFirebaseAuth;
window.ensureInventoryProfileReadyForWrite = ensureInventoryProfileReadyForWrite;
window.isInventoryWriteReady = isInventoryWriteReady;
window.readActiveEmployee = readActiveEmployee;
window.persistActiveEmployeeSession = persistActiveEmployeeSession;
window.isFirebaseAuthActiveForTenant = isFirebaseAuthActiveForTenant;
window.isNamedProfileSession = isNamedProfileSession;

function isFirestorePermissionDeniedError(err) {
  const code = String(err?.code || '').toLowerCase();
  const raw = String(err?.message || err || '').toLowerCase();
  return code.includes('permission-denied')
    || code === 'permission-denied'
    || raw.includes('missing or insufficient permissions')
    || raw.includes('permission_denied');
}

function isAuthLocalStorageKey(key = '') {
  const cleanKey = String(key || '').trim();
  if (!cleanKey) return false;
  return AUTH_LOCAL_STORAGE_MARKERS.some(
    (marker) => cleanKey === marker || cleanKey.endsWith(`_${marker}`),
  );
}

function clearAllAuthLocalStorage() {
  try {
    const keys = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key) keys.push(key);
    }
    keys.forEach((key) => {
      if (isAuthLocalStorageKey(key)) {
        localStorage.removeItem(key);
      }
    });
  } catch (err) {
    console.warn('[CharcuLogic Auth] Auth-LocalStorage konnte nicht geleert werden:', err);
  }
}

function clearTenantProfileLocalStorage(tenantId = '') {
  const tenant = normalizeTenantId(
    tenantId
    || (typeof getGlobalTenantId === 'function' ? getGlobalTenantId() : '')
    || (typeof getTenantId === 'function' ? getTenantId() : '')
    || resolveEarlyTenantId(),
  );

  if (tenant) {
    clearTeamboardTenantStorage(tenant);
    try {
      localStorage.removeItem(scopedTeamboardStorageKey(PROFILE_LAST_ACTION_STORAGE_KEY, tenant));
      localStorage.removeItem(scopedTeamboardStorageKey(PROFILE_GUEST_NAMES_KEY, tenant));
      localStorage.removeItem(scopedTeamboardStorageKey(TERMINAL_DEVICE_TOKEN_KEY, tenant));
    } catch (_) { /* noop */ }
  }

  try {
    localStorage.removeItem(ACTIVE_EMPLOYEE_STORAGE_KEY);
    clearSoftLockEmployeeMirror();
  } catch (_) { /* noop */ }
}

let authPermissionResetInFlight = false;

async function awaitFirebaseAuthSignOut(options = {}) {
  const shutdownOptions = {
    clearPersistence: options.clearPersistence === true,
  };

  try {
    try {
      await logoutTenant(shutdownOptions);
      return;
    } catch (err) {
      const message = String(err?.message || '');
      if (!message.includes('nicht geladen') && !message.includes('nicht initialisiert')) {
        console.warn('[CharcuLogic Auth] logoutTenant beim SignOut fehlgeschlagen:', err);
      }
    }

    await shutdownFirestoreClient(shutdownOptions);

    if (typeof firebase === 'undefined') return;
    if (!firebase.apps?.length) {
      if (!isFirebaseConfigValid(toFirebaseSdkConfig(firebaseConfig))) return;
      ensureFirebaseApp(firebase);
    }
    const authApp = window.firebaseApp || firebase.app();
    const auth = typeof authApp.auth === 'function' ? authApp.auth() : firebase.auth(authApp);
    await auth.signOut();
  } catch (err) {
    console.warn('[CharcuLogic Auth] Firebase signOut fehlgeschlagen:', err);
  }
}

let lastPermissionDeniedResetAt = 0;

async function resetAuthStateOnPermissionDenied(err, context = '') {
  if (!isFirestorePermissionDeniedError(err)) return;
  console.warn('[CharcuLogic Auth] Firestore-Zugriff verweigert — kein Auto-Logout', {
    context,
    code: err?.code,
    message: err?.message,
    tenantId: getGlobalTenantId(),
  });
  window.showToast?.('Speichern nicht erlaubt. Bitte im Büro Bescheid geben.', 'error');
}

window.isFirestorePermissionDeniedError = isFirestorePermissionDeniedError;
window.hasActiveFirebaseAuthUser = hasActiveFirebaseAuthUser;
window.resetAuthStateOnPermissionDenied = resetAuthStateOnPermissionDenied;
window.tenantIdsMatch = tenantIdsMatch;

export {
  getGlobalTenantId,
  getTenantCollection,
  getTenantCollectionPath,
  setGlobalTenantId,
} from './tenant-db.js';

// ============================================================================
// GLOBALE UI-HILFSFUNKTIONEN (vor allen Modulen und IIFEs definiert)
// ============================================================================

function showToast(message, type = "success", durationMs = 3000) {
  if (isPrematureFirebaseConfigToast(message)) return;
  const toastType = ['success', 'warning', 'error'].includes(type) ? type : 'success';
  const holdMs = Number.isFinite(Number(durationMs)) ? Math.max(1200, Number(durationMs)) : 3000;
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${toastType}`;
  toast.textContent = message;
  container.appendChild(toast);

  requestAnimationFrame(() => toast.classList.add('toast-visible'));
  setTimeout(() => {
    toast.classList.remove('toast-visible');
    toast.classList.add('toast-hiding');
    toast.addEventListener('transitionend', () => toast.remove(), { once: true });
    setTimeout(() => toast.remove(), 500);
  }, holdMs);
}
window.showToast = showToast;

function toastTypeFromMessage(title = '', desc = '', icon = '') {
  const text = `${title} ${desc} ${icon}`.toLowerCase();
  if (text.includes('fehler') || text.includes('gesperrt') || text.includes('nicht gesichert') || text.includes('blockiert')) return 'error';
  if (text.includes('offline') || text.includes('warn') || text.includes('warteschlange') || text.includes('pr?fen') || text.includes('pruefen')) return 'warning';
  return 'success';
}

function showHUD(title, desc, icon) {
  const parts = [title, desc].filter(Boolean);
  showToast(parts.join(': '), toastTypeFromMessage(title, desc, icon));
}
window.showHUD = showHUD;

function showAdminDevHint(title, desc = '') {
  let hint = document.getElementById('admin-dev-hint');
  if (!hint) {
    hint = document.createElement('div');
    hint.id = 'admin-dev-hint';
    hint.className = 'admin-dev-hint';
    document.body.appendChild(hint);
  }
  hint.textContent = title;
  hint.title = desc || title;
  hint.setAttribute('role', 'status');
  hint.setAttribute('aria-label', desc ? `${title}: ${desc}` : title);
}

function persistBootBrandColors(branding = {}) {
  try {
    const splashBg = branding.darkHeaderBg || '#2b1810';
    if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(splashBg)) {
      localStorage.setItem('charculogic_brand_bg', splashBg);
    }
    if (branding.primaryColor && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(branding.primaryColor)) {
      localStorage.setItem('charculogic_brand_primary', branding.primaryColor);
    }
    const title = String(branding.betriebsName || '').trim();
    if (title) {
      localStorage.setItem(
        window.BRAND_TITLE_STORAGE_KEY || 'charculogic_brand_title',
        title,
      );
    }
  } catch (_) { /* private mode / blocked storage */ }
}

function resolveHeaderBrandName() {
  if (typeof window.getTenantDisplayName === 'function') {
    const fromHelper = String(window.getTenantDisplayName() || '').trim();
    if (fromHelper) return fromHelper;
  }
  const fromBranding = String(window.BRANDING?.betriebsName || '').trim();
  if (fromBranding) return fromBranding;
  try {
    const cached = String(localStorage.getItem(
      window.BRAND_TITLE_STORAGE_KEY || 'charculogic_brand_title',
    ) || '').trim();
    if (cached) return cached;
  } catch (_) { /* private mode */ }
  return window.DEFAULT_BRAND_TITLE || 'Mein Betrieb';
}

/** Mandantenname im Header — nie mit Modul-Untertiteln überschreiben. */
function applyHeaderBrandName(name) {
  const brandName = String(name || resolveHeaderBrandName()).trim() || 'Mein Betrieb';
  document.querySelectorAll('.brand-betriebs-name').forEach((el) => {
    el.textContent = brandName;
  });
  const headerTenant = document.getElementById('header-tenant-name');
  if (headerTenant) headerTenant.textContent = brandName;
  return brandName;
}

function applyBrandingCssVars(branding) {
  const root = document.documentElement;
  const setVar = (name, value) => {
    if (value) root.style.setProperty(name, value);
  };
  setVar('--primary-color', branding.primaryColor);
  setVar('--primary-color-hover', branding.primaryColorHover);
  setVar('--dark-header-bg', branding.darkHeaderBg);
  const bootBg = branding.darkHeaderBg || '#2b1810';
  setVar('--boot-bg', bootBg);
  setVar('--accent-alert', branding.accentAlert);
  const headerText = branding.textOnHeader || '#ffffff';
  setVar('--header-text', headerText);
  const isLightHeader = headerText.toLowerCase() === '#000000' || headerText.toLowerCase() === '#000';
  setVar('--header-text-muted', isLightHeader ? 'rgba(0, 0, 0, 0.62)' : 'rgba(255, 255, 255, 0.72)');
  setVar('--nav-text', isLightHeader ? 'rgba(0, 0, 0, 0.55)' : 'rgba(255, 255, 255, 0.65)');
  persistBootBrandColors(branding);
}

function applyBranding() {
  const branding = window.BRANDING || {};
  const appName = branding.appName || 'CharcuLogic';
  const betriebsName = applyHeaderBrandName(
    branding.betriebsName || resolveHeaderBrandName(),
  );
  const logoUrl = String(branding.logoUrl || branding.logo || '/icon-192.png').trim() || '/icon-192.png';

  applyBrandingCssVars(branding);
  persistBootBrandColors({ ...branding, betriebsName });

  document.querySelectorAll('.brand-app-name').forEach((el) => { el.textContent = appName; });
  document.querySelectorAll('.auth-lock-brand').forEach((el) => { el.textContent = appName; });
  document.querySelectorAll('.tenant-header-logo, .app-nav-brand-logo').forEach((el) => {
    if (el.getAttribute('src') !== logoUrl) el.setAttribute('src', logoUrl);
    el.setAttribute('alt', betriebsName ? `Logo ${betriebsName}` : '');
  });

  const authTagline = `Betriebs-Login · ${appName} lädt die Mandantendaten für dieses Gerät.`;
  document.querySelectorAll('.auth-lock-tagline').forEach((el) => { el.textContent = authTagline; });

  const titleEl = document.querySelector('title');
  const titleSuffix = titleEl?.dataset?.brandTitleSuffix ?? '';
  document.title = `${appName}${titleSuffix}`;

  const appleTitleMeta = document.querySelector('meta[name="apple-mobile-web-app-title"]');
  if (appleTitleMeta) appleTitleMeta.setAttribute('content', appName);

  const splashThemeColor = branding.darkHeaderBg || '#2b1810';
  document.querySelectorAll('meta[name="theme-color"]').forEach((themeMeta) => {
    themeMeta.setAttribute('content', splashThemeColor);
  });

  syncSidebarFacilityUserCard();
}
window.applyBranding = applyBranding;

window.applyModuleVisibility = applyModuleVisibility;

/**
 * Nav-Tabs verbergen, bis Cache oder Firestore `enabledModules` bekannt sind.
 * Verhindert FOUC „alle Module“ aus Branding-Defaults (StevesHof Soft-Launch).
 */
function hideModuleNavTabsPendingConfig() {
  document.querySelectorAll('#sidebar .nav-item[data-tab], #bottom-nav .nav-item[data-tab]').forEach((tab) => {
    tab.hidden = true;
    tab.style.display = 'none';
  });
  try {
    syncBottomNavTabLayout();
  } catch (_) { /* Layout optional beim frühen Boot */ }
}

/**
 * Cache-First Modul-Sichtbarkeit: lastEffectiveModules anwenden.
 * Ohne Cache: Tabs verborgen halten — kein Branding-Default in die Nav pushen
 * (sonst erscheinen kurz alle Soft-Launch-Module, bis Firestore greift).
 * Offline-Fallback auf Branding erst nach fehlgeschlagenem/leerem Firestore-Load.
 */
function bootCachedModuleVisibility() {
  const branding = window.BRANDING || { modules: {} };
  if (!window.BRANDING) window.BRANDING = branding;
  const cached = readCachedEffectiveModules();
  if (cached) {
    applyEffectiveModulesToBranding(cached, branding);
    window.__hofsyncModulesPending = false;
    applyModuleVisibility(branding);
    window.__hofsyncModulesVisibilityApplied = true;
    return;
  }
  // Kein Cache: Branding-Defaults NICHT publishen (würde lastEffectiveModules vergiften).
  window.__hofsyncModulesPending = true;
  window.__hofsyncModulesVisibilityApplied = false;
  hideModuleNavTabsPendingConfig();
}

/**
 * Nach Firestore-Update: Sichtbarkeit nur bei Abweichung neu setzen.
 * @returns {boolean} true wenn DOM aktualisiert wurde
 */
function applyModuleVisibilityIfChanged(branding = window.BRANDING || {}, options = {}) {
  const force = options.force === true;
  const firestoreSettings = options.firestoreSettings !== undefined
    ? options.firestoreSettings
    : (branding.enabledModules ? { enabledModules: branding.enabledModules } : null);
  const previous = readCachedEffectiveModules();
  const { effective } = publishEffectiveModules(branding, firestoreSettings);
  const changed = force || !effectiveModulesEqual(previous, effective);
  if (changed || !window.__hofsyncModulesVisibilityApplied || window.__hofsyncModulesPending) {
    window.__hofsyncModulesPending = false;
    applyModuleVisibility(branding);
    window.__hofsyncModulesVisibilityApplied = true;
    return true;
  }
  return false;
}

/**
 * Team-/Rollen-Kontext für PROD.-Tab (kueche): explizite role am Eintrag oder Gruppe „produktion“.
 * @param {string} employeeName
 * @returns {{ role?: string, name?: string }|null}
 */
function resolveActiveEmployeeKitchenRecord(employeeName) {
  const cleanName = String(employeeName || '').trim();
  if (!cleanName) return null;
  const needle = cleanName.toLowerCase();

  try {
    const groups = typeof getTeamGroups === 'function' ? getTeamGroups() : {};
    const produktionMembers = groups?.produktion?.members;
    if (Array.isArray(produktionMembers)
      && produktionMembers.some((member) => String(member || '').trim().toLowerCase() === needle)) {
      return { name: cleanName, role: 'produktion' };
    }
  } catch (_) { /* team-config optional beim Boot */ }

  try {
    const rawList = window.__tenantDefaultTeam;
    if (Array.isArray(rawList)) {
      const match = rawList.find((entry) => {
        if (!entry || typeof entry !== 'object') return false;
        const entryName = String(
          entry.name || entry.displayName || entry.employeeName || entry.label || '',
        ).trim().toLowerCase();
        return entryName === needle;
      });
      if (match && match.role) return { name: cleanName, role: String(match.role) };
    }
  } catch (_) { /* noop */ }

  return null;
}

/**
 * Effektive PROD./kitchen-Sichtbarkeit: Mandant + aktiver Mitarbeiter (RBAC).
 * Ohne berechtigten Mitarbeiter → sicher ausblenden (Timeout / Kaltstart).
 */
function resolveKitchenNavEnabled(branding = window.BRANDING || {}) {
  const tenantEnabled = isTenantModuleEnabled('kitchen', branding);
  const employeeName = readActiveEmployee() || readActiveEmployeeFromStorage();
  const authRole = String(getAuthContext()?.role || '').trim();
  return isKitchenModuleVisibleForSession(tenantEnabled, {
    employeeName,
    employeeRecord: resolveActiveEmployeeKitchenRecord(employeeName),
    authRole,
  });
}

/** Avery-Etiketten: Modul-Flag + gleiches RBAC wie PROD./Metzgerei. */
function resolveAveryLabelsNavEnabled(branding = window.BRANDING || {}) {
  const tenantEnabled = isTenantModuleEnabled('averyLabels', branding);
  const employeeName = readActiveEmployee() || readActiveEmployeeFromStorage();
  const authRole = String(getAuthContext()?.role || '').trim();
  return isKitchenModuleVisibleForSession(tenantEnabled, {
    employeeName,
    employeeRecord: resolveActiveEmployeeKitchenRecord(employeeName),
    authRole,
  });
}

/**
 * Modul-Flag für UI: Array enabledModules, Objekt modules/enabledModules, Branding-Fallback.
 * @param {string} moduleKey
 * @param {object} [branding]
 * @returns {boolean}
 */
function isModuleEnabledForUi(moduleKey, branding = window.BRANDING || {}) {
  const key = String(moduleKey || '').trim();
  if (!key) return false;

  const enabledModules = branding?.enabledModules;
  if (Array.isArray(enabledModules)) {
    if (enabledModules.includes(key)) return true;
    if (key === 'haccp' && enabledModules.includes('haccp')) return true;
  } else if (enabledModules && typeof enabledModules === 'object') {
    if (Object.prototype.hasOwnProperty.call(enabledModules, key)) {
      return enabledModules[key] === true;
    }
  }

  if (branding?.modules && typeof branding.modules === 'object'
    && Object.prototype.hasOwnProperty.call(branding.modules, key)) {
    return branding.modules[key] === true;
  }

  // Soft-Launch / Offline: TENANT_BRANDING[tenantId].modules
  try {
    const tenantId = String(
      branding?.tenantId
      || (typeof window.resolveEffectiveTenantId === 'function' ? window.resolveEffectiveTenantId() : '')
      || '',
    ).trim();
    const index = window.TENANT_BRANDING_INDEX || {};
    const normalized = tenantId.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const tenantMods = index[normalized]?.modules || window.TENANT_BRANDING?.[normalized]?.modules;
    if (tenantMods && typeof tenantMods === 'object' && Object.prototype.hasOwnProperty.call(tenantMods, key)) {
      return tenantMods[key] === true;
    }
  } catch (_) { /* noop */ }

  return isTenantModuleEnabled(key, branding);
}

function applyModuleVisibility(branding = window.BRANDING || {}) {
  // Solange weder Cache noch Firestore-Module bekannt: Nav nicht mit Branding-Defaults aufblasen.
  if (window.__hofsyncModulesPending === true) {
    const hasFirestoreModules = branding.enabledModules
      && typeof branding.enabledModules === 'object'
      && Object.keys(branding.enabledModules).length > 0;
    const cached = readCachedEffectiveModules();
    if (!hasFirestoreModules && !cached) {
      hideModuleNavTabsPendingConfig();
      return;
    }
    window.__hofsyncModulesPending = false;
  }
  const modules = branding.modules || {};
  const kitchenEnabled = resolveKitchenNavEnabled(branding);
  const averyEnabled = resolveAveryLabelsNavEnabled(branding);
  // Desktop-Sidebar (#sidebar) enthält #bottom-nav (display:contents) — ein .nav-item-Satz für beide Layouts.
  const tabModuleMap = {
    teamboard: isModuleEnabledForUi('start', branding) || isTenantModuleEnabled('start', branding),
    team: isModuleEnabledForUi('team', branding),
    orders: isModuleEnabledForUi('orders', branding),
    mhd: isModuleEnabledForUi('mhd', branding) || isTenantModuleEnabled('mhd', branding),
    receiving: isModuleEnabledForUi('receiving', branding) || isTenantModuleEnabled('receiving', branding),
    chargenDoku: hasModule('chargenDoku', branding),
    kitchen: kitchenEnabled,
    avery: averyEnabled,
    haccp: isModuleEnabledForUi('haccp', branding),
    knowledge: isModuleEnabledForUi('knowledge', branding) || isTenantModuleEnabled('knowledge', branding),
    cuts: modules.cutGlossary === true,
    batches: isModuleEnabledForUi('buero', branding) || isTenantModuleEnabled('buero', branding),
  };
  // Query über #sidebar und #bottom-nav (Sidebar hostet Bottom-Nav → ein Element pro Tab).
  const seenNavItems = new Set();
  document.querySelectorAll('#sidebar .nav-item[data-tab], #bottom-nav .nav-item[data-tab]').forEach((tab) => {
    if (seenNavItems.has(tab)) return;
    seenNavItems.add(tab);
    const tabId = tab.getAttribute('data-tab');
    if (tabId === 'batches') {
      const showOffice = isOfficeUser() && tabModuleMap.batches === true;
      tab.hidden = !showOffice;
      tab.style.display = showOffice ? '' : 'none';
      return;
    }
    if (ADMIN_HEADER_ONLY_TAB_IDS.has(tabId)) {
      tab.hidden = true;
      tab.style.display = 'none';
      return;
    }
    const enabled = tabModuleMap[tabId] === true;
    tab.hidden = !enabled;
    tab.style.display = enabled ? '' : 'none';
  });

  const kitchenPage = document.getElementById('page-kitchen');
  if (kitchenPage) {
    kitchenPage.hidden = !kitchenEnabled;
    if (!kitchenEnabled) {
      kitchenPage.classList.remove('active');
      kitchenPage.style.display = 'none';
    }
  }

  const averyPage = document.getElementById('page-avery');
  if (averyPage) {
    averyPage.hidden = !averyEnabled;
    if (!averyEnabled) {
      averyPage.classList.remove('active');
      averyPage.style.display = 'none';
    }
  }

  if (typeof applyReceivingMetzgereiVisibility === 'function') {
    applyReceivingMetzgereiVisibility(branding);
  }

  syncBottomNavTabLayout();
  try {
    syncAdminHeaderDropdown(branding);
  } catch (err) {
    console.warn('[CharcuLogic Admin] Admin-Dropdown nach Modul-Sichtbarkeit fehlgeschlagen:', err);
    hideAdminHeaderDropdown();
  }

  const rezeptAuditEnabled = modules.rezeptAudit !== false;
  const auditCard = document.getElementById('recipe-cloud-audit-card');
  if (auditCard) {
    auditCard.hidden = !rezeptAuditEnabled;
    auditCard.style.display = rezeptAuditEnabled ? '' : 'none';
  }
}

function isNavTabElementVisible(tabId) {
  const tab = document.querySelector(`.nav-item[data-tab="${tabId}"]`);
  return Boolean(tab && !tab.hidden && tab.style.display !== 'none');
}

function isTabAllowedByModules(tabId, branding = window.BRANDING || {}) {
  const moduleKey = TAB_ID_TO_MODULE_KEY[tabId];
  if (!moduleKey) return false;
  if (tabId === 'kitchen' || moduleKey === 'kitchen') {
    return resolveKitchenNavEnabled(branding);
  }
  if (tabId === 'avery' || moduleKey === 'averyLabels') {
    return resolveAveryLabelsNavEnabled(branding);
  }
  if (tabId === 'haccp' || moduleKey === 'haccp') {
    return isModuleEnabledForUi('haccp', branding);
  }
  return isTenantModuleEnabled(moduleKey, branding);
}

/** Alias laut Anforderung — Array/Objekt/Branding-Fallback. */
function isModuleEnabled(moduleKey, branding = window.BRANDING || {}) {
  return isModuleEnabledForUi(moduleKey, branding);
}
window.isModuleEnabled = isModuleEnabled;
window.isModuleEnabledForUi = isModuleEnabledForUi;

/** Erster sichtbarer Bottom-Nav-Tab; sonst erstes freigeschaltetes Modul. */
function resolveDefaultBottomNavTab(branding = window.BRANDING || {}) {
  for (const tabId of BOTTOM_NAV_TAB_PRIORITY) {
    if (isNavTabElementVisible(tabId)) return tabId;
  }
  for (const tabId of BOTTOM_NAV_TAB_PRIORITY) {
    if (isTabAllowedByModules(tabId, branding)) return tabId;
  }
  return 'chargenDoku';
}

function isActiveTabAllowed(tabId, branding = window.BRANDING || {}) {
  const current = tabId || AppState?.activeTab;
  if (!current) return false;
  if (ADMIN_HEADER_ONLY_TAB_IDS.has(current)) {
    return isTabAllowedByModules(current, branding);
  }
  // Bewusst über ⚙️ geöffnetes Admin-Modul (Büro) auch am Smartphone erlauben.
  if (isDesktopOnlyNavTab(current) && isAdminHeaderModuleActive()) {
    return isTabAllowedByModules(current === 'buero' ? 'batches' : current, branding);
  }
  if (isMobileNavViewport() && isDesktopOnlyNavTab(current) && !isAdminHeaderModuleActive()) {
    return false;
  }
  if (!BOTTOM_NAV_TAB_IDS.has(current)) return false;
  return isNavTabElementVisible(current) && isTabAllowedByModules(current, branding);
}

/**
 * Am Smartphone: versehentlich aktiver Desktop-Tab (z. B. Büro) → MHD.
 * Bewusst über Header geöffnete Admin-Module bleiben erhalten.
 */
function resolveMobileOpsFallbackTab(branding = window.BRANDING || {}) {
  if (isNavTabElementVisible(MOBILE_OPS_DEFAULT_TAB) && isTabAllowedByModules(MOBILE_OPS_DEFAULT_TAB, branding)) {
    return MOBILE_OPS_DEFAULT_TAB;
  }
  if (isTabAllowedByModules(MOBILE_OPS_DEFAULT_TAB, branding)) return MOBILE_OPS_DEFAULT_TAB;
  return resolveDefaultBottomNavTab(branding);
}

/**
 * Route-Guard: liegt der aktuelle Tab außerhalb der freigeschalteten Module,
 * auf den ersten erlaubten Bottom-Nav-Tab umleiten.
 * Kein automatischer Tab-Wechsel solange der aktuelle Tab erlaubt ist.
 *
 * `force: true` nur für bewussten Start-Tab (showPreferredStartTab / showInitialTab).
 * Soft-Lock und Mitarbeiterwechsel müssen OHNE force prüfen — sonst springt
 * z. B. Neu/Wareneingang inkl. Kamerascan still auf MHD.
 */
function ensureActiveTabAllowed({ force = false } = {}) {
  if (typeof isDevDashboardRoute === 'function' && isDevDashboardRoute()) {
    return getCurrentActiveTabId();
  }
  const current = getCurrentActiveTabId();
  if (!force && isActiveTabAllowed(current)) return current;

  const mobileDesktopFallback = isMobileNavViewport()
    && isDesktopOnlyNavTab(current)
    && !isAdminHeaderModuleActive();
  const next = mobileDesktopFallback
    ? resolveMobileOpsFallbackTab()
    : resolveDefaultBottomNavTab();
  if (!next) return current;

  if (typeof window.showTab === 'function') {
    window.showTab(next);
  } else {
    window.fallbackShowTab?.(next);
    setCurrentActiveTabId(next);
  }
  return next;
}

function showPreferredStartTab() {
  return ensureActiveTabAllowed({ force: true });
}

/** Deep-Link: #thekenbuch / #thekenklade → Herkunft-Tab, Buchansicht. */
function resolveChargenDokuPanelFromHash(hash = window.location.hash) {
  const clean = String(hash || '').replace(/^#/, '').trim().toLowerCase();
  if (!clean) return '';
  if (
    clean === 'thekenbuch'
    || clean === 'thekenklade'
    || clean === 'chargen-book'
    || clean === 'herkunft-book'
  ) {
    return 'book';
  }
  if (clean === 'herkunft' || clean === 'chargen-doku' || clean === 'chargendoku') {
    return 'capture';
  }
  return '';
}

function applyChargenDokuDeepLink() {
  const panel = resolveChargenDokuPanelFromHash();
  if (!panel) return false;
  const opened = showTab('chargenDoku');
  window.setTimeout(() => {
    if (panel === 'book') activateThekenbuchPanel();
    else activateChargenDokuTab({ panel: 'capture' });
  }, 0);
  return opened;
}

/** Deep-Links: Theken-Auskunft (Mehr) sowie Büro/Retter-Box (Admin). */
function resolveAdminModuleFromHash(hash = window.location.hash) {
  const clean = String(hash || '').replace(/^#/, '').trim().toLowerCase();
  if (!clean) return '';
  if (clean === 'retter-box' || clean === 'retterbox' || clean === 'retter') return 'retterbox';
  if (
    clean === 'theken-auskunft'
    || clean === 'thekenauskunft'
    || clean === 'wissen'
    || clean === 'knowledge'
  ) {
    return 'knowledge';
  }
  if (clean === 'buero' || clean === 'büro' || clean === 'office' || clean === 'chargen-archiv') {
    return 'buero';
  }
  return '';
}

function applyAdminModuleDeepLink() {
  const moduleKey = resolveAdminModuleFromHash();
  if (!moduleKey) return false;
  // Auskunft ist Alltag unter Mehr — kein Office-Gate über openAdminDropdownModule.
  if (moduleKey === 'knowledge') {
    return showTab('knowledge');
  }
  void openAdminDropdownModule(moduleKey);
  return true;
}

/** Genau einmal nach Auth: initialen Tab setzen. Daten-Loader dürfen das nicht aufrufen. */
let __initialTabShown = false;
function showInitialTab() {
  if (__initialTabShown) return getCurrentActiveTabId();
  __initialTabShown = true;
  if (applyChargenDokuDeepLink()) return 'chargenDoku';
  if (applyAdminModuleDeepLink()) {
    return resolveAdminModuleFromHash() === 'knowledge' ? 'knowledge' : 'batches';
  }
  return showPreferredStartTab();
}

if (typeof window !== 'undefined' && !window.__hofsyncChargenHashBound) {
  window.__hofsyncChargenHashBound = true;
  window.addEventListener('hashchange', () => {
    if (resolveChargenDokuPanelFromHash()) applyChargenDokuDeepLink();
    else if (resolveAdminModuleFromHash()) applyAdminModuleDeepLink();
  });
}

window.resolveDefaultBottomNavTab = resolveDefaultBottomNavTab;
window.ensureActiveTabAllowed = ensureActiveTabAllowed;
window.showPreferredStartTab = showPreferredStartTab;
window.showInitialTab = showInitialTab;

/**
 * Session-Zugriff Tenant ∩ Rolle ∩ Nutzer → erlaubte Tab-IDs.
 * @param {object|null|undefined} authSession
 * @returns {Set<string>}
 */
function resolveSessionAllowedTabs(authSession) {
  const branding = window.BRANDING || {};
  const role = normalizeTenantRoleForModules(
    authSession?.role
      || (authSession?.isHelper || isHelperUser() ? 'helper' : '')
      || (isOfficeUser(authSession) ? 'admin' : 'employee'),
  );
  return new Set(resolveTabsForClaimRole(role, {
    tenantModules: {
      ...(branding.modules || {}),
      ...(branding.enabledModules || {}),
    },
    roleModuleDefaults: window.__hofsyncRoleModuleDefaults || null,
    allowedModules: authSession?.profile?.allowedModules
      || authSession?.claims?.allowedModules
      || null,
  }));
}

/** @deprecated Prefer resolveSessionAllowedTabs — kept for older call sites. */
function resolveFirebaseEmployeeAllowedTabs(authSession) {
  return resolveSessionAllowedTabs(authSession);
}

/**
 * Lädt Rollen-Modul-Defaults aus settings/role_modules (Tenant-Admin).
 * @param {FirebaseFirestore|null|undefined} db
 * @param {string} tenantId
 * @returns {Promise<Record<string, Record<string, boolean>>>}
 */
async function loadRoleModuleDefaults(db, tenantId) {
  const fallback = normalizeRoleModuleDefaults(null);
  if (!db || !tenantId) {
    window.__hofsyncRoleModuleDefaults = fallback;
    return fallback;
  }
  try {
    const docRef = db.collection('tenants').doc(tenantId).collection('settings').doc('role_modules');
    const snap = await docRef.get();
    const data = snap.exists ? (snap.data() || {}) : {};
    const { patched, changed } = stripLegacyKnowledgeDenials(data);
    const normalized = normalizeRoleModuleDefaults(patched);
    window.__hofsyncRoleModuleDefaults = normalized;
    // Self-Heal: Legacy employee/admin knowledge:false aus Firestore entfernen.
    if (snap.exists && changed) {
      const stamp = typeof firebase !== 'undefined' && firebase.firestore?.FieldValue?.serverTimestamp
        ? firebase.firestore.FieldValue.serverTimestamp()
        : new Date().toISOString();
      // Vollständiges Set (kein merge): merge + knowledgeSanitized*-Felder knickte
      // Rules-hasOnly und blockierte danach jedes Speichern als Betriebs-Admin.
      docRef.set({
        admin: normalized.admin,
        employee: normalized.employee,
        helper: normalized.helper,
        tenantId,
        updatedAt: stamp,
        updatedBy: 'client-load',
        knowledgeSanitizedAt: stamp,
        knowledgeSanitizedBy: 'client-load',
      }).catch((err) => {
        console.warn('[CharcuLogic] role_modules knowledge-Sanitize fehlgeschlagen:', err);
      });
    }
    return normalized;
  } catch (err) {
    console.warn('[CharcuLogic] role_modules konnten nicht geladen werden:', err);
    window.__hofsyncRoleModuleDefaults = fallback;
    return fallback;
  }
}

window.loadRoleModuleDefaults = loadRoleModuleDefaults;
window.resolveSessionAllowedTabs = resolveSessionAllowedTabs;

function applyRoleBasedUi(authSession) {
  const isHelper = authSession?.isHelper || isHelperUser();
  const isOffice = isOfficeUser(authSession);
  const firebaseRoleAuth = isFirebaseRoleAuth(window.BRANDING || {});
  document.documentElement.dataset.userRole = authSession?.role || 'user';
  document.body.classList.toggle('role-helper', isHelper);
  document.body.classList.toggle('role-office', isOffice);
  document.body.classList.toggle('role-employee', !isHelper && !isOffice && authSession?.role === 'employee');
  document.body.classList.toggle('role-firebase-auth', firebaseRoleAuth);
  document.body.classList.toggle('role-admin', authSession?.role === 'admin');
  syncAdminNavZone(authSession);
  bindTenantAdminNavGuard();

  // Zuerst Modul-Sichtbarkeit — verhindert Zwischenframe mit allen Tabs.
  applyModuleVisibility(window.BRANDING || {});

  const sessionTabs = resolveSessionAllowedTabs(authSession);
  const haccpModuleOn = isModuleEnabledForUi('haccp', window.BRANDING || {})
    && sessionTabs.has('haccp');

  document.querySelectorAll('.nav-item[data-tab]').forEach((tab) => {
    if (tab.hidden || tab.style.display === 'none') return;
    const tabId = tab.getAttribute('data-tab');
    if (tabId === 'batches') {
      // Büro-Tab: Tenant + Rolle/Nutzer + Office-Login (bestehende Regel in applyModuleVisibility).
      if (!sessionTabs.has('batches')) {
        tab.style.display = 'none';
        tab.hidden = true;
      }
      return;
    }
    if (tabId === 'haccp') {
      tab.style.display = haccpModuleOn ? '' : 'none';
      tab.hidden = !haccpModuleOn;
      return;
    }
    if (!BOTTOM_NAV_TAB_IDS.has(tabId)) {
      tab.style.display = 'none';
      return;
    }
    if (!sessionTabs.has(tabId)) {
      tab.style.display = 'none';
      tab.hidden = true;
    }
  });

  if (firebaseRoleAuth) {
    const teamLoginCard = document.getElementById('team-login-card');
    if (teamLoginCard) teamLoginCard.hidden = true;
  }

  ['btn-master-data', 'office-tools-panel'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = !isOffice;
  });

  const saveMhdBar = document.getElementById('mhd-sticky-save-bar');
  if (saveMhdBar) saveMhdBar.hidden = isHelper;

  const teamHub = document.getElementById('page-team');
  if (teamHub) teamHub.classList.toggle('role-helper-hidden', isHelper);

  applyProfileCapabilityTabFilter();
  applyProfileKitchenRestrictions();
  syncBottomNavTabLayout();
  ensureActiveTabAllowed();
  try {
    if (hasAuthenticatedTenantContext(authSession)) {
      syncAdminHeaderDropdown(window.BRANDING || {});
    } else {
      hideAdminHeaderDropdown();
    }
  } catch (err) {
    console.warn('[CharcuLogic Admin] Admin-Dropdown während Rollen-UI fehlgeschlagen:', err);
    hideAdminHeaderDropdown();
  }
  refreshWrsMeatPriceAdminButton();
  updateMhdAdminSearchVisibility(isOffice);
  updateOfficeAccessLock();
  syncRecipeAdminFormVisibility();
  window.syncFastOnboardingVisibility?.();
}

function setOfficeLoginError(message = '') {
  const errorEl = document.getElementById('office-login-error');
  if (!errorEl) return;
  const text = String(message || '').trim();
  errorEl.textContent = text;
  errorEl.hidden = !text;
}

function updateOfficeAccessLock() {
  const lock = document.getElementById('office-access-lock');
  const content = document.getElementById('office-access-content');
  const onBatchesTab = AppState.activeTab === 'batches';
  const showLock = onBatchesTab && !isOfficeUser() && !isHelperUser();

  if (lock) {
    lock.hidden = !showLock;
    lock.classList.toggle('hidden', !showLock);
    lock.setAttribute('aria-hidden', showLock ? 'false' : 'true');
  }
  if (content) {
    content.hidden = showLock;
    content.setAttribute('aria-hidden', showLock ? 'true' : 'false');
  }
  if (!showLock) setOfficeLoginError('');
}

function bindOfficeAccessLock() {
  const form = document.getElementById('office-login-form');
  const backBtn = document.getElementById('office-lock-back-btn');
  if (form && form.dataset.officeLockBound !== '1') {
    form.dataset.officeLockBound = '1';
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      setOfficeLoginError('');
      const email = document.getElementById('office-login-email')?.value.trim();
      const password = document.getElementById('office-login-password')?.value || '';
      const submitBtn = form.querySelector('.office-access-lock-submit');
      if (submitBtn) submitBtn.disabled = true;
      try {
        await loginTenant(email, password);
        const ctx = getAuthContext();
        if (!isOfficeUser(ctx)) {
          setOfficeLoginError('Dieses Konto hat keinen Büro-Zugang. Bitte Admin-Zugangsdaten verwenden.');
          return;
        }
        applyRoleBasedUi(ctx);
        refreshTeamboardAdminPanel();
        refreshAdminTeamConfigPanel();
        activateBatchesTab();
        window.showToast?.('Büro-Bereich freigeschaltet.', 'success');
        form.reset();
      } catch (err) {
        console.warn('[CharcuLogic Büro] Admin-Anmeldung fehlgeschlagen:', err);
        const code = String(err?.code || '');
        if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) {
          setOfficeLoginError('Anmeldung fehlgeschlagen. E-Mail oder Passwort prüfen.');
        } else {
          setOfficeLoginError('Anmeldung fehlgeschlagen. Bitte Zugangsdaten prüfen.');
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }
  if (backBtn && backBtn.dataset.officeLockBound !== '1') {
    backBtn.dataset.officeLockBound = '1';
    backBtn.addEventListener('click', () => {
      setOfficeLoginError('');
      document.getElementById('tab-mhd')?.click();
    });
  }
}

// --- LADEN-DARSTELLUNG (nur Tag-Modus) ---
// Eine feste, kontrastreiche Darstellung fürs Laden-iPhone – kein Nacht-Umschalter mehr.
(function initTheme() {
  const THEME_KEY = 'charculogic.theme';
  const THEME_KEY_ALT = 'charculogic_theme';
  const applyLadenTheme = () => {
    document.documentElement.setAttribute('data-theme', 'light');
    document.documentElement.style.colorScheme = 'light';
    try {
      localStorage.setItem(THEME_KEY, 'light');
      localStorage.setItem(THEME_KEY_ALT, 'light');
    } catch (_) { /* private mode / blocked storage */ }
  };
  applyLadenTheme();

  const btn = document.getElementById('btn-theme-toggle');
  if (btn) {
    btn.hidden = true;
    btn.setAttribute('aria-hidden', 'true');
    btn.style.display = 'none';
  }
  const headerTheme = document.getElementById('header-tools-theme');
  if (headerTheme) {
    headerTheme.hidden = true;
    headerTheme.setAttribute('aria-hidden', 'true');
    headerTheme.style.display = 'none';
  }
})();

// ============================================================================
// FIREBASE / FIRESTORE (White-Label Mandanten-Architektur)
// ============================================================================

const appsScriptWebAppUrl = 'https://script.google.com/macros/s/AKfycbzzSzR4isL2meZGxsA5tMJ7ShPko47T6I7n_izcAWQ3FgIdajKaMUE2Nw_H9fu9H3RI/exec';


const firebaseConfig = resolveFirebaseConfig();

let db = null;
let firebaseReady = false;
let firebaseConfigToastAllowed = false;
let firebasePersistencePromise = Promise.resolve();

function isPrematureFirebaseConfigToast(message) {
  if (firebaseConfigToastAllowed) return false;
  return /firebase nicht konfiguriert/i.test(String(message || ''));
}

function isFirebaseConfigGraceOpen() {
  return !firebaseConfigToastAllowed;
}

function showStartupLoading(visible) {
  const existing = document.getElementById('startup-firebase-loading');
  try {
    window.setAuthLockBootStatus?.(visible ? 'Betriebsdaten werden geladen…' : '');
  } catch (_) { /* noop */ }
  if (!visible) {
    existing?.remove();
    return;
  }
  if (existing) return;
  const el = document.createElement('div');
  el.id = 'startup-firebase-loading';
  el.className = 'startup-firebase-loading';
  el.setAttribute('role', 'status');
  el.textContent = 'Betriebsdaten werden geladen…';
  document.body.appendChild(el);
}

function waitForAuthBootstrap(timeoutMs = FIREBASE_BOOT_GRACE_MS) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    try {
      const authApp = window.firebaseApp || (firebase.apps?.length ? firebase.app() : null);
      const auth = authApp && typeof authApp.auth === 'function'
        ? authApp.auth()
        : (authApp && typeof firebase.auth === 'function' ? firebase.auth(authApp) : null);
      if (!auth) {
        clearTimeout(timer);
        finish();
        return;
      }
      const unsubscribe = auth.onAuthStateChanged(() => {
        unsubscribe();
        clearTimeout(timer);
        finish();
      });
    } catch {
      clearTimeout(timer);
      finish();
    }
  });
}

window.isFirebaseConfigGraceOpen = isFirebaseConfigGraceOpen;

initSyncEngine({
  getDatabase: () => db,
  isFirebaseReady: () => firebaseReady,
  getFirebase: () => firebase,
  getTenantId: () => getGlobalTenantId() || getTenantId(),
  appsScriptWebAppUrl,
  showHUD,
});

function isFirebaseConfigValid(config) {
  if (!config || typeof config !== 'object') return false;
  const requiredKeys = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'];
  const placeholderPatterns = [/^YOUR_/i, /^\.\.\.$/, /^$/, /^undefined$/i, /^null$/i];
  return requiredKeys.every((key) => {
    const value = config[key];
    if (typeof value !== 'string') {
      console.error(`[CharcuLogic Firebase] Config-Feld "${key}" fehlt oder ist kein String.`);
      return false;
    }
    if (placeholderPatterns.some((pattern) => pattern.test(value.trim()))) {
      console.error(`[CharcuLogic Firebase] Config-Feld "${key}" enthält noch Platzhalter-Wert: "${value}"`);
      return false;
    }
    return true;
  });
}

async function handleAuthUrlResetIfRequested() {
  const params = new URLSearchParams(window.location.search);
  const shouldLogout = params.get('logout') === 'true';
  const shouldReset = params.get('reset') === 'true';
  if (!shouldLogout && !shouldReset) return false;

  console.warn('[CharcuLogic Auth] URL-Reset ausgelöst — Auth-Daten werden bereinigt.', {
    logout: shouldLogout,
    reset: shouldReset,
  });
  activateAuthLoopBreaker();
  clearAllAuthLocalStorage();
  await awaitFirebaseAuthSignOut({ clearPersistence: shouldReset });

  const cleanUrl = `${window.location.origin}${window.location.pathname}${window.location.hash || ''}`;
  window.location.replace(cleanUrl);
  return true;
}

async function initFirebase() {
  if (firebaseReady && db) return true;
  if (typeof firebase === 'undefined') {
    console.error('[CharcuLogic Firebase] Firebase SDK nicht geladen. Prüfe die Script-Tags in index.html.');
    return false;
  }
  if (!isFirebaseConfigValid(toFirebaseSdkConfig(firebaseConfig))) {
    console.error('[CharcuLogic Firebase] Ungültige firebaseConfig – bitte echte Projekt-Credentials eintragen.');
    return false;
  }
  try {
    const app = ensureFirebaseApp(firebase);
    assertFirebaseProjectIsolation(firebase);
    // TEMP: Emulatoren deaktiviert — localhost spricht Live-Staging (Auth/Firestore).
    // if (shouldUseFirebaseEmulators()) {
    //   attachLocalFirebaseEmulators(firebase);
    // }
    const cacheMode = await ensureFirestorePersistentCache(app, firebase);
    db = typeof app.firestore === 'function' ? app.firestore() : firebase.firestore(app);
    initTenantDb(db);
    if (typeof app.auth === 'function') {
      app.auth();
    } else if (typeof firebase.auth === 'function') {
      firebase.auth(app);
    }
    getRegionalFunctions(firebase, FUNCTIONS_REGION);
    console.log(`[CharcuLogic Functions] Region ${FUNCTIONS_REGION} · Base-URL: ${resolveFunctionsBaseUrl()}`);
    if (cacheMode === 'persistentLocalCache') {
      firebasePersistencePromise = Promise.resolve();
    } else {
      firebasePersistencePromise = Promise.race([
        db.enablePersistence().catch((err) => {
          console.warn('Firestore Persistence Error:', err?.code || err);
        }),
        new Promise((resolve) => setTimeout(resolve, FIREBASE_BOOT_GRACE_MS)),
      ]);
    }
    firebaseReady = true;
    const modeLabel = areLocalFirebaseEmulatorsAttached() ? 'Emulator' : 'Cloud';
    console.log(
      `[CharcuLogic Firebase] Verbunden mit Projekt "${firebaseConfig.projectId}" `
      + `(${resolveFirebaseProjectKey()}, ${modeLabel}).`,
    );
    return true;
  } catch (err) {
    console.error('[CharcuLogic Firebase] Initialisierung fehlgeschlagen:', err);
    db = null;
    firebaseReady = false;
    return false;
  }
}

async function bootstrapFirebaseCore() {
  const loadingTimer = setTimeout(() => showStartupLoading(true), 350);
  const started = Date.now();
  let ok = false;
  try {
    ok = await initFirebase();
    if (ok) {
      await Promise.race([
        Promise.all([
          firebasePersistencePromise,
          waitForAuthBootstrap(FIREBASE_BOOT_GRACE_MS),
        ]),
        new Promise((resolve) => setTimeout(resolve, FIREBASE_BOOT_GRACE_MS)),
      ]);
    } else {
      const remaining = Math.max(0, FIREBASE_BOOT_GRACE_MS - (Date.now() - started));
      await new Promise((resolve) => setTimeout(resolve, remaining));
      ok = await initFirebase();
    }
  } finally {
    clearTimeout(loadingTimer);
    showStartupLoading(false);
    firebaseConfigToastAllowed = true;
    window.dispatchEvent(new CustomEvent('charculogic:firebase-boot-settled'));
  }
  if (!ok) {
    showToast('Firebase nicht konfiguriert – bitte Verbindung prüfen.', 'error');
    throw new Error('Firebase-Core konnte nicht initialisiert werden.');
  }
  return true;
}

const firebaseCoreReadyPromise = Promise.resolve().then(() => bootstrapFirebaseCore());
window.firebaseCoreReadyPromise = firebaseCoreReadyPromise;
registerFirebaseCoreReady(firebaseCoreReadyPromise);

async function waitForFirebaseCore() {
  await firebaseCoreReadyPromise;
}







// State-Management für den Web-Prototypen
const AppState = {
  activeTab: 'mhd',
  wetHandsMode: false,
};

/** Router-State: einziger aktiver Tab — nur User-Nav oder showInitialTab setzen ihn. */
function getCurrentActiveTabId() {
  return AppState.activeTab;
}

function setCurrentActiveTabId(tabId) {
  const next = String(tabId || '').trim();
  if (!next) return getCurrentActiveTabId();
  AppState.activeTab = next;
  return next;
}

Object.defineProperty(window, 'currentActiveTabId', {
  configurable: true,
  enumerable: true,
  get() {
    return getCurrentActiveTabId();
  },
  set(value) {
    setCurrentActiveTabId(value);
  },
});

const wrsState = {
  engine: null,
  initialized: false,
  baseData: null,
  fleischpreiseUnsubscribe: null,
  priceSource: 'fallback',
};

const wrsMeatPriceState = {
  inFlight: false,
  bound: false,
};

function canAdminTriggerMeatPrices() {
  const ctx = getAuthContext();
  return ctx?.role === 'admin';
}

function refreshWrsMeatPriceAdminButton() {
  const btn = document.getElementById('wrs-meat-price-update-btn');
  if (!btn) return;
  btn.style.display = canAdminTriggerMeatPrices() ? 'inline-block' : 'none';
}

function setWrsMeatPriceButtonLoading(loading) {
  const btn = document.getElementById('wrs-meat-price-update-btn');
  if (!btn) return;

  wrsMeatPriceState.inFlight = loading;
  btn.disabled = loading;
  btn.classList.toggle('is-loading', loading);

  const label = btn.querySelector('.wrs-meat-price-update-label');
  if (!label) return;

  if (!btn.dataset.defaultLabel) {
    btn.dataset.defaultLabel = label.textContent.trim();
  }
  label.textContent = loading ? 'Lädt Preise...' : btn.dataset.defaultLabel;
}

function formatMeatPriceRunError(error) {
  return logAndMapOperatorError(error, 'meat-prices');
}

async function callTriggerManualMeatPriceRun() {
  if (!firebaseReady || typeof firebase === 'undefined') {
    throw new Error('Firebase ist nicht bereit.');
  }
  if (typeof firebase.functions !== 'function') {
    throw new Error('Firebase Functions SDK nicht geladen.');
  }

  await waitForAppCheckReady();
  const callable = createHttpsCallable('triggerManualMeatPriceRun', { timeout: 120000 }, firebase, FUNCTIONS_REGION);
  const result = await callable({});
  return result?.data;
}

function bindWrsMeatPriceUpdateButton() {
  const btn = document.getElementById('wrs-meat-price-update-btn');
  if (!btn || wrsMeatPriceState.bound) return;
  wrsMeatPriceState.bound = true;

  btn.addEventListener('click', async () => {
    if (wrsMeatPriceState.inFlight) return;
    if (!canAdminTriggerMeatPrices()) {
      showToast('Nur Admins dürfen Fleischpreise manuell aktualisieren.', 'error');
      return;
    }

    const confirmed = confirm(
      'Möchtest du die Marktpreise für Fleisch wirklich JETZT live abfragen und die aktuellen Wochenwerte überschreiben?',
    );
    if (!confirmed) return;

    playClickSound(700, 0.04, 0.1);
    setWrsMeatPriceButtonLoading(true);
    setWrsStatus('Preise…', 'ok');

    try {
      await callTriggerManualMeatPriceRun();
      showToast('Marktpreise erfolgreich aktualisiert!', 'success');
      subscribeFleischpreise();
      setWrsStatus('Bereit', 'ok');
    } catch (err) {
      console.error('[CharcuLogic WRS] Fleischpreis-Lauf fehlgeschlagen:', err);
      showToast(formatMeatPriceRunError(err), 'error');
      setWrsStatus('Fehler', 'error');
    } finally {
      setWrsMeatPriceButtonLoading(false);
    }
  });
}

async function loadWrsFallbackData() {
  const response = await fetch('/data/beffe_data.json', { cache: 'no-store' });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json();
}

function resolveFleischpreiseTenantId() {
  return getGlobalTenantId() || getTenantId();
}

function applyFleischpreiseSnapshot(snapshot, sourceLabel = 'cloud') {
  if (!wrsState.engine) return false;
  const docs = snapshot.docs.map((docSnap) => ({
    id: docSnap.id,
    data: docSnap.data(),
  }));
  const latest = pickLatestFleischpreiseDoc(docs);
  const prices = latest?.data?.prices || latest?.data?.preise;
  if (!Array.isArray(prices) || prices.length === 0) return false;

  wrsState.engine.applyLiveMeatPrices(prices, {
    docId: latest.id,
    kw: latest.data?.kw || latest.id,
    fetchedAt: latest.data?.fetchedAt,
    source: sourceLabel,
  });
  wrsState.priceSource = sourceLabel;
  setWrsStatus(`KW ${latest.data?.kw || latest.id}`, 'ok');
  calculateAndRenderWrs();
  return true;
}

function subscribeFleischpreise() {
  void (async () => {
    try {
      await waitForFirebaseCore();
    } catch (err) {
      console.warn('[CharcuLogic WRS] Firebase-Core nicht bereit — Fleischpreise-Listener übersprungen:', err);
      return;
    }
    if (!firebaseReady || !db) return;
    const tenantId = resolveFleischpreiseTenantId();
    if (!tenantId) return;

    wrsState.fleischpreiseUnsubscribe?.();
    wrsState.fleischpreiseUnsubscribe = null;

    let collectionRef;
    try {
      collectionRef = getTenantCollection('fleischpreise');
    } catch (err) {
      console.warn('[CharcuLogic WRS] Fleischpreise-Listener ohne Mandant:', err);
      return;
    }

    wrsState.fleischpreiseUnsubscribe = collectionRef.onSnapshot(
    (snapshot) => {
      if (snapshot.empty) return;
      applyFleischpreiseSnapshot(snapshot, `cloud:${tenantId}`);
    },
    (err) => {
      if (isFirestorePermissionDeniedError(err)) {
        void resetAuthStateOnPermissionDenied(err, 'subscribeFleischpreise');
        return;
      }
      console.warn(`[CharcuLogic WRS] Fleischpreise-Listener (${tenantId}) fehlgeschlagen:`, err);
      if (wrsState.priceSource === 'fallback') {
        setWrsStatus('Offline (Fallback)', 'error');
      }
    },
  );
  })();
}

function setWrsStatus(text, type = 'ok') {
  const status = document.getElementById('wrs-status-pill');
  if (!status) return;
  status.textContent = text;
  status.classList.toggle('is-error', type === 'error');
}

function setWrsWarning(warnings) {
  const warningBox = document.getElementById('wrs-warning-box');
  if (!warningBox) return;
  if (!warnings?.length) {
    warningBox.hidden = true;
    warningBox.textContent = '';
    return;
  }
  warningBox.hidden = false;
  warningBox.textContent = warnings.join(' ');
}

function renderWrsMetrics(result) {
  const totals = result?.totals || {};
  const beffeImFe = totals.beffeImFeProzent;
  const vk = totals.vkProKg;
  const values = {
    'wrs-total-cost': `${formatNumber(totals.totalCost)} EUR`,
    'wrs-cost-per-kg': totals.costPerKgFinished == null
      ? '–'
      : `${formatNumber(totals.costPerKgFinished)} EUR`,
    'wrs-beffe-percent': `${formatNumber(totals.beffeProzent)} %`,
    'wrs-beffe-im-fe-percent': beffeImFe == null ? '–' : `${formatNumber(beffeImFe)} %`,
    'wrs-vk-per-kg': vk == null ? '–' : `${formatNumber(vk)} EUR`,
    'wrs-fat-percent': `${formatNumber(totals.fettProzent)} %`,
    'wrs-water-percent': `${formatNumber(totals.wasserProzent)} %`,
  };

  Object.entries(values).forEach(([id, value]) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  });
}

function renderWrsPacklist(result) {
  const body = document.getElementById('wrs-packlist-body');
  if (!body) return;
  body.innerHTML = '';

  result.ingredients.forEach((ingredient) => {
    const row = document.createElement('tr');
    const material = document.createElement('td');
    const kg = document.createElement('td');
    const gram = document.createElement('td');
    const cost = document.createElement('td');

    material.textContent = ingredient.material;
    kg.textContent = formatNumber(ingredient.amountKg, 3);
    gram.textContent = formatNumber(ingredient.amountG, 0);
    cost.textContent = formatNumber(ingredient.cost);

    row.append(material, kg, gram, cost);
    body.appendChild(row);
  });
}

function readWrsCalcOptions() {
  const maschinenverlustKg = Number(document.getElementById('wrs-machine-loss')?.value);
  const garverlustPct = Number(document.getElementById('wrs-cook-loss')?.value);
  const marginPct = Number(document.getElementById('wrs-margin-pct')?.value);
  return {
    maschinenverlustKg: Number.isFinite(maschinenverlustKg) ? maschinenverlustKg : 0,
    garverlustPct: Number.isFinite(garverlustPct) ? garverlustPct : 0,
    marginFrac: Number.isFinite(marginPct) ? marginPct / 100 : 0,
  };
}

function calculateAndRenderWrs() {
  if (!wrsState.engine) return;
  const select = document.getElementById('recipe-select');
  const targetWeight = document.getElementById('target-weight');
  const recipeName = select?.value || '';
  const targetKg = targetWeight?.value || 0;
  if (!recipeName) return;

  try {
    const result = wrsState.engine.calculateCharge(recipeName, targetKg, {}, readWrsCalcOptions());
    renderWrsMetrics(result);
    renderWrsPacklist(result);
    setWrsWarning(result.warnings);
    setWrsStatus(result.warnings.length ? 'Warnung' : 'Bereit', result.warnings.length ? 'error' : 'ok');
  } catch (err) {
    setWrsStatus('Fehler', 'error');
    setWrsWarning([err?.message || 'Berechnung fehlgeschlagen.']);
  }
}

function populateWrsRecipeSelect() {
  const select = document.getElementById('recipe-select');
  if (!select || !wrsState.engine) return;
  const names = wrsState.engine.getRecipeNames();
  select.innerHTML = '';

  if (names.length === 0) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Keine aktiven Rezepte';
    select.appendChild(option);
    setWrsStatus('Leer', 'error');
    return;
  }

  names.forEach((name) => {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name;
    select.appendChild(option);
  });
}

async function initWrsModule() {
  if (wrsState.initialized) return;
  wrsState.initialized = true;
  try {
    const beffeData = await loadWrsFallbackData();
    wrsState.baseData = beffeData;
    wrsState.engine = new BeffeCalcEngine(beffeData);
    wrsState.priceSource = 'fallback';
    populateWrsRecipeSelect();

    document.getElementById('recipe-select')?.addEventListener('change', calculateAndRenderWrs);
    document.getElementById('target-weight')?.addEventListener('input', calculateAndRenderWrs);
    document.getElementById('wrs-machine-loss')?.addEventListener('input', calculateAndRenderWrs);
    document.getElementById('wrs-cook-loss')?.addEventListener('input', calculateAndRenderWrs);
    document.getElementById('wrs-margin-pct')?.addEventListener('input', calculateAndRenderWrs);
    document.getElementById('btn-calculate-wrs')?.addEventListener('click', () => {
      playClickSound(900, 0.04, 0.12);
      calculateAndRenderWrs();
    });

    bindWrsMeatPriceUpdateButton();
    refreshWrsMeatPriceAdminButton();

    calculateAndRenderWrs();
    setWrsStatus('Fallback', 'ok');

    if (firebaseReady && db) {
      subscribeFleischpreise();
    }
  } catch (err) {
    console.error('[CharcuLogic WRS] BEFFE-Daten konnten nicht geladen werden:', err);
    setWrsStatus('Offline', 'error');
    setWrsWarning(['BEFFE-Daten konnten nicht geladen werden.']);
  }
}

// Globaler Entwurfs-Schutz: verhindert Datenverlust bei Idle-Reload
const GLOBAL_DRAFT_KEY = 'charculogic.global.ui_draft';
const SENSITIVE_CONTAINERS = ['pin-auth-modal', 'meister-override-modal', 'login-overlay', 'auth-login-overlay'];
let isUiDirty = false;

function markDirty() {
  isUiDirty = true;
}

function readDraftStore() {
  try {
    const raw = localStorage.getItem(GLOBAL_DRAFT_KEY);
    if (!raw) return null;
    const draft = JSON.parse(raw);
    if (!draft?.fields || Date.now() - (draft.ts || 0) > 24 * 60 * 60 * 1000) {
      localStorage.removeItem(GLOBAL_DRAFT_KEY);
      return null;
    }
    return draft;
  } catch (_) { return null; }
}

function writeDraftStore(fields) {
  try {
    if (!fields || Object.keys(fields).length === 0) {
      localStorage.removeItem(GLOBAL_DRAFT_KEY);
      return;
    }
    localStorage.setItem(GLOBAL_DRAFT_KEY, JSON.stringify({ ts: Date.now(), fields }));
  } catch (_) { /* quota exceeded */ }
}

function clearDirty(consumedFieldIds) {
  isUiDirty = false;
  if (!consumedFieldIds || consumedFieldIds.length === 0) {
    try { localStorage.removeItem(GLOBAL_DRAFT_KEY); } catch (_) { /* noop */ }
    return;
  }
  const draft = readDraftStore();
  if (!draft) return;
  for (const id of consumedFieldIds) delete draft.fields[id];
  writeDraftStore(draft.fields);
}

function isSensitiveElement(el) {
  if (el.type === 'password') return true;
  for (const containerId of SENSITIVE_CONTAINERS) {
    if (el.closest(`#${containerId}`)) return true;
  }
  return false;
}

function snapshotFormFields() {
  const container = document.getElementById('app-content');
  if (!container) return;
  const snapshot = {};
  container.querySelectorAll('input, textarea, select').forEach((el) => {
    const key = el.id || el.name;
    if (!key) return;
    if (isSensitiveElement(el)) return;
    if (el.type === 'checkbox' || el.type === 'radio') {
      snapshot[key] = { v: el.checked, t: el.type };
    } else {
      if (!el.value && el.value !== '0') return;
      snapshot[key] = { v: el.value, t: el.type || el.tagName.toLowerCase() };
    }
  });
  if (Object.keys(snapshot).length === 0) return;
  writeDraftStore(snapshot);
}

function restoreDraftFields(fieldIds) {
  const draft = readDraftStore();
  if (!draft) return 0;
  draftAudioLocked = true;
  let restored = 0;
  try {
    const idsToCheck = fieldIds || Object.keys(draft.fields);
    for (const key of idsToCheck) {
      const entry = draft.fields[key];
      if (!entry) continue;
      const el = document.getElementById(key) || document.querySelector(`[name="${key}"]`);
      if (!el) continue;
      if (entry.t === 'checkbox' || entry.t === 'radio') {
        el.checked = !!entry.v;
      } else {
        el.value = entry.v ?? '';
      }
      restored++;
    }
  } finally {
    draftAudioLocked = false;
  }
  if (restored > 0) {
    isUiDirty = true;
    console.info(`[CharcuLogic Draft] ${restored} Formularfeld(er) aus Entwurf wiederhergestellt.`);
  }
  return restored;
}

document.getElementById('app-content')?.addEventListener('input', (e) => {
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') markDirty();
}, { passive: true });

// Web Audio API für Taktiles Feedback (Haptik).
// Beim Start, bei DOM-Updates und bei der Entwurfswiederherstellung bleibt der Kontext unberührt.
window.userInteracted = false;
let audioCtx = null;
let draftAudioLocked = false;

function getAudioContext() {
  if (draftAudioLocked || !window.userInteracted) return null;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!audioCtx) audioCtx = new AudioCtx();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function markUserInteracted(event) {
  if (draftAudioLocked) return;
  if (event && event.isTrusted === false) return;
  window.userInteracted = true;
  try {
    getAudioContext();
  } catch (err) {
    console.warn('[CharcuLogic Audio] Unlock fehlgeschlagen:', err);
  }
}

function playClickSound(frequency = 1200, duration = 0.04, volume = 0.12) {
  if (draftAudioLocked || !window.userInteracted) return;
  try {
    const activeCtx = audioCtx;
    if (!activeCtx || activeCtx.state !== 'running') return;

    const osc = activeCtx.createOscillator();
    const gain = activeCtx.createGain();
    
    osc.connect(gain);
    gain.connect(activeCtx.destination);
    
    // Kurzer, knackiger "Klick"-Ton
    osc.type = 'sine';
    osc.frequency.setValueAtTime(frequency, activeCtx.currentTime);
    
    gain.gain.setValueAtTime(volume, activeCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, activeCtx.currentTime + duration);
    
    osc.start(activeCtx.currentTime);
    osc.stop(activeCtx.currentTime + duration + 0.02);
  } catch (e) {
    console.warn("Audio Haptik fehlgeschlagen: ", e);
  }
}

function bindLazyAudioUnlock() {
  const host = document.body;
  if (!host || host.dataset.audioUnlockBound === '1') return;
  host.dataset.audioUnlockBound = '1';
  host.addEventListener('pointerdown', markUserInteracted);
  host.addEventListener('click', markUserInteracted);
}

bindLazyAudioUnlock();

function playFeedbackSound(type) {
  if (draftAudioLocked || !window.userInteracted) return;
  try {
    const ctx = audioCtx;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    if (type === 'success') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.setValueAtTime(1100, now + 0.06);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc.start(now);
      osc.stop(now + 0.17);
    } else if (type === 'unknown') {
      [0, 0.2].forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(320, now + offset);
        gain.gain.setValueAtTime(0, now + offset);
        gain.gain.linearRampToValueAtTime(0.2, now + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.18);
        osc.start(now + offset);
        osc.stop(now + offset + 0.2);
      });
    } else if (type === 'alarm') {
      [0, 0.18, 0.36].forEach((offset, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = 'square';
        const freq = i === 2 ? 900 : 700;
        osc.frequency.setValueAtTime(freq, now + offset);
        gain.gain.setValueAtTime(0, now + offset);
        gain.gain.linearRampToValueAtTime(0.15, now + offset + 0.02);
        gain.gain.setValueAtTime(0.15, now + offset + 0.08);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.15);
        osc.start(now + offset);
        osc.stop(now + offset + 0.17);
      });
    }
  } catch (e) {
    console.warn('[CharcuLogic Audio] Feedback-Sound fehlgeschlagen:', e);
  }
}

// Zeitaktualisierung in der Statusleiste
function updateStatusTime() {
  const timeEl = document.getElementById('status-time');
  if (timeEl) {
    const now = new Date();
    const hrs = String(now.getHours()).padStart(2, '0');
    const mins = String(now.getMinutes()).padStart(2, '0');
    timeEl.textContent = `${hrs}:${mins}`;
  }
}
setInterval(updateStatusTime, 10000);
updateStatusTime();

// Tab-Umschaltung
const tabs = document.querySelectorAll('.nav-item');
const pages = document.querySelectorAll('.page');
const appContent = document.getElementById('app-content');
const headerTitle = document.getElementById('header-title');
const headerSubtitle = document.getElementById('header-subtitle');
const headerLogoutBtn = document.getElementById('header-logout-btn');
const employeeSessionBadge = document.getElementById('btn-header-employee')
  || document.getElementById('btn-team')
  || document.getElementById('employee-session-badge');
const employeeSessionName = document.getElementById('employee-session-name');

function activeEmployeeStorageKey() {
  return scopedTeamboardStorageKey(
    ACTIVE_EMPLOYEE_STORAGE_KEY,
    normalizeTenantId(getGlobalTenantId() || getTenantId()),
  );
}

function updateHeaderLogoutVisibility(activeTab) {
  if (!headerLogoutBtn) return;
  const isFixedTerminal = document.documentElement.dataset.fixedTerminal === '1';
  if (isFirebaseRoleAuth()) {
    headerLogoutBtn.style.display = !isFixedTerminal ? 'inline-block' : 'none';
    return;
  }
  headerLogoutBtn.style.display = !isFixedTerminal && activeTab === 'batches' ? 'inline-block' : 'none';
}

function readActiveEmployee() {
  try {
    const scoped = readScopedLocalStorageValue(
      ACTIVE_EMPLOYEE_STORAGE_KEY,
      resolveInventoryStorageTenantKey(),
    );
    if (scoped) return scoped;
  } catch (_) { /* noop */ }
  try {
    const softScoped = readScopedLocalStorageValue(
      SOFT_LOCK_EMPLOYEE_STORAGE_KEY,
      resolveInventoryStorageTenantKey(),
    );
    if (softScoped) return softScoped;
  } catch (_) { /* noop */ }
  try {
    return String(localStorage.getItem(SOFT_LOCK_EMPLOYEE_STORAGE_KEY) || '').trim();
  } catch (_) {
    return '';
  }
}

function updateEmployeeSessionBadge(employeeName = readActiveEmployee()) {
  if (!employeeSessionBadge || !employeeSessionName) {
    syncSidebarFacilityUserCard(employeeName);
    return;
  }
  const cleanName = String(employeeName || '').trim();
  const isAnonymous = !cleanName || isTeamSessionName(cleanName) || /^laden-?team$/i.test(cleanName);
  const firstName = cleanName.split(/\s+/)[0] || cleanName;
  employeeSessionName.textContent = isAnonymous ? '👤 TEAM' : `👤 ${firstName}`;
  employeeSessionBadge.style.display = 'inline-flex';
  syncSidebarFacilityUserCard(isAnonymous ? '' : cleanName);
}

const DESKTOP_WIDE_PAGES = new Set(['page-knowledge', 'page-batches', 'page-buero', 'page-dev-dashboard']);

function syncDesktopWideLayout(pageId) {
  const activeId = pageId || document.querySelector('.page.active')?.id || '';
  const isDevDashboard = activeId === 'page-dev-dashboard'
    || document.body.classList.contains('is-dev-dashboard')
    || document.body.classList.contains('dev-dashboard-view');
  document.body.classList.toggle(
    'desktop-wide-layout',
    (DESKTOP_WIDE_PAGES.has(activeId) || isDevDashboard) && window.matchMedia('(min-width: 1024px)').matches,
  );
  syncAppShellLayout(activeId);
}

window.syncDesktopWideLayout = syncDesktopWideLayout;

function showPage(pageId) {
  pages.forEach((page) => {
    const isTarget = page.id === pageId;
    page.classList.toggle('active', isTarget);
    // Defensive inline display handling: avoids rare stale layout states
    // where .active class exists but page still does not paint.
    page.style.display = isTarget ? 'block' : 'none';
  });
  syncDesktopWideLayout(pageId);
}

window.addEventListener('resize', () => {
  syncDesktopWideLayout();
  syncAppShellLayout();
  syncBottomNavTabLayout();
  ensureActiveTabAllowed();
  syncMhdSaveBarKeyboardOffset();
});

// iOS: Speichern-Balken ("X Änderungen ausstehend") oberhalb der virtuellen Tastatur halten
bindMhdSaveBarViewportSync();

function focusRetterBoxPanel() {
  const panel = document.getElementById('retter-box-panel');
  if (!panel || panel.hidden || panel.classList.contains('hidden')) return;
  try {
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (_) {
    panel.scrollIntoView(true);
  }
  try {
    panel.setAttribute('tabindex', '-1');
    panel.focus({ preventScroll: true });
  } catch (_) { /* ignore */ }
}

/** Echte Admin-Module im Header-⚙️ (Mobile) / Sidebar (Desktop). HACCP & Auskunft liegen unter Mehr. */
const ADMIN_DROPDOWN_MODULES = {
  buero: {
    tabId: 'batches',
    pageId: 'page-batches',
    title: 'Büro · Chargen',
    subtitle: 'Archiv, Leitstand & Stammdaten',
    activate: () => {
      activateBatchesTab();
      refreshTeamboardAdminPanel();
      refreshAdminTeamConfigPanel();
      refreshRetterBoxModule();
    },
  },
  retterbox: {
    tabId: 'batches',
    pageId: 'page-batches',
    title: 'Retter-Box',
    subtitle: 'Vormerken, Drucken, Verkaufen',
    activate: () => {
      activateBatchesTab();
      refreshTeamboardAdminPanel();
      refreshAdminTeamConfigPanel();
      refreshRetterBoxModule();
      window.setTimeout(() => focusRetterBoxPanel(), 80);
    },
  },
};

function setAdminDropdownActiveItem(moduleKey = '') {
  document.querySelectorAll('.admin-header-dropdown-item').forEach((item) => {
    item.classList.toggle('is-active', item.getAttribute('data-admin-module') === moduleKey);
  });
}

async function openAdminDropdownModule(moduleKey) {
  try {
    if (!hasAuthenticatedTenantContext() || !hasAdminModuleAccess()) return false;
    const moduleConfig = ADMIN_DROPDOWN_MODULES[moduleKey];
    if (!moduleConfig) return false;

    const targetTab = moduleConfig.tabId;
    expireProfileSessionIfIdle();
    if (PIN_PROTECTED_TABS.has(targetTab) && !isFirebaseRoleAuth()) {
      await ensureEmployeeSessionForProtectedAreaAsync();
    }

    playClickSound(800, 0.05, 0.15);
    clearAdminModuleViewState();
    document.body.classList.add('admin-module-view');
    setAdminDropdownActiveItem(moduleKey);

    tabs.forEach((navTab) => navTab.classList.remove('active'));
    setCurrentActiveTabId(targetTab);

    showPage(moduleConfig.pageId);
    if (headerTitle) headerTitle.textContent = moduleConfig.title;
    // Mandantenname bleibt im Branding-Slot — kein Modul-Untertitel („Qualitätssicherung“).
    applyHeaderBrandName();

    try {
      moduleConfig.activate();
    } catch (err) {
      console.error(`[CharcuLogic Admin] Aktivierung fehlgeschlagen für "${moduleKey}":`, err);
      window.showToast?.(`Bereich "${moduleConfig.title}" wurde geöffnet, Teilfunktionen konnten nicht geladen werden.`, 'warning');
    }

    if (appContent) {
      appContent.scrollTop = 0;
      requestAnimationFrame(() => { appContent.scrollTop = 0; });
    }
    updateScannerButtonVisibility();
    updateHeaderLogoutVisibility(targetTab);
    updateOfficeAccessLock();
    return true;
  } catch (err) {
    console.warn(`[CharcuLogic Admin] Modul "${moduleKey}" konnte nicht geöffnet werden:`, err);
    return false;
  }
}

function syncAdminItemsInProfilePopover() {
  const dropdown = document.getElementById('admin-header-dropdown');
  const menu = document.getElementById('admin-header-dropdown-menu');
  if (!dropdown || !menu) return;
  // Desktop: Admin bleibt in der Sidebar — kein zweites Menü im Profil-Popover.
  if (typeof isMobileNavViewport === 'function' && !isMobileNavViewport()) {
    hideAdminHeaderDropdown();
    return;
  }
  if (!hasAuthenticatedTenantContext()) {
    hideAdminHeaderDropdown();
    return;
  }
  const dashboardLink = document.getElementById('admin-header-dashboard-link');
  const canOpen = hasAdminModuleAccess() || (dashboardLink && !dashboardLink.hidden);
  if (!canOpen) {
    hideAdminHeaderDropdown();
    return;
  }
  dropdown.hidden = false;
  dropdown.style.display = '';
  menu.hidden = false;
  dropdown.classList.add('is-open');
}

function bindAdminHeaderDropdown() {
  try {
    const dropdown = document.getElementById('admin-header-dropdown');
    const menu = document.getElementById('admin-header-dropdown-menu');
    if (!dropdown || !menu) return;
    hideAdminHeaderDropdown();
    if (dropdown.dataset.bound === '1') return;
    dropdown.dataset.bound = '1';

    menu.querySelectorAll('.admin-header-dropdown-item').forEach((item) => {
      item.addEventListener('click', async (event) => {
        event.stopPropagation();
        const moduleKey = item.getAttribute('data-admin-module');
        // /dev-dashboard: native Navigation + RBAC-Guard am Link.
        if (moduleKey === 'dashboard') {
          closeEmployeeProfilePopover();
          return;
        }
        if (!hasAuthenticatedTenantContext() || !hasAdminModuleAccess()) {
          hideAdminHeaderDropdown();
          closeEmployeeProfilePopover();
          return;
        }
        if (!moduleKey) return;
        event.preventDefault();
        await openAdminDropdownModule(moduleKey);
        closeAdminHeaderDropdownMenu();
        closeEmployeeProfilePopover();
      });
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeAdminHeaderDropdownMenu();
    });
  } catch (err) {
    console.warn('[CharcuLogic Admin] Dropdown-Bindung fehlgeschlagen:', err);
    hideAdminHeaderDropdown();
  }
}
bindAdminHeaderDropdown();

function closeHeaderToolsMenu() {
  const dropdown = document.getElementById('header-tools-dropdown');
  const trigger = document.getElementById('header-tools-btn');
  const menu = document.getElementById('header-tools-menu');
  if (!dropdown || !menu) return;
  dropdown.classList.remove('is-open');
  // Im Profil-Popover bleiben die Tool-Einträge sichtbar (kein Collapse).
  if (!dropdown.classList.contains('header-profile-tools')) {
    menu.hidden = true;
  }
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

/** Seltene Kopfzeilen-Tools leben im Mitarbeiter-Popover (nicht mehr als ⋯ in der Hauptleiste). */
function bindHeaderToolsDropdown() {
  const dropdown = document.getElementById('header-tools-dropdown');
  const menu = document.getElementById('header-tools-menu');
  if (!dropdown || !menu || dropdown.dataset.bound === '1') return;
  dropdown.dataset.bound = '1';
  menu.hidden = false;

  menu.addEventListener('click', (event) => {
    const item = event.target.closest('[data-header-tool]');
    if (!(item instanceof HTMLElement)) return;
    event.preventDefault();
    event.stopPropagation();
    const tool = item.getAttribute('data-header-tool');
    closeEmployeeProfilePopover();
    if (tool === 'theme') {
      // Darstellung ist fest (Laden-Tag-Modus) – Umschalter entfernt.
      return;
    }
    if (tool === 'refresh') {
      if (typeof window.forceAppUpdate === 'function') window.forceAppUpdate();
      else window.location.reload();
      return;
    }
    if (tool === 'version') {
      document.getElementById('app-version-badge-header')?.click();
    }
  });
}
bindHeaderToolsDropdown();

function closeEmployeeProfilePopover() {
  const menu = document.getElementById('popover-employee-menu');
  const trigger = document.getElementById('btn-header-employee')
    || document.getElementById('btn-team');
  if (menu) menu.hidden = true;
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

function openEmployeeProfilePopover() {
  const menu = document.getElementById('popover-employee-menu');
  const trigger = document.getElementById('btn-header-employee')
    || document.getElementById('btn-team');
  if (!menu || !trigger) return;
  closeSyncDetailsPopover();
  syncAdminItemsInProfilePopover();
  menu.hidden = false;
  trigger.setAttribute('aria-expanded', 'true');
}

function bindEmployeeProfilePopover() {
  const wrap = document.getElementById('header-employee-wrap');
  const menu = document.getElementById('popover-employee-menu');
  if (!wrap || !menu || wrap.dataset.profilePopoverBound === '1') return;
  wrap.dataset.profilePopoverBound = '1';

  menu.addEventListener('click', (event) => {
    const actionBtn = event.target.closest('[data-profile-action]');
    if (!(actionBtn instanceof HTMLElement)) return;
    event.preventDefault();
    event.stopPropagation();
    const action = actionBtn.getAttribute('data-profile-action');
    closeEmployeeProfilePopover();
    if (action === 'switch-employee') {
      if (isFirebaseRoleAuth()) {
        window.showToast?.('Mitarbeiterwechsel läuft hier über die Betriebs-Anmeldung.', 'info');
        return;
      }
      void openEmployeePickerModal({
        mandatory: !readActiveEmployee() || isTeamSessionName(readActiveEmployee()),
      });
    }
  });

  document.addEventListener('click', (event) => {
    if (!wrap.contains(event.target)) closeEmployeeProfilePopover();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeEmployeeProfilePopover();
  });
}
bindEmployeeProfilePopover();

function showTab(tabId) {
  // Nur Büro/Retter bleiben Admin-Module; HACCP & Auskunft laufen über Mehr-Nav.
  const adminModuleKey = {
    batches: 'buero',
    buero: 'buero',
  }[tabId] || '';
  if (adminModuleKey && hasAdminModuleAccess()) {
    if (!isTabAllowedByModules(tabId === 'buero' ? 'batches' : tabId)) {
      return showPreferredStartTab();
    }
    void openAdminDropdownModule(adminModuleKey);
    return true;
  }
  const tab = document.querySelector(`.nav-item[data-tab="${tabId}"]`);
  if (!tab || tab.hidden || tab.style.display === 'none' || !isTabAllowedByModules(tabId)) {
    const fallback = resolveDefaultBottomNavTab();
    if (fallback && fallback !== tabId) {
      return showTab(fallback);
    }
    return false;
  }
  tab.click();
  return true;
}
window.showTab = showTab;

function resolveEarlyTenantId() {
  try {
    if (typeof window.resolveEffectiveTenantId === 'function') {
      return normalizeTenantId(window.resolveEffectiveTenantId());
    }
    return normalizeTenantId(localStorage.getItem('charculogic_cached_tenant_id') || '');
  } catch (err) {
    console.warn('[CharcuLogic Bootstrap] Gespeicherter Mandant konnte nicht gelesen werden:', err);
    return '';
  }
}

function applyEarlyTenantShell() {
  const tenantKey = resolveEarlyTenantId();
  if (!tenantKey) return;
  if (typeof window.applyResolvedBranding === 'function') {
    window.applyResolvedBranding(tenantKey);
  } else {
    applyBranding();
  }
  bootCachedModuleVisibility();
}

function applyFixedTerminalSettings(settings = getTerminalSettings()) {
  if (settings?.isFixedTerminal === true) {
    document.documentElement.dataset.fixedTerminal = '1';
  } else {
    delete document.documentElement.dataset.fixedTerminal;
  }
  if (settings?.bypassPin === true && window.BRANDING?.modules) {
    window.BRANDING.modules.employeePin = false;
  }
  const operator = String(settings?.defaultOperatorName || '').trim();
  if (operator && window.BRANDING) window.BRANDING.defaultOperatorName = operator;
  updateHeaderLogoutVisibility(AppState.activeTab);
  purgeInvalidProfileSession(window.BRANDING);
}

window.addEventListener('charculogic:active-employee-changed', (event) => {
  const employeeName = event.detail?.employeeName || readActiveEmployee();
  updateEmployeeSessionBadge(employeeName);
  // Mitarbeiterwechsel → PROD.-Tab synchron an RBAC anpassen.
  // Kein erzwungener Sprung auf MHD, solange z. B. Neu/Wareneingang erlaubt bleibt.
  applyModuleVisibility(window.BRANDING || {});
  ensureActiveTabAllowed();
  if (isProfileEmployeeAuth() && isNamedProfileSession(employeeName)) {
    touchProfileLastActionTime();
    applyRoleBasedUi(getAuthContext());
    applyProfileKitchenRestrictions();
    if (isAdvancedKaeseUpgradeEnabled()) {
      void maybeShowBulletinAckInterceptor(employeeName);
    }
  }
  if (AppState.activeTab === 'receiving') {
    refreshReceivingTabUiSafe();
  }
});

function bindTeamSwitcherHeaderButton(button = employeeSessionBadge) {
  if (!button || button.dataset.teamSwitcherBound === '1') return;
  button.dataset.teamSwitcherBound = '1';
  button.style.cursor = 'pointer';
  button.setAttribute('aria-label', 'Mitarbeiter und Profil');
  button.setAttribute('title', 'Mitarbeiter und Profil');
  if (button.tagName !== 'BUTTON') {
    button.setAttribute('role', 'button');
    button.setAttribute('tabindex', '0');
  }

  let lastOpenAt = 0;
  const openSwitcher = (event) => {
    event.preventDefault();
    event.stopPropagation();
    const now = Date.now();
    if (now - lastOpenAt < 450) return;
    lastOpenAt = now;
    const needsMandatoryPick = !readActiveEmployee() || isTeamSessionName(readActiveEmployee());
    if (!isFirebaseRoleAuth() && needsMandatoryPick) {
      // Soft-Lock: zuerst Namen wählen, danach Profil-Menü.
      void openEmployeePickerModal({ mandatory: true });
      return;
    }
    const menu = document.getElementById('popover-employee-menu');
    if (menu && !menu.hidden) {
      closeEmployeeProfilePopover();
      return;
    }
    openEmployeeProfilePopover();
  };

  button.addEventListener('pointerdown', openSwitcher);
  button.addEventListener('click', openSwitcher);
  button.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    openSwitcher(event);
  });
}

bindTeamSwitcherHeaderButton();

tabs.forEach(tab => {
  tab.addEventListener('click', async () => {
    if (tab.id === 'nav-admin-dashboard' || tab.getAttribute('data-nav-admin') === 'dashboard') {
      return;
    }
    const targetTab = tab.getAttribute('data-tab');
    if (tab.hidden || tab.style.display === 'none') {
      return;
    }
    if (!isTabAllowedByModules(targetTab)) {
      showPreferredStartTab();
      return;
    }
    if (isAdminHeaderModuleActive()) {
      clearAdminModuleViewState();
    }
    if (targetTab === 'kitchen' && !resolveKitchenNavEnabled()) {
      showToast(
        isTenantModuleEnabled('kitchen')
          ? 'Prod. ist für dieses Profil nicht freigeschaltet.'
          : 'Das Produktionsmodul ist für diesen Betrieb nicht freigeschaltet.',
        'warning',
      );
      return;
    }
    if (targetTab === 'avery' && !resolveAveryLabelsNavEnabled()) {
      showToast(
        isTenantModuleEnabled('averyLabels')
          ? 'Etiketten ist für dieses Profil nicht freigeschaltet.'
          : 'Das Etiketten-Modul ist für diesen Betrieb nicht freigeschaltet.',
        'warning',
      );
      return;
    }
    expireProfileSessionIfIdle();
    if (!isFirebaseRoleAuth()) {
      if (PIN_PROTECTED_TABS.has(targetTab) || INVENTORY_PROFILE_TABS.has(targetTab)) {
        await ensureEmployeeSessionForProtectedAreaAsync();
      }
      if (INVENTORY_PROFILE_TABS.has(targetTab)) {
        await ensureInventoryProfileSessionForTab(targetTab);
      }
    }
    setCurrentActiveTabId(targetTab);
    closeMhdQtyNumpad();
    closeReceivingQtyNumpad();
    closeReceivingMhdEditor();

    // Haptischer Klick (tiefere Frequenz für Nav-Tabs)
    playClickSound(800, 0.05, 0.15);

    // Navigationselemente aktualisieren (Mobile + Desktop teilen #bottom-nav)
    tabs.forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    syncMehrNavActiveState(targetTab);
    if (MEHR_NAV_TAB_IDS.has(targetTab) && isMobileNavViewport()) {
      closeMehrNavAccordion();
    }
    scrollActiveNavTabIntoView({ smooth: true });

    // Seite + Header: Seitentitel wechseln, Mandantenname (#header-subtitle) nie mit Modultext überschreiben.
    const brandName = resolveHeaderBrandName();
    if (targetTab === 'teamboard') {
      showPage('page-teamboard');
      headerTitle.textContent = "Start";
    } else if (targetTab === 'team') {
      showPage('page-team');
      headerTitle.textContent = "Team";
    } else if (targetTab === 'orders') {
      showPage('page-orders');
      headerTitle.textContent = "Packtisch";
    } else if (targetTab === 'mhd') {
      showPage('page-mhd');
      headerTitle.textContent = "MHD-Monitor";
    } else if (targetTab === 'receiving') {
      showPage('page-receiving');
      headerTitle.textContent = "Wareneingang";
    } else if (targetTab === 'chargenDoku') {
      showPage('page-chargen-doku');
      headerTitle.textContent = "Herkunft";
    } else if (targetTab === 'kitchen') {
      showPage('page-kitchen');
      headerTitle.textContent = "Wurstküche";
    } else if (targetTab === 'avery') {
      showPage('page-avery');
      headerTitle.textContent = "Etiketten";
    } else if (targetTab === 'haccp') {
      showPage('page-haccp');
      headerTitle.textContent = "HACCP-Protokoll";
    } else if (targetTab === 'knowledge') {
      showPage('page-knowledge');
      headerTitle.textContent = "Theken-Auskunft";
    } else if (targetTab === 'cuts') {
      showPage('page-knowledge');
      headerTitle.textContent = "Theken-Auskunft";
    } else if (targetTab === 'batches') {
      showPage('page-batches');
      headerTitle.textContent = "Büro · Chargen";
    } else {
      showPage('page-teamboard');
      headerTitle.textContent = "Schwarzes Brett";
    }
    applyHeaderBrandName(brandName);

    // Modul-Aktivierung: nur View/State — kein showTab/showPreferredStartTab aus Loadern.
    try {
      if (targetTab !== 'chargenDoku') stopChargenDokuBookView();
      if (targetTab === 'teamboard') activateTeamboardTab();
      if (targetTab === 'team') activateTeamHubTab();
      if (targetTab === 'orders') activateOrdersHubTab();
      if (targetTab === 'mhd') await activateMhdTab();
      if (targetTab === 'receiving') await activateReceivingTab();
      if (targetTab === 'chargenDoku') {
        const panel = resolveChargenDokuPanelFromHash() || 'capture';
        activateChargenDokuTab({ panel });
      }
      if (targetTab === 'kitchen') activateKitchenTab();
      if (targetTab === 'avery') activateAveryLabelsTab();
      if (targetTab === 'haccp') activateHaccpTab();
      if (targetTab === 'knowledge') {
        activateCounterRecipesTab();
        activateCutGlossaryTab();
      }
      if (targetTab === 'cuts') activateCutGlossaryTab();
      if (targetTab === 'batches') {
        activateBatchesTab();
        refreshTeamboardAdminPanel();
        refreshAdminTeamConfigPanel();
      }
    } catch (err) {
      console.error(`[CharcuLogic Tabs] Aktivierung fehlgeschlagen für "${targetTab}":`, err);
      window.showToast?.(`Tab "${targetTab}" wurde geöffnet, Teilfunktionen konnten nicht geladen werden.`, 'warning');
    }

    // Shared scroll container retains old offset between tabs.
    // Reset both immediately and next frame for iOS momentum edge-cases.
    if (appContent) {
      appContent.scrollTop = 0;
      requestAnimationFrame(() => { appContent.scrollTop = 0; });
    }
    updateScannerButtonVisibility();
    updateHeaderLogoutVisibility(targetTab);
    updateOfficeAccessLock();
  });
});

let tenantModulesUnsubscribe = null;

function bindTenantModuleConfigListener(tenantId) {
  if (!tenantId || isDevDashboardRoute()) return;
  if (tenantModulesUnsubscribe) tenantModulesUnsubscribe();
  tenantModulesUnsubscribe = subscribeTenantEnabledModules(db, tenantId, (_enabled, meta = {}) => {
    if (meta.changed !== false) {
      applyModuleVisibility(window.BRANDING);
    }
    applyProfileCapabilityTabFilter(window.BRANDING);
    try {
      syncAdminHeaderDropdown(window.BRANDING);
    } catch (_) {
      hideAdminHeaderDropdown();
    }
    refreshRetterBoxModule();
    ensureActiveTabAllowed();
  });
}

window.addEventListener('popstate', () => {
  if (!isDevDashboardRoute()) return;
  const user = firebase?.auth?.()?.currentUser;
  const authContext = getAuthContext();
  if (!user?.uid) {
    showDevDashboardLoginRequired();
    return;
  }
  if (!useTenantAdminAuth({ user, authContext, redirect: true, redirectTo: '/' }).allowed) {
    return;
  }
  void initDevDashboard(db, { currentUser: user, authContext });
});

function startTenantLiveDataListeners() {
  void (async () => {
    try {
      await waitForFirebaseCore();
    } catch (err) {
      console.warn('[CharcuLogic Sync] Live-Listener ohne Firebase-Core übersprungen:', err);
      // MHD behält Skeleton/Loading bis Timeout oder erneuter Sync — keine Leermeldung erzwingen.
      return;
    }
    if (!canStartFirestoreLiveListeners(firebase)) {
      // Auth noch nicht bereit: MHD-Modul hält pendingCloudSync + Loading-State.
      return;
    }
    // Offline-first: startMhdLiveSync hydriert aus Firestore-Persistence/Cache ohne Empty-Flash.
    startMhdLiveSync();
    startHaccpLiveSync();
  })();
}

window.canStartFirestoreLiveListeners = () => canStartFirestoreLiveListeners(firebase);
window.startTenantLiveDataListeners = startTenantLiveDataListeners;

async function startAppShell() {
  try {
    await waitForFirebaseCore();
  } catch (err) {
    console.error('[CharcuLogic Bootstrap] Firebase-Core nicht bereit — UI-Shell wartet:', err);
    return;
  }
  if (await handleAuthUrlResetIfRequested()) return;
  applyEarlyTenantShell();
  if (typeof window.applyResolvedBranding === 'function') {
    window.applyResolvedBranding(window.resolveEffectiveTenantId?.());
  } else if (typeof window.applyBranding === 'function') {
    window.applyBranding();
  }
  // Nach Branding: Cache erneut anwenden (Firestore kommt erst später).
  bootCachedModuleVisibility();
  syncBottomNavTabLayout();
  updateHeaderLogoutVisibility(AppState.activeTab);
  purgeInvalidProfileSession(window.BRANDING);
  expireProfileSessionIfIdle(window.BRANDING);
  updateEmployeeSessionBadge();
  bindEmployeePickerModalOnce();
  if (!isFirebaseRoleAuth(window.BRANDING)) {
    bindEmployeeInactivityTracker();
  }
  if (isAuthLoopBreakerActive()) {
    hideAppShellForAuthLockdown();
  }
}

// Zero-Flicker: Modul-Sichtbarkeit synchron bei DOMContentLoaded (Cache/Branding).
function scheduleBootCachedModuleVisibility() {
  const run = () => {
    try {
      bootCachedModuleVisibility();
    } catch (err) {
      console.warn('[HofSync] Boot Modul-Sichtbarkeit fehlgeschlagen:', err);
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', run, { once: true });
  } else {
    run();
  }
}
scheduleBootCachedModuleVisibility();

if (!EMERGENCY_LOGOUT_REQUESTED) void startAppShell();

const SYNC_STATUS = {
  online: 'ONLINE',
  saving: 'SPEICHERT',
  saved: 'GESPEICHERT',
  offline: 'OFFLINE',
  error: 'SYNC-FEHLER',
};

function updateOnlineStatusUi(isOnline) {
  const badge = document.querySelector('.app-badge');
  if (badge) {
    badge.textContent = isOnline ? SYNC_STATUS.online : SYNC_STATUS.offline;
    badge.classList.toggle('sync-error', !isOnline);
  }
  updateSyncIndicator();
}
window.updateOnlineStatusUi = updateOnlineStatusUi;

window.addEventListener('online', () => {
  refreshSyncConnectivityUi();
  flushPendingSyncs();
  flushErrorTelemetry();
});
window.addEventListener('offline', () => {
  refreshSyncConnectivityUi();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    closeScanner();
    audioCtx?.suspend?.();
    if (isUiDirty) {
      snapshotFormFields();
      console.info('[CharcuLogic Draft] Globaler Formular-Snapshot gespeichert (App geht in den Hintergrund).');
    }
    if (updateAvailable && !isUiDirty) {
      console.info('[CharcuLogic SW] Idle-Reload: App im Hintergrund, keine Eingaben offen.');
      window.location.reload();
    } else if (updateAvailable && isUiDirty) {
      console.info('[CharcuLogic SW] Idle-Reload blockiert: Formulardaten offen (isUiDirty).');
    }
    return;
  }
  refreshSyncConnectivityUi();
  flushPendingSyncs();
  flushErrorTelemetry();
});

window.addEventListener('pagehide', () => {
  closeScanner();
  if (isUiDirty) snapshotFormFields();
});

function setSyncStatus(statusKey) {
  const badge = document.querySelector('.app-badge');
  if (!badge) return;
  badge.textContent = SYNC_STATUS[statusKey] || 'METZGEREI PRO';
  badge.classList.toggle('sync-error', statusKey === 'error' || statusKey === 'offline');
  updateSyncIndicator();
}

function formatQueueAge(ts) {
  const ageMs = Math.max(0, Date.now() - Number(ts || 0));
  const min = Math.floor(ageMs / 60000);
  if (min < 1) return '<1 min';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h}h ${m}m`;
}

function queueItemTitle(item) {
  const data = item?.data || {};
  return data.artikelName || data.name || data.produkt || item?._docId || 'ohne Namen';
}

function queueItemSubtitle(item) {
  const data = item?.data || {};
  const op = String(item?._op || 'update').toUpperCase();
  const status = data.status || 'Update';
  const collection = String(item?._collectionPath || 'ohne-pfad').split('/').filter(Boolean).pop() || 'ohne-pfad';
  return `${op} · ${status} · ${collection}`;
}

function escapeQueueText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showSyncQueueDialog() {
  const pending = getPendingSyncs();
  const dead = getDeadPendingSyncs();
  document.getElementById('sync-queue-overlay')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'sync-queue-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:120100;display:flex;align-items:flex-end;justify-content:center;padding:12px;';

  const pendingRows = pending.length
    ? pending.map((item) => `
      <div style="display:flex;gap:8px;align-items:flex-start;padding:8px 0;border-bottom:1px solid #e5e7eb;">
        <div style="flex:1;min-width:0;">
          <div style="font-weight:700;font-size:13px;">${escapeQueueText(queueItemTitle(item))}</div>
          <div style="font-size:11px;color:#4b5563;">${escapeQueueText(queueItemSubtitle(item))} · Alter ${formatQueueAge(item._queuedAt)} · Versuche ${Number(item.retryCount ?? item._attempts) || 0}</div>
          ${item._lastError ? `<div style="font-size:11px;color:#7f1d1d;margin-top:2px;">${escapeQueueText(item._lastError)}${item._errorCode ? ` (${escapeQueueText(item._errorCode)})` : ''}</div>` : ''}
        </div>
        <button type="button" class="sync-queue-drop" data-queue-id="${escapeQueueText(item._id || '')}" aria-label="Eintrag verwerfen" style="min-width:44px;min-height:44px;border:0;border-radius:12px;background:#fee2e2;color:#991b1b;font-size:18px;">🗑️</button>
      </div>
    `).join('')
    : '<div style="font-size:12px;color:#4b5563;padding:8px 0;">Keine wartenden Einträge.</div>';

  const deadRows = dead.length
    ? dead.slice(-8).reverse().map((item) => `
      <div style="padding:8px 0;border-bottom:1px solid #e5e7eb;">
        <div style="font-weight:700;font-size:12px;">${item._op || 'update'} · ${item._docId || 'ohne-id'}</div>
        <div style="font-size:11px;color:#7f1d1d;">${item._collectionPath || 'ohne-pfad'} · ${(item._errorCode || item._lastError || 'unbekannter Fehler')}</div>
      </div>
    `).join('')
    : '<div style="font-size:12px;color:#4b5563;padding:8px 0;">Keine Einträge, die Hilfe brauchen.</div>';

  overlay.innerHTML = `
    <div style="width:min(560px,100%);max-height:80vh;overflow:auto;background:#fff;border-radius:16px;padding:14px;box-shadow:0 -4px 22px rgba(0,0,0,.2);">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;">
        <h3 style="margin:0;font-size:16px;">Wartende Änderungen</h3>
        <button type="button" id="sync-queue-close" class="btn btn-secondary" style="min-height:36px;">Schließen</button>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:12px;">
        <button type="button" class="btn btn-primary" id="sync-queue-send-all" style="flex:1;min-height:44px;">🔄 Alle jetzt senden</button>
        <button type="button" class="btn btn-secondary" id="sync-queue-drop-all" style="flex:1;min-height:44px;">⚠️ Alle verwerfen</button>
      </div>
      <div style="margin-bottom:10px;">
        <div style="font-weight:800;font-size:12px;text-transform:uppercase;color:#374151;">Wartend (${pending.length})</div>
        ${pendingRows}
      </div>
      <div style="margin-bottom:12px;">
        <div style="font-weight:800;font-size:12px;text-transform:uppercase;color:#374151;">Nicht automatisch übertragen (${dead.length})</div>
        ${deadRows}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-primary" id="sync-queue-retry">Erneut synchronisieren</button>
        <button type="button" class="btn btn-secondary" id="sync-queue-clear">Warteschlange bereinigen</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  document.getElementById('sync-queue-close')?.addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  document.getElementById('sync-queue-send-all')?.addEventListener('click', async () => {
    await flushPendingSyncs();
    updateSyncIndicator();
    close();
    showToast('Übertragung angestoßen.', 'success');
  });
  document.getElementById('sync-queue-drop-all')?.addEventListener('click', () => {
    if (!window.confirm('Alle wartenden Änderungen verwerfen?')) return;
    savePendingSyncs([]);
    updateSyncIndicator();
    close();
    showToast('Warteschlange geleert.', 'warning');
  });
  overlay.querySelectorAll('.sync-queue-drop').forEach((button) => {
    button.addEventListener('click', () => {
      const id = button.getAttribute('data-queue-id');
      if (!id) return;
      removeQueuedMutation(id);
      updateSyncIndicator();
      showSyncQueueDialog();
    });
  });
  document.getElementById('sync-queue-retry')?.addEventListener('click', async () => {
    const requeued = requeueDeadPendingSyncs();
    const reset = resetPendingSyncRetries();
    await flushPendingSyncs();
    updateSyncIndicator();
    close();
    showToast(
      requeued > 0 || reset > 0
        ? `${requeued + reset} Einträge erneut eingeplant, Übertragung läuft.`
        : 'Erneute Synchronisierung gestartet.',
      'success',
    );
  });
  document.getElementById('sync-queue-clear')?.addEventListener('click', () => {
    if (!window.confirm('Alle wartenden Änderungen verwerfen?')) return;
    clearAllPendingSyncQueues();
    close();
    showToast('Warteschlange bereinigt. Wartende Einträge wurden lokal entfernt.', 'warning');
  });
}

window.showSyncQueueDialog = showSyncQueueDialog;

const LAST_SUCCESSFUL_SYNC_KEY = 'charculogic.lastSuccessfulSyncAt';
let headerCloudLoading = false;

function readLastSuccessfulSyncAt() {
  try {
    return localStorage.getItem(LAST_SUCCESSFUL_SYNC_KEY) || '';
  } catch (_) {
    return '';
  }
}

function rememberSuccessfulSync(at = new Date().toISOString()) {
  try {
    localStorage.setItem(LAST_SUCCESSFUL_SYNC_KEY, at);
  } catch (_) { /* private mode */ }
  refreshSyncDetailsPopoverContent();
}

function formatSyncRelativeAge(iso) {
  const ms = Date.parse(iso || '');
  if (!Number.isFinite(ms)) return 'noch unbekannt';
  const ageSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (ageSec < 5) return 'gerade eben';
  if (ageSec < 60) return `vor ${ageSec} Sekunden`;
  const min = Math.floor(ageSec / 60);
  if (min < 60) return `vor ${min} Minute${min === 1 ? '' : 'n'}`;
  const hours = Math.floor(min / 60);
  if (hours < 48) return `vor ${hours} Stunde${hours === 1 ? '' : 'n'}`;
  return formatAppUpdateStamp(iso) || 'noch unbekannt';
}

function resolveSwCacheVersionLabel() {
  const fromBadge = document.querySelector('[data-app-version-label]')?.textContent?.trim();
  if (fromBadge) return fromBadge;
  return window.HofSyncVersion?.label || 'v1.5.2';
}

function setHeaderCloudLoading(isLoading) {
  headerCloudLoading = Boolean(isLoading);
  updateHeaderSyncProgress();
}

window.setHeaderCloudLoading = setHeaderCloudLoading;
window.rememberSuccessfulSync = rememberSuccessfulSync;

function updateHeaderSyncProgress() {
  const bar = document.getElementById('header-sync-progressbar');
  const icon = document.getElementById('sync-status-icon');
  if (!bar) return;
  const pending = typeof getPendingSyncs === 'function' ? getPendingSyncs() : [];
  const isOnline = navigator.onLine !== false;
  const syncing = headerCloudLoading || pending.length > 0 || document.body?.dataset?.syncFlush === '1';

  bar.classList.remove('is-active', 'is-offline', 'is-error');
  icon?.classList.remove('is-syncing');

  if (!isOnline) {
    bar.classList.add('is-offline');
    bar.setAttribute('aria-hidden', 'false');
    bar.setAttribute('aria-label', 'Offline – Änderungen werden lokal gepuffert');
    return;
  }
  if (syncing) {
    bar.classList.add('is-active');
    bar.setAttribute('aria-hidden', 'false');
    bar.setAttribute('aria-label', 'Bestand wird abgeglichen');
    icon?.classList.add('is-syncing');
    return;
  }
  bar.setAttribute('aria-hidden', 'true');
  bar.removeAttribute('aria-label');
}
window.updateHeaderSyncProgress = updateHeaderSyncProgress;

function refreshSyncDetailsPopoverContent() {
  const connectionEl = document.getElementById('sync-details-connection');
  const lastSyncEl = document.getElementById('sync-details-last-sync');
  const versionEl = document.getElementById('sync-details-sw-version');
  const pending = typeof getPendingSyncs === 'function' ? getPendingSyncs() : [];
  const isOnline = navigator.onLine !== false;

  if (connectionEl) {
    if (!isOnline) {
      connectionEl.textContent = pending.length
        ? `Offline-Puffer (${pending.length})`
        : 'Offline-Puffer';
    } else if (pending.length > 0) {
      connectionEl.textContent = `Online · ${pending.length} wartend`;
    } else if (headerCloudLoading) {
      connectionEl.textContent = 'Online · Abgleich läuft';
    } else {
      connectionEl.textContent = 'Online';
    }
  }
  if (lastSyncEl) {
    lastSyncEl.textContent = formatSyncRelativeAge(readLastSuccessfulSyncAt());
  }
  if (versionEl) {
    versionEl.textContent = resolveSwCacheVersionLabel();
  }
}

function closeSyncDetailsPopover() {
  const pop = document.getElementById('popover-sync-details');
  const trigger = document.getElementById('btn-sync-status');
  if (pop) pop.hidden = true;
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

function openSyncDetailsPopover() {
  const pop = document.getElementById('popover-sync-details');
  const trigger = document.getElementById('btn-sync-status');
  if (!pop || !trigger) return;
  closeEmployeeProfilePopover();
  refreshSyncDetailsPopoverContent();
  pop.hidden = false;
  trigger.setAttribute('aria-expanded', 'true');
}

function bindSyncDetailsPopover() {
  const trigger = document.getElementById('btn-sync-status');
  const pop = document.getElementById('popover-sync-details');
  const resyncBtn = document.getElementById('btn-sync-now');
  if (!trigger || !pop || trigger.dataset.syncPopoverBound === '1') return;
  trigger.dataset.syncPopoverBound = '1';

  trigger.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!pop.hidden) {
      closeSyncDetailsPopover();
      return;
    }
    openSyncDetailsPopover();
  });

  resyncBtn?.addEventListener('click', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeSyncDetailsPopover();
    const pending = typeof getPendingSyncs === 'function' ? getPendingSyncs() : [];
    if (pending.length > 0) {
      showSyncQueueDialog();
      return;
    }
    document.body.dataset.syncFlush = '1';
    updateHeaderSyncProgress();
    try {
      await flushPendingSyncs();
      rememberSuccessfulSync();
      window.showToast?.('Abgleich angestoßen.', 'success');
    } catch (err) {
      console.warn('[CharcuLogic Sync] Manueller Abgleich fehlgeschlagen:', err);
      window.showToast?.('Abgleich gerade nicht möglich. Bitte WLAN prüfen.', 'warning');
    } finally {
      delete document.body.dataset.syncFlush;
      updateHeaderSyncProgress();
      updateSyncIndicator();
    }
  });

  document.addEventListener('click', (event) => {
    if (pop.hidden) return;
    if (pop.contains(event.target) || trigger.contains(event.target)) return;
    closeSyncDetailsPopover();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeSyncDetailsPopover();
  });
}
bindSyncDetailsPopover();
document.getElementById('sync-indicator')?.addEventListener('click', showSyncQueueDialog);

// --- BARCODE-SCANNER// --- BARCODE-SCANNER (Kamera + Lernmodus) ---
const scannerOverlay = document.getElementById('scanner-overlay');
const previewVideo = document.getElementById('preview-video');
const quaggaReader = document.getElementById('quagga-reader');
const html5Reader = document.getElementById('html5-reader');
const btnOpenScanner = document.getElementById('btn-open-scanner');
const btnCloseScanner = document.getElementById('close-scanner-btn');
const btnReceivingScan = document.getElementById('btn-receiving-scan');
const btnManualBarcode = document.getElementById('btn-manual-barcode');
const btnManualBarcodeSubmit = document.getElementById('btn-manual-barcode-submit');
const manualBarcodeInput = document.getElementById('scanner-manual-barcode-input');
const scannerManualEntry = document.getElementById('scanner-manual-entry');
const scannerStatusText = document.getElementById('scanner-status-text');
function updateScannerButtonVisibility() {
  const scannerButton = document.getElementById('btn-open-scanner');
  if (!scannerButton) return;
  scannerButton.classList.add('hidden');
}

function setScannerStatus(message) {
  if (scannerStatusText) scannerStatusText.textContent = message;
}

try {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    window.isCameraAvailable = false;
  }

  initScannerEngine({
    onScanSuccess: handleMhdBarcodeScan,
    onScanError: ({ title, message, icon }) => showHUD(title, message, icon),
    onStatusChange: ({ message, status }) => {
      if (message) setScannerStatus(message);
      if (status) handleMhdScannerStatus({ status });
    },
    onSound: playClickSound,
    elements: {
      scannerOverlay,
      previewVideo,
      quaggaReader,
      html5Reader,
      scannerManualEntry,
      btnManualBarcode,
      manualBarcodeInput,
    },
  });
} catch (err) {
  window.isCameraAvailable = false;
  console.warn('[CharcuLogic Scanner] Scanner-Initialisierung beim Boot abgefangen:', err);
}
// --- SERVICE WORKER REGISTRIERUNG (PWA) ---
let updateAvailable = false;
let serviceWorkerRegistration = null;
let refreshingForSwUpdate = false;

/** ISO-Zeitstempel des App-Stands – bei jedem Release mit CACHE_NAME in sw.js anheben. */
const APP_RELEASE_AT = '2026-11-05T14:20:00+01:00';
const LAST_APP_UPDATE_STORAGE_KEY = 'charculogic.lastAppUpdateAt';
const APP_STAND_STORAGE_KEY = 'charculogic.appStandReleasedAt';

function formatAppUpdateStamp(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function readStoredAppUpdateAt() {
  try {
    return localStorage.getItem(LAST_APP_UPDATE_STORAGE_KEY) || '';
  } catch (_) {
    return '';
  }
}

function rememberAppStand(releasedAt) {
  if (!releasedAt) return;
  try {
    const previousStand = localStorage.getItem(APP_STAND_STORAGE_KEY) || '';
    if (previousStand !== releasedAt) {
      localStorage.setItem(APP_STAND_STORAGE_KEY, releasedAt);
      const stored = localStorage.getItem(LAST_APP_UPDATE_STORAGE_KEY);
      const storedMs = Date.parse(stored || '');
      const releasedMs = Date.parse(releasedAt);
      if (!Number.isFinite(storedMs) || (Number.isFinite(releasedMs) && releasedMs > storedMs)) {
        localStorage.setItem(LAST_APP_UPDATE_STORAGE_KEY, releasedAt);
      }
    }
  } catch (_) { /* private mode / blocked storage */ }
}

function resolveAppUpdateIso(swReleasedAt) {
  const releasedAt = swReleasedAt || APP_RELEASE_AT;
  const stored = readStoredAppUpdateAt();
  const releasedMs = Date.parse(releasedAt);
  const storedMs = Date.parse(stored || '');
  if (Number.isFinite(storedMs) && Number.isFinite(releasedMs)) {
    return storedMs >= releasedMs ? stored : releasedAt;
  }
  return stored || releasedAt;
}

function renderAppUpdateInfo(swReleasedAt) {
  const textEl = document.getElementById('app-update-info-text');
  const releasedAt = swReleasedAt || APP_RELEASE_AT;
  rememberAppStand(releasedAt);
  const stamp = formatAppUpdateStamp(resolveAppUpdateIso(releasedAt));
  if (textEl) {
    textEl.textContent = stamp
      ? `Zuletzt aktualisiert: ${stamp}`
      : 'Zuletzt aktualisiert: noch unbekannt';
  }
  const infoEl = document.getElementById('app-update-info');
  if (infoEl) {
    infoEl.title = `App-Stand ${formatAppUpdateStamp(releasedAt) || releasedAt}`;
    infoEl.hidden = true;
  }
  refreshSyncDetailsPopoverContent();
}

function requestServiceWorkerVersion() {
  if (!navigator.serviceWorker?.controller) {
    renderAppUpdateInfo(APP_RELEASE_AT);
    return;
  }
  try {
    navigator.serviceWorker.controller.postMessage({ type: 'GET_SW_VERSION' });
  } catch (_) {
    renderAppUpdateInfo(APP_RELEASE_AT);
  }
}

function isUpdateToastDismissedThisSession() {
  try {
    return sessionStorage.getItem(UPDATE_TOAST_DISMISSED_SESSION_KEY) === '1';
  } catch (_) {
    return false;
  }
}

function markUpdateToastDismissedThisSession() {
  try {
    sessionStorage.setItem(UPDATE_TOAST_DISMISSED_SESSION_KEY, '1');
  } catch (_) { /* private mode / blocked storage */ }
}

function clearUpdateToastDismissedThisSession() {
  try {
    sessionStorage.removeItem(UPDATE_TOAST_DISMISSED_SESSION_KEY);
  } catch (_) { /* private mode / blocked storage */ }
}

function showUpdateToast() {
  if (isUpdateToastDismissedThisSession()) return;
  const toast = document.getElementById('update-toast');
  if (toast) toast.classList.add('is-visible');
}

function hideUpdateToast({ rememberDismiss = false } = {}) {
  if (rememberDismiss) markUpdateToastDismissedThisSession();
  const toast = document.getElementById('update-toast');
  if (toast) toast.classList.remove('is-visible');
}

async function clearLocalAppCaches() {
  navigator.serviceWorker?.controller?.postMessage?.({ type: 'CLEAR_APP_CACHES' });
  if (!('caches' in window)) return;
  const keys = await caches.keys();
  await Promise.all(keys.map((key) => caches.delete(key)));
}

async function activateWaitingServiceWorker() {
  const registration = serviceWorkerRegistration
    || await navigator.serviceWorker?.getRegistration?.();
  const waitingWorker = registration?.waiting;
  if (!waitingWorker) return false;
  return new Promise((resolve) => {
    let resolved = false;
    const finish = () => {
      if (resolved) return;
      resolved = true;
      resolve(true);
    };
    navigator.serviceWorker.addEventListener('controllerchange', finish, { once: true });
    waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    setTimeout(finish, 1500);
  });
}

async function refreshAppFromNetwork() {
  refreshingForSwUpdate = true;
  try {
    try {
      localStorage.setItem(LAST_APP_UPDATE_STORAGE_KEY, new Date().toISOString());
    } catch (_) { /* private mode / blocked storage */ }
    const registration = serviceWorkerRegistration
      || await navigator.serviceWorker?.getRegistration?.();
    await registration?.update?.();
    await activateWaitingServiceWorker();
    await clearLocalAppCaches();
  } catch (err) {
    console.warn('[CharcuLogic SW] Manuelle Aktualisierung konnte Cache/Worker nicht vollstaendig erneuern:', err);
  }
  window.location.reload();
}

function applyUpdate(force) {
  if (!force && isUiDirty) {
    const confirmOverlay = document.createElement('div');
    confirmOverlay.className = 'pin-modal-overlay active';
    confirmOverlay.innerHTML = `
      <div class="pin-modal" style="max-width:340px;text-align:center;padding:28px 20px;">
        <h3 style="margin:0 0 10px;">Ungespeicherte Änderungen</h3>
        <p style="font-size:14px;color:var(--text-secondary);margin:0 0 20px;">
          Wenn du jetzt aktualisierst, gehen deine offenen Eingaben verloren.
        </p>
        <div style="display:flex;gap:10px;justify-content:center;">
          <button type="button" class="btn" id="update-confirm-cancel"
            style="flex:1;min-height:44px;">Abbrechen</button>
          <button type="button" class="btn btn-primary" id="update-confirm-ok"
            style="flex:1;min-height:44px;background:var(--danger);">Trotzdem aktualisieren</button>
        </div>
      </div>`;
    document.body.appendChild(confirmOverlay);
    document.getElementById('update-confirm-cancel')?.addEventListener('click', () => confirmOverlay.remove());
    document.getElementById('update-confirm-ok')?.addEventListener('click', () => {
      confirmOverlay.remove();
      applyUpdate(true);
    });
    return;
  }
  clearUpdateToastDismissedThisSession();
  hideUpdateToast();
  refreshAppFromNetwork();
}

document.getElementById('update-toast-btn')?.addEventListener('click', () => {
  if (typeof window.forceAppUpdate === 'function') {
    window.forceAppUpdate();
    return;
  }
  applyUpdate(false);
});
document.getElementById('update-toast-dismiss')?.addEventListener('click', () => {
  hideUpdateToast({ rememberDismiss: true });
});
document.getElementById('app-refresh-btn')?.addEventListener('click', () => applyUpdate(false));

document.getElementById('version-changelog-modal')?.addEventListener('click', (event) => {
  if (event.target?.closest?.('[data-changelog-dismiss]')) {
    const modal = document.getElementById('version-changelog-modal');
    if (!modal) return;
    modal.classList.remove('is-open');
    window.setTimeout(() => {
      modal.hidden = true;
    }, 200);
  }
});

renderAppUpdateInfo(APP_RELEASE_AT);

if ('serviceWorker' in navigator) {
  // Neuer SW (skipWaiting + clientsClaim) übernimmt sofort — Seite neu laden,
  // sobald keine offenen Eingaben blockieren. Erste Aktivierung (kein vorheriger
  // Controller) darf nicht neu laden, sonst Reload-Schleife.
  let hadSwController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadSwController) {
      hadSwController = true;
      return;
    }
    if (refreshingForSwUpdate) return;
    if (isUiDirty) {
      updateAvailable = true;
      showUpdateToast();
      return;
    }
    refreshingForSwUpdate = true;
    window.location.reload();
  });

  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type !== 'SW_VERSION') return;
    renderAppUpdateInfo(event.data.releasedAt || APP_RELEASE_AT);
  });

  window.addEventListener('load', () => {
    initAppVersionUi();

    navigator.serviceWorker.register('./sw.js?v=20261202-product-master-tenant-v1')
      .then((reg) => {
        serviceWorkerRegistration = reg;
        console.log('[CharcuLogic SW] Registriert, Scope:', reg.scope);
        requestServiceWorkerVersion();

        // Periodisch nach Updates suchen (PWA auf Laden-iPhones).
        try {
          reg.update?.();
          window.setInterval(() => {
            reg.update?.().catch(() => {});
          }, 15 * 60 * 1000);
        } catch (_) { /* noop */ }

        if (reg.installing) {
          console.info('[CharcuLogic SW] Neuer SW wird installiert...');
          if (qaState.active) qaState.log('SW: Neuer Worker wird installiert');
        }

        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }

        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          console.info('[CharcuLogic SW] Update gefunden, neuer Worker installiert sich.');
          if (qaState.active) qaState.log('SW: Update erkannt, Installation läuft');

          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              updateAvailable = true;
              // skipWaiting läuft im SW bereits — falls noch waiting: nachstoßen.
              if (reg.waiting) {
                reg.waiting.postMessage({ type: 'SKIP_WAITING' });
              }
              if (isUiDirty) {
                console.info('[CharcuLogic SW] Neuer Worker bereit — Update-Banner (Eingaben offen).');
                if (qaState.active) qaState.log('SW: Update bereit, Banner sichtbar');
                showUpdateToast();
              } else {
                console.info('[CharcuLogic SW] Neuer Worker bereit — übernimmt sofort.');
                if (qaState.active) qaState.log('SW: Update übernimmt sofort');
              }
            }
          });
        });
      })
      .catch((err) => console.warn('[CharcuLogic SW] Registrierung fehlgeschlagen:', err));
  });
} else {
  window.addEventListener('load', () => {
    initAppVersionUi();
  });
}

// Initialer Render & Firebase-Start
async function bootstrapAuthenticatedApp() {
  try {
    await waitForFirebaseCore();
  } catch (err) {
    setSyncStatus('offline');
    console.error('[CharcuLogic Auth] Firebase-Core nicht bereit:', err);
    showHUD('HofSync wird initialisiert', 'Mandantendaten konnten noch nicht geladen werden.', '!');
    return;
  }

  if (await handleAuthUrlResetIfRequested()) return;

  if (typeof window.applyResolvedBranding === 'function') {
    window.applyResolvedBranding(window.resolveEffectiveTenantId?.());
  } else {
    applyBranding();
  }

  try {
    await initAppCheckModule();
  } catch (err) {
    console.error('[CharcuLogic AppCheck] Initialisierung fehlgeschlagen:', err);
    showAdminDevHint(
      'Admin-Hinweis: App Check fehlt',
      'KI-Scanner und PIN-Pruefung sind erst nach App-Check-Konfiguration aktiv.',
    );
  }

  await initAuthModule(firebase, db, { showHUD });
  if (isAuthLoopBreakerActive()) {
    hideAppShellForAuthLockdown();
  }

  // Expliziter Login-Wunsch von /dev-dashboard (Fallback → /?login=1).
  try {
    const loginWanted = new URLSearchParams(window.location.search).get('login') === '1';
    if (loginWanted && !isDevDashboardRoute()) {
      window.history.replaceState({}, '', window.location.pathname || '/');
      window.promptLogin?.('Mit Betriebs-Admin- oder Super-Admin-Konto anmelden.');
    }
  } catch (_) { /* noop */ }

  // /dev-dashboard: Login-Gate sticky halten — nie waitForAuthReady ohne Timeout (Weißfläche).
  if (isDevDashboardRoute()) {
    window.__charculogicDevDashboardReady = false;
    showDevDashboardLoginRequired();

    // Früh binden: dieser Pfad returnt vor dem normalen initTeamConfigModule weiter unten.
    initTeamConfigModule(db, {
      tenantId: getAuthContext()?.tenantId || '',
      getFirebase: () => firebase,
    });

    const stayOnLoginGate = () => {
      window.__charculogicDevDashboardReady = false;
      showDevDashboardLoginRequired();
    };

    const tryEnterDashboard = async (user, session) => {
      if (!user?.uid || !session?.tenantId) {
        stayOnLoginGate();
        return false;
      }
      try {
        initTeamConfigModule(db, {
          tenantId: session.tenantId,
          getFirebase: () => firebase,
        });
        const ok = await initDevDashboard(db, { currentUser: user, authContext: session });
        if (!ok) stayOnLoginGate();
        return ok;
      } catch (err) {
        console.error('[CharcuLogic] Dev-Dashboard-Start fehlgeschlagen:', err);
        stayOnLoginGate();
        return false;
      }
    };

    const onAuthChanged = (event) => {
      const nextSession = event?.detail || getAuthContext();
      const currentUser = firebase.auth?.()?.currentUser || null;
      void tryEnterDashboard(currentUser, nextSession);
    };
    window.addEventListener('charculogic:auth-changed', onAuthChanged);
    window.addEventListener('charculogic:auth-required', () => {
      // Nicht erneut das Fallback über das Login-Formular legen.
      if (window.__charculogicLoginPromptOpen) return;
      stayOnLoginGate();
    });

    const restoredUser = await waitForFirebaseUser(2000);
    let authSession = getAuthContext();
    if (restoredUser && !authSession) {
      authSession = await waitForAuthReadyOrNull(2500);
    }

    if (restoredUser && authSession?.tenantId) {
      await tryEnterDashboard(restoredUser, authSession);
    } else {
      stayOnLoginGate();
    }

    updateSyncIndicator();
    return;
  }

  const authSession = await waitForAuthReady();
  if (typeof window.applyResolvedBranding === 'function') {
    window.applyResolvedBranding(authSession.tenantId);
  } else {
    applyBranding();
  }
  // Branding-Rebuild darf Cache-Module nicht verlieren (sonst FOUC vor Firestore).
  bootCachedModuleVisibility();
  setGlobalTenantId(authSession.tenantId);
  await loadTenantEnabledModules(db, authSession.tenantId);
  await loadRoleModuleDefaults(db, authSession.tenantId);
  await loadTenantShopSettings(db, authSession.tenantId);
  window.__hofsyncModulesPending = false;
  applyFixedTerminalSettings();
  applyModuleVisibilityIfChanged(window.BRANDING, { force: true });

  bindTenantModuleConfigListener(authSession.tenantId);
  syncFirebaseEmployeeSession(authSession);
  applyRoleBasedUi(authSession);
  showInitialTab();
  refreshRetterBoxModule();
  bindOfficeAccessLock();
  bindAdminHeaderDropdown();
  consumeTenantAdminRedirectToast();
  window.addEventListener('charculogic:auth-changed', (event) => {
    const nextSession = event.detail || getAuthContext();
    if (!enforceTenantAdminRouteOrLeave(nextSession)) return;
    if (typeof window.applyResolvedBranding === 'function') {
      window.applyResolvedBranding(nextSession?.tenantId);
    }
    // Nach Branding-Rebuild sofort Cache anwenden — nicht Branding-Defaults in die Nav.
    bootCachedModuleVisibility();
    if (nextSession?.tenantId) {
      setGlobalTenantId(nextSession.tenantId);
      void loadTenantEnabledModules(db, nextSession.tenantId)
        .then(() => loadRoleModuleDefaults(db, nextSession.tenantId))
        .then(() => loadTenantShopSettings(db, nextSession.tenantId))
        .then(() => {
          window.__hofsyncModulesPending = false;
          applyFixedTerminalSettings();
          applyModuleVisibilityIfChanged(window.BRANDING, { force: true });
          bindTenantModuleConfigListener(nextSession.tenantId);
          ensureActiveTabAllowed();
        });
    } else {
      applyModuleVisibilityIfChanged(window.BRANDING);
    }
    applyRoleBasedUi(nextSession);
    syncFirebaseEmployeeSession(nextSession);
    refreshRetterBoxModule();
    purgeInvalidProfileSession(window.BRANDING);
    ensureActiveTabAllowed();
    startTenantLiveDataListeners();
    if (nextSession?.tenantId) {
      initRemoteReloadWatcher(db, { tenantId: nextSession.tenantId });
    }
  });
  applyFixedTerminalSettings();
  purgeInvalidProfileSession(window.BRANDING);
  expireProfileSessionIfIdle(window.BRANDING);
  const terminalEmployeeName = readActiveEmployee();
  const tenantId = getGlobalTenantId();

  const recipeModuleEnabled = isTenantModuleEnabled('kitchen', window.BRANDING);
  if (recipeModuleEnabled) {
    initProductionModule(db, writeFirestoreDocOrQueue, { playClickSound, playFeedbackSound }, showHUD, {
      tenantId,
      getFirebase: () => firebase,
      onFormSaved: (fieldIds) => clearDirty(fieldIds),
      restoreDraftFields,
      getAuditActorName: () => readActiveEmployee() || resolveFirebaseEmployeeName(authSession),
    });
  } else {
    disableProductionModule();
  }

  if (isTenantModuleEnabled('averyLabels', window.BRANDING)) {
    initAveryLabelsModule();
  } else {
    disableAveryLabelsModule();
  }

  initMhdModule(db, { writeOrQueueFirestore: writeFirestoreDocOrQueue, addPendingSync }, { playFeedbackSound, playClickSound }, {
    showHUD,
    verifyAdminAction,
    tenantId,
    appsScriptWebAppUrl,
    getFirebase: () => firebase,
    isFirebaseReady: () => firebaseReady,
    scannerAPI: {
      openScanner,
      closeScanner,
      resumeScannerListening,
      isScannerOverlayOpen,
    },
    terminalEmployeeName,
    addRetterBoxCandidate,
    onFormSaved: (fieldIds) => clearDirty(fieldIds),
    restoreDraftFields,
  });
  startMhdLiveSync();
  initDiscountMatrixUi().catch((err) => {
    console.warn('[CharcuLogic Rabatt] Matrix-Karte konnte nicht geladen werden:', err);
  });
  initRetterBoxModule(db, {
    tenantId,
    getFirebase: () => firebase,
    writeOrQueueFirestore: writeFirestoreDocOrQueue,
    showHUD,
    getMhdProducts,
  });
  initHaccpModule(db, writeFirestoreDocOrQueue, showHUD, verifyAdminAction, {
    tenantId,
    getFirebase: () => firebase,
    playClickSound,
    onFormSaved: (fieldIds) => clearDirty(fieldIds),
    restoreDraftFields,
  });

  initTraceabilityModule(db, writeFirestoreDocOrQueue, showHUD, {
    tenantId,
    getFirebase: () => firebase,
    getCurrentUserId: () => firebase.auth?.().currentUser?.uid || getAuthContext()?.uid || '',
  });

  initTeamboardModule(db, {
    tenantId,
    getFirebase: () => firebase,
    showHUD,
    playClickSound,
  });
  initCustomerOrdersModule(db, {
    tenantId,
    getFirebase: () => firebase,
  });
  initTeamConfigModule(db, {
    tenantId,
    getFirebase: () => firebase,
  });
  initQuickAlertModule(db, {
    tenantId,
    getFirebase: () => firebase,
  });
  initCutGlossaryModule();
  initCounterRecipesModule();
  refreshTeamboardAdminPanel();
  refreshAdminTeamConfigPanel();
  syncPushRegistration();
  initGermanDateInputs(document);

  purgeInvalidProfileSession(window.BRANDING);
  expireProfileSessionIfIdle(window.BRANDING);
  if (!isFirebaseRoleAuth(window.BRANDING)) {
    bindEmployeeInactivityTracker();
    if (isProfileEmployeeAuth(window.BRANDING)) {
      await ensureTenantFirebaseAuth(window.BRANDING);
      if (INVENTORY_PROFILE_TABS.has(AppState.activeTab)) {
        await requireProfileSessionForInventory();
      }
    }
    // Soft-Lock: ohne persönlichen Namen muss das Modal sofort aufpoppen.
    await ensureSoftLockEmployeeSelected();
    const activeProfile = readActiveEmployee();
    if (activeProfile) {
      applyRoleBasedUi(authSession);
      applyProfileKitchenRestrictions();
      if (isAdvancedKaeseUpgradeEnabled(window.BRANDING) && isProfileEmployeeAuth(window.BRANDING)) {
        await maybeShowBulletinAckInterceptor(activeProfile, window.BRANDING);
      }
    }
  } else {
    syncFirebaseEmployeeSession(authSession);
  }

  // Fixed-Terminal: kein zweiter showPreferredStartTab — showInitialTab lief bereits einmal.
  updateSyncIndicator();
  startTenantLiveDataListeners();
  initRemoteReloadWatcher(db, { tenantId });
  if (recipeModuleEnabled) {
    loadRecipesFromCloud();
    loadProductionBatchesFromCloud();
  }
  await flushPendingSyncs();
  flushErrorTelemetry();
  subscribeFleischpreise();
  refreshWrsMeatPriceAdminButton();
  refreshSyncConnectivityUi();
}

// ============================================================================
// QA STRESS-TEST PANEL (localhost / 127.0.0.1 only — zero overhead in prod)
// ============================================================================

function initQaPanel() {
  const host = window.location.hostname;
  if (host !== 'localhost' && host !== '127.0.0.1') return;

  const panel = document.getElementById('qa-test-panel');
  if (!panel) return;
  panel.style.display = '';

  const toggle = document.getElementById('qa-panel-toggle');
  const logEl = document.getElementById('qa-log');
  const toggleLatency = document.getElementById('qa-toggle-latency');
  const toggleTeardown = document.getElementById('qa-toggle-teardown');
  const btnInjectStale = document.getElementById('qa-btn-inject-stale');
  const btnInjectBadSchema = document.getElementById('qa-btn-inject-bad-schema');

  qaState.active = true;
  qaState.log = (msg) => {
    if (logEl) {
      const ts = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      logEl.textContent = `[${ts}] ${msg}`;
    }
    console.info(msg);
  };

  toggle?.addEventListener('click', () => panel.classList.toggle('is-open'));

  toggleLatency?.addEventListener('change', () => {
    qaState.latency = toggleLatency.checked;
    qaState.log(qaState.latency ? 'Latenz (5s) aktiviert' : 'Latenz deaktiviert');
  });

  toggleTeardown?.addEventListener('change', () => {
    qaState.teardown = toggleTeardown.checked;
    qaState.log(qaState.teardown ? 'Netzwerk-Abreißer aktiv' : 'Netzwerk-Abreißer deaktiviert');
  });

  btnInjectStale?.addEventListener('click', () => {
    const staleTimestamp = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
    const tenantId = getGlobalTenantId() || 'qa-tenant';
    const staleEntry = {
      _syncType: 'firestore-doc',
      _collectionPath: `tenants/${tenantId}/haccp_logs`,
      _docId: `qa-stale-haccp-${Date.now().toString(36)}`,
      _op: 'set',
      _queuedAt: Date.now() - 72 * 60 * 60 * 1000,
      _id: `qa-${crypto.randomUUID?.() || Date.now()}`,
      data: {
        logTyp: 'temperatur',
        deviceId: 'qa-test-device',
        deviceName: 'QA Stale Device',
        bereich: 'QA',
        wert: 4.2,
        einheit: '°C',
        status: 'ok',
        tenantId,
        datum: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString().slice(0, 10),
        createdAt: staleTimestamp,
      },
    };
    addPendingSync(staleEntry);
    qaState.log(`Stale HACCP-Payload injiziert (createdAt: ${staleTimestamp.slice(0, 19)})`);
  });

  btnInjectBadSchema?.addEventListener('click', () => {
    const tenantId = getGlobalTenantId() || 'qa-tenant';
    const badEntry = {
      _syncType: 'firestore-doc',
      _collectionPath: `tenants/${tenantId}/mhd_liste`,
      _docId: `qa-bad-schema-${Date.now().toString(36)}`,
      _op: 'set',
      _queuedAt: Date.now(),
      _id: `qa-${crypto.randomUUID?.() || Date.now()}`,
      data: {
        name: '',
        produkt: '',
        qty: -5,
        mhd: '2026-06-15',
        kategorie: '🥛MoPro',
        tenantId,
        illegalField: 'should-be-blocked-by-rules',
        createdAt: new Date().toISOString(),
      },
    };
    addPendingSync(badEntry);
    qaState.log('Bad-Schema MHD-Payload injiziert (leerer Name, negativer qty, illegales Feld)');
  });

  qaState.log('QA-Panel bereit');
}
initQaPanel();

if (typeof window.applyResolvedBranding === 'function') {
  window.applyResolvedBranding(window.resolveEffectiveTenantId?.());
} else {
  applyBranding();
}

if (!EMERGENCY_LOGOUT_REQUESTED) {
  void firebaseCoreReadyPromise.then(() => initWrsModule()).catch((err) => {
    console.warn('[CharcuLogic WRS] Modul-Start nach Firebase-Core fehlgeschlagen:', err);
  });

  bootstrapAuthenticatedApp().catch((err) => {
    refreshSyncConnectivityUi();
    console.error('[CharcuLogic Auth] App-Start nach Auth fehlgeschlagen:', err);
    showHUD('HofSync wird initialisiert', 'Mandantendaten konnten noch nicht geladen werden.', '!');
  });
}
