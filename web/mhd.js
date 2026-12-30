// MHD-, Bestands- und Wareneingangs-Modul
// ARCH-GUARD: Daten-Loader (loadMhdFromCloud, Live-Sync, …) dürfen NIEMALS
// showTab / switchTab / showPreferredStartTab / showInitialTab aufrufen —
// nur lokalen State und den eigenen View-Container aktualisieren.
// Wareneingang-UI-Helfer: receiving.js · Finalize-Regeln: receiving-finalize.js

import { formatIsoToGerman, initGermanDateInputs, parseGermanDateToIso, readGermanDateField, setGermanDateField } from './date-input.js';
import { flushPendingSyncs, getPendingSyncs, isPermissionDeniedError } from './sync.js';
import {
  getGlobalTenantId,
  getTenantCollection,
  canonicalTenantId,
  normalizeTenantId,
  setGlobalTenantId,
} from './tenant-db.js';
import {
  hydrateProductMasterFromFirestore,
  getProductMasterStorageKey,
  persistProductMasterToFirestore,
  writeLocalProductMasterEntry,
} from './product-master.js';
import { isOfficeUser } from './auth.js';
import { loadCatalogEanIndex, lookupCatalogEan } from './catalog-ean.js';
import { cleanScannedBarcode as normalizeBarcodeScan, parseBarcodeScan } from './barcode-normalize.js';
import {
  buildDeliveryReviewListHtml,
  buildReceivingItemCardHtml,
  closeReceivingMhdEditor,
  closeReceivingQtyNumpad,
  formatHaccpMeatTempWarning,
  getHaccpTempLimitForCategory,
  inferReceivingCategoryFromProductName,
  isBioSchweinZukaufCategory,
  isLohnschlachtungGefluegelCategory,
  isLohnschlachtungRindCategory,
  isMetzMeatTemperatureCategory,
  isStrictHaccpTemperatureRequired,
  METZ_DEFAULT_CATEGORY,
  normalizeDeliveryArea,
  normalizeMetzReceivingCategory,
  openReceivingItemMhdEditor,
  openReceivingQtyNumpad,
  hasReceivingItemMhd,
  parseReceivingQuickMhdInput,
  readLastDeliveryArea,
  RECEIVING_DUPLICATE_SCAN_MS,
  RECEIVING_SCAN_MHD_EMPTY,
  RECEIVING_SMART_CATEGORIES,
  receivingModeToDeliveryArea,
  resolveMetzTraceLot,
  resolveReceivingScanCategory,
  shiftIsoDateByDays,
  shouldMergeDuplicateReceivingScan,
  sortDeliveryItemsLifo,
  writeLastDeliveryArea,
  deliveryAreaToReceivingMode,
  defaultSuppliersForArea,
} from './receiving.js';
import {
  buildFinalizePhaseFailureCopy,
  buildMissingMhdFinalizeMessage,
  mergeMhdQuantityForDelivery,
  shouldBlockDeliveryFinalizeForMissingMhd,
} from './receiving-finalize.js';
import { logAndMapOperatorError } from './operator-errors.js';
import { logReceivingTemperatureCheck } from './haccp.js';
import {
  clearLmivPendingLocal,
  prefillChargenDokuFromReceiving,
  stashLmivPendingFromReceiving,
} from './traceability.js';
import { resolveEmployeeByPin, verifyMeisterPin } from './team-config.js';
import {
  ACTIVE_EMPLOYEE_STORAGE_KEY,
  readScopedLocalStorageValue,
  scopedTeamboardStorageKey,
  writeScopedLocalStorageValue,
} from './teamboard-storage.js';
import { sanitizeProductName, composeProductDisplayTitle } from './utils.js';
import {
  getMhdActionShortLabel,
  getMhdActionStyle,
  getMhdActionWindowUpperLimit,
  mapMhdActionKeyToStatus,
  resolveMhdActionKey,
} from './mhd-rabatt.js';
import {
  getMhdCategoryFilterLabel,
  getMhdMonitorHorizonDays,
  getMhdStammdatenBucket,
  getMhdUrgencyBucketId,
  getMhdUrgencyBucketLabel,
  matchesMhdMonitorGroupFilter,
  matchesMhdMonitorHorizonDays,
  resolveMhdCategoryFilter,
  sortMhdProductsForMonitor as sortMhdProductsForMonitorPure,
} from './mhd-monitor-filter.js';
import { calculateDiscount, loadDiscountMatrix } from './discount-matrix.js';
import {
  assessMhdDatePlausibility,
  formatIsoDe as formatMhdGuardIsoDe,
} from './mhd-date-guard.js';
import {
  MHD_AUDIT_COLLECTION,
  buildMovementRecord,
  inferMovementAction,
} from './mhd-audit.js';
import { refreshMhdSlaUi } from './mhd-sla.js';
import {
  buildMhdCaptureCorrectionMetaParts,
  buildMhdQtyCorrectionFields,
  resolveMhdQtyCorrectedAt,
  resolveMhdRecordCreatedAt,
} from './mhd-record-meta.js';
import { readMhdCardUiSettings } from './admin-tenant-models.js';
import {
  validateDeliveryUploadFile,
  isPdfMimeType,
  ensureDeliveryNoteAuth,
} from './delivery-upload.js';
import { createHttpsCallable } from './firebase-functions.js';
import { waitForAppCheckReady } from './app-check.js';

function hasActiveFirebaseAuthUserForSelfHealing() {
  if (typeof window.hasActiveFirebaseAuthUser === 'function') {
    return window.hasActiveFirebaseAuthUser();
  }
  try {
    const firebaseApi = mhdState.getFirebase?.() || (typeof firebase !== 'undefined' ? firebase : null);
    return Boolean(firebaseApi?.apps?.length && firebaseApi.auth?.().currentUser);
  } catch (_) {
    return false;
  }
}

const mhdPermissionToastState = { lastAt: 0 };

function maybeResetOnFirestorePermissionError(err, context = '') {
  if (typeof window.isFirestorePermissionDeniedError !== 'function'
    || !window.isFirestorePermissionDeniedError(err)) {
    return false;
  }
  console.warn('[CharcuLogic MHD] Firestore-Zugriff verweigert — kein Auto-Logout', {
    context,
    code: err?.code,
    message: err?.message,
  });
  const now = Date.now();
  if (now - mhdPermissionToastState.lastAt >= 3500) {
    mhdPermissionToastState.lastAt = now;
    window.showToast?.(logAndMapOperatorError(err, 'mhd'), 'error');
  }
  return true;
}

const AUTH_LOOP_BREAKER_KEY = 'charculogic_auth_loop_breaker';

function canStartMhdFirestoreLiveSync() {
  try {
    if (sessionStorage.getItem(AUTH_LOOP_BREAKER_KEY) === 'true') return false;
  } catch (_) { /* noop */ }
  if (typeof window.canStartFirestoreLiveListeners === 'function') {
    return window.canStartFirestoreLiveListeners();
  }
  const authApi = mhdState.getFirebase?.()?.auth?.();
  return Boolean(authApi?.currentUser);
}

const HACCP_TEMP_LIMIT_C = 7.0;
const MHD_MONITOR_HORIZON_OPTIONS = [3, 7, 14, 21];
const MHD_MONITOR_DEFAULT_HORIZON_DAYS = 21;

const RECEIVING_FORM_IDS = [
  'we-supplier',
  'we-supplier-custom',
  'we-category',
  'we-category-quick',
  'we-temperature-head',
  'we-temperature',
  'we-klassifizierung',
  'we-schlachtdatum-rind',
  'we-schlachtdatum-poultry',
  'we-ohrmarke',
  'we-schlachtgewicht',
  'we-stueck-kisten',
  'we-lieferschein-nr',
  'we-gesamtgewicht',
  'we-ean',
  'we-product-name',
  'we-hersteller-zusatz',
  'we-product-manual',
  'we-qty',
  'we-mhd',
];

const SUPPLIER_SELECT_SONSTIGE = '__sonstige__';
const SUPPLIER_SELECT_SONSTIGE_LABEL = 'Sonstiger Lieferant…';

function currentDeliveryArea() {
  return receivingModeToDeliveryArea(getReceivingMode());
}

function currentSupplierOptions(area = currentDeliveryArea()) {
  const key = normalizeDeliveryArea(area);
  if (typeof window.getTenantSupplierNames === 'function') {
    const fromSettings = window.getTenantSupplierNames(key);
    if (Array.isArray(fromSettings) && fromSettings.length) return fromSettings;
  }
  const tenantId = canonicalTenantId(mhdState.tenantId || getGlobalTenantId());
  return defaultSuppliersForArea(key, tenantId);
}

function renderSupplierSelect(selectEl, area = currentDeliveryArea()) {
  if (!selectEl) return;
  const previous = selectEl.value;
  const emptyLabel = '-- Lieferant wählen --';
  selectEl.replaceChildren();
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = emptyLabel;
  selectEl.appendChild(empty);
  currentSupplierOptions(area).forEach((name) => {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name;
    selectEl.appendChild(option);
  });
  const other = document.createElement('option');
  other.value = SUPPLIER_SELECT_SONSTIGE;
  other.textContent = SUPPLIER_SELECT_SONSTIGE_LABEL;
  selectEl.appendChild(other);
  if ([...selectEl.options].some((option) => option.value === previous)) {
    selectEl.value = previous;
  } else {
    selectEl.value = '';
  }
}

function renderSupplierPickGrid(area = currentDeliveryArea()) {
  const grid = document.getElementById('supplier-pick-grid');
  if (!grid) return;
  grid.replaceChildren();
  currentSupplierOptions(area).forEach((name) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-primary supplier-pick-option';
    button.dataset.supplierPick = name;
    button.textContent = name;
    grid.appendChild(button);
  });
  const other = document.createElement('button');
  other.type = 'button';
  other.className = 'btn btn-secondary supplier-pick-option';
  other.dataset.supplierPick = SUPPLIER_SELECT_SONSTIGE;
  other.textContent = SUPPLIER_SELECT_SONSTIGE_LABEL;
  grid.appendChild(other);
}

function renderSupplierControls() {
  const area = currentDeliveryArea();
  renderSupplierSelect(document.getElementById('we-supplier'), area);
  renderSupplierPickGrid(area);
  syncSupplierCustomFieldVisibility();
}

window.addEventListener('charculogic:tenant-settings', () => renderSupplierControls());

let currentDeliveryItemBarcode = '';
let currentDeliveryItemProduct = '';

const DELIVERY_DRAFT_DB_NAME = 'charculogic-delivery-draft';
const DELIVERY_DRAFT_STORE = 'drafts';
const DELIVERY_DRAFT_KEY = 'active';

let currentDeliveryItems = [];
let currentDeliveryPhotos = [];
let activeEditingDraftId = null;
let activeFinalizeDeliveryId = null;
let pendingDeliveryDrafts = [];
let deliveryDraftsUnsubscribe = null;
/** Letzter Auto-Scan im Wareneingang (für 3s-Mengen-Merge). */
let lastReceivingAutoScan = null;
let scannerQuickAdjustBound = false;

const DELIVERY_STATUS_DRAFT = 'DRAFT_PENDING';
const DELIVERY_STATUS_COMPLETED = 'COMPLETED';
const DEFAULT_FINALIZE_LABEL = '💾 Gesamte Lieferung abschließen';
const DRAFT_FINALIZE_LABEL = '💾 Lieferung final abschließen';

// MHD-Bestand aus data/mhd_bestand.csv (aktive MoPro/Kühlware) + Trockenware-Tests
const mhdBestandSeed = [
  {"id": "1b334d1b", "ean": "4035626114509", "produkt": "b*Joghurt mild 1,8% Demeter Glas", "marke": "", "menge": 6, "tage": 0, "status": "aktiv"},
  {"id": "1f7c33ff", "ean": "4035626001137", "produkt": "b*Joghurt Pfirsich-Maracuja 3,5%", "marke": "", "menge": 4, "tage": 3, "status": "aktiv"},
  {"id": "f08c0f90", "ean": "4035626111614", "produkt": "b*Mozzarella Kugel, 100g", "marke": "", "menge": 1, "tage": 20, "status": "aktiv"},
  {"id": "04ec4037", "ean": "4035626114608", "produkt": "b*Vollmilch Demeter 3,8% Flasche", "marke": "", "menge": 6, "tage": 4, "status": "aktiv"},
  {"id": "5f537c22", "ean": "4026367043111", "produkt": "Bioland Harzer Natur", "marke": "", "menge": 5, "tage": 22, "status": "aktiv"},
  {"id": "e92183bc", "ean": "4260650730948", "produkt": "daikon kimchi (scharf)", "marke": "", "menge": 1, "tage": 22, "status": "aktiv"},
  {"id": "c331d90e", "ean": "4260712620002", "produkt": "Unbekannt", "marke": "", "menge": 12, "tage": 5, "status": "aktiv"},
  {"id": "66625d78", "ean": "3273227082587", "produkt": "Soja Alternative zu Quark Natur", "marke": "", "menge": 5, "tage": 6, "status": "aktiv"},
  {"id": "56dc1a34", "ean": "4035626114622", "produkt": "b*Milch Demeter 1,5% Flasche", "marke": "", "menge": 6, "tage": 6, "status": "aktiv"},
  {"id": "75482acb", "ean": "4035626100274", "produkt": "b*Vollmilch 3,7% Karton", "marke": "", "menge": 10, "tage": 9, "status": "aktiv"},
  {"id": "174d9a85", "ean": "4035626101394", "produkt": "b*Milch 1,5% Karton", "marke": "", "menge": 10, "tage": 9, "status": "aktiv"},
  {"id": "a1760838", "ean": "8008161501727", "produkt": "Ital. Landschinken Crudo", "marke": "", "menge": 1, "tage": 27, "status": "aktiv"},
  {"id": "81d2ea0d", "ean": "4035626000949", "produkt": "b*Schlagsahne 0,5 l Flasche", "marke": "", "menge": 6, "tage": 11, "status": "aktiv"},
  {"id": "ee5e72ba", "ean": "4030068015513", "produkt": "Putenschinken a.d. Putenbrust", "marke": "", "menge": 3, "tage": 11, "status": "aktiv"},
  {"id": "cf4e83fe", "ean": "4035626001243", "produkt": "b*Joghurt Mango-Vanille 3,5%", "marke": "", "menge": 6, "tage": 12, "status": "aktiv"},
  {"id": "bce6abf9", "ean": "4260100870019", "produkt": "Ziegen Frischkäse Natur 100g", "marke": "", "menge": 6, "tage": 13, "status": "aktiv"},
  {"id": "51599dc7", "ean": "4035661162770", "produkt": "b*Butter Süárahm", "marke": "", "menge": 10, "tage": 14, "status": "aktiv"},
  {"id": "4abec60a", "ean": "4260712620019", "produkt": "Natur Joghurt Bioland Schauhof", "marke": "", "menge": 12, "tage": 14, "status": "aktiv"},
  {"id": "7d790925", "ean": "4260100870033", "produkt": "Unbekannt", "marke": "", "menge": 6, "tage": 14, "status": "aktiv"},
  {"id": "253a679c", "ean": "4008471507031", "produkt": "Vanille-Pudding", "marke": "", "menge": 6, "tage": 15, "status": "aktiv"},
  {"id": "0e626c3b", "ean": "8008161501796", "produkt": "Ital. Mortadella", "marke": "", "menge": 5, "tage": 15, "status": "aktiv"},
  {"id": "7e76467f", "ean": "4004689500550", "produkt": "Frischcreme Lachs", "marke": "", "menge": 1, "tage": 32, "status": "aktiv"},
  {"id": "8b00c64a", "ean": "4008471491057", "produkt": "Sahnekefir auf Pflaume-Walnuss - Weidemilch", "marke": "", "menge": 6, "tage": 16, "status": "aktiv"},
  {"id": "77a14b03", "ean": "4260423370395", "produkt": "Wanda Frischkse Walnuss/Karamell", "marke": "", "menge": 4, "tage": 16, "status": "aktiv"},
  {"id": "5a7896be", "ean": "4260423370593", "produkt": "Freches Frollein Ziege Pepita Chili & Paprika", "marke": "", "menge": 4, "tage": 17, "status": "aktiv"},
  {"id": "dcccef8e", "ean": "4035626002356", "produkt": "b*Rahmjoghurt mild 10%", "marke": "", "menge": 6, "tage": 18, "status": "aktiv"},
  {"id": "86e77895", "ean": "8008161501772", "produkt": "Ital. Prosciutto Arrosto alle erbe", "marke": "", "menge": 6, "tage": 19, "status": "aktiv"},
  {"id": "4d4bd5fd", "ean": "4035626111645", "produkt": "b*Joghurt mild 3,5% Demeter Glas", "marke": "", "menge": 6, "tage": 19, "status": "aktiv"},
  {"id": "76360bc2", "ean": "4008471492894", "produkt": "Kefir mild 1,5%", "marke": "", "menge": 6, "tage": 19, "status": "aktiv"},
  {"id": "303a59ce", "ean": "4101530008811", "produkt": "Alpenmilch laktosefrei 1,5%", "marke": "", "menge": 10, "tage": 20, "status": "aktiv"},
  {"id": "9489c69f", "ean": "4008471514565", "produkt": "Reibekäse Gouda", "marke": "", "menge": 9, "tage": 37, "status": "aktiv"},
  {"id": "6026beb2", "ean": "4008471507383", "produkt": "Grieápudding Traditionell", "marke": "", "menge": 6, "tage": 22, "status": "aktiv"},
  {"id": "0f3f9c26", "ean": "4260423370302", "produkt": "Fanti das Schaf Fetacreme mit Paprika", "marke": "", "menge": 4, "tage": 22, "status": "aktiv"},
  {"id": "e866bbd0", "ean": "4260028360425", "produkt": "Hefepaste Bioreal", "marke": "", "menge": 12, "tage": 22, "status": "aktiv"},
  {"id": "86c537c1", "ean": "4035626113274", "produkt": "b*Schlagsahne 30% - im Becher", "marke": "", "menge": 10, "tage": 23, "status": "aktiv"},
  {"id": "82512cb0", "ean": "4008471491002", "produkt": "Sahnekefir auf Himbeere - Weidemilch", "marke": "", "menge": 6, "tage": 23, "status": "aktiv"},
  {"id": "47f62a7a", "ean": "4104060027659", "produkt": "Lassi Mango 3,5%", "marke": "", "menge": 10, "tage": 24, "status": "aktiv"},
  {"id": "27c55441", "ean": "4000915029116", "produkt": "Tortellini mit Käse und Tomaten", "marke": "", "menge": 8, "tage": 41, "status": "aktiv"},
  {"id": "52035b03", "ean": "8714685903373", "produkt": "Hummus Pikant", "marke": "", "menge": 3, "tage": 41, "status": "aktiv"},
  {"id": "063e4e0b", "ean": "3254550032807", "produkt": "Camembert D'Isigny", "marke": "", "menge": 3, "tage": 25, "status": "aktiv"},
  {"id": "e525c45c", "ean": "3296651110671", "produkt": "Brillat Savarin IGP Affin‚, 5x100g", "marke": "", "menge": 6, "tage": 25, "status": "aktiv"},
  {"id": "189a21aa", "ean": "4032277012512", "produkt": "Wheaty Vegane Merguez 2.0", "marke": "", "menge": 2, "tage": 42, "status": "aktiv"},
  {"id": "eb200efc", "ean": "4035661162107", "produkt": "b*Speisequark/Topfen Vollfettstufe 40%", "marke": "", "menge": 6, "tage": 26, "status": "aktiv"},
  {"id": "aaad2039", "ean": "4035626002035", "produkt": "b*Skyr Natur", "marke": "", "menge": 12, "tage": 26, "status": "aktiv"},
  {"id": "ef280971", "ean": "4035626001205", "produkt": "b*Joghurt Stracciatella 3,5%", "marke": "", "menge": 6, "tage": 26, "status": "aktiv"},
  {"id": "fa9b619d", "ean": "4028332323013", "produkt": "Kreta Frische Creme", "marke": "", "menge": 6, "tage": 26, "status": "aktiv"},
  {"id": "086b7d7d", "ean": "4027468000010", "produkt": "Meerrettich", "marke": "", "menge": 3, "tage": 43, "status": "aktiv"},
  {"id": "28c7e466", "ean": "4104060025969", "produkt": "Lassi Himbeere 3,5%", "marke": "", "menge": 6, "tage": 27, "status": "aktiv"},
  {"id": "1492a62e", "ean": "4008471492115", "produkt": "Joghurt Mango-Vanille 3,8%", "marke": "", "menge": 6, "tage": 28, "status": "aktiv"},
  {"id": "d07997a2", "ean": "4035626002974", "produkt": "b*Speisequark/Topfen Magerstufe 0,1%", "marke": "", "menge": 6, "tage": 28, "status": "aktiv"},
  {"id": "5a1ce225", "ean": "4008471492122", "produkt": "Joghurt Pfirsich-Maracuja 3,8%", "marke": "", "menge": 6, "tage": 28, "status": "aktiv"},
  {"id": "4f9211c7", "ean": "4260423370197", "produkt": "Schani das Schaf Frischkäse Curry/Dattel", "marke": "", "menge": 4, "tage": 29, "status": "aktiv"},
  {"id": "709db0b0", "ean": "4008471507024", "produkt": "Schoko Pudding", "marke": "", "menge": 6, "tage": 29, "status": "aktiv"},
  {"id": "b6421662", "ean": "4035626001373", "produkt": "b*Schmand 24% - im Becher", "marke": "", "menge": 10, "tage": 29, "status": "aktiv"},
  {"id": "b4b076c0", "ean": "4260423370203", "produkt": "Kurt das Schaf Frischkäse Kräuter/Knoblauch", "marke": "", "menge": 4, "tage": 29, "status": "aktiv"},
  {"id": "594cf8f5", "ean": "8058056170910", "produkt": "La Rusticana - Pinsa Teig (2x250g)", "marke": "", "menge": 8, "tage": 29, "status": "aktiv"},
  {"id": "18a594b7", "ean": "4260423370265", "produkt": "Fanti das Schaf Fetacreme mit Paprika", "marke": "", "menge": 4, "tage": 29, "status": "aktiv"},
  {"id": "d3a6ea0d", "ean": "4260423370586", "produkt": "Freches Frollein Ziege Sweet Curry", "marke": "", "menge": 4, "tage": 29, "status": "aktiv"},
  {"id": "e7891c5b", "ean": "4008471507505", "produkt": "Milchreis Natur", "marke": "", "menge": 6, "tage": 30, "status": "aktiv"},
  {"id": "a8b8d181", "ean": "4008471505006", "produkt": "Weidemilchjoghurt ABC 3,8%", "marke": "", "menge": 6, "tage": 30, "status": "aktiv"},
  {"id": "5eeab4df", "ean": "4032277005231", "produkt": "Wheaty Vegane Chorizo Bratwurst", "marke": "", "menge": 4, "tage": 48, "status": "aktiv"},
  {"id": "352135b5", "ean": "4017194462220", "produkt": "Joghurt Natur mild 3,5%", "marke": "", "menge": 6, "tage": 31, "status": "aktiv"},
  {"id": "fecd22c1", "ean": "4008471497042", "produkt": "Joghurt Zitronencreme 7,5%", "marke": "", "menge": 6, "tage": 32, "status": "aktiv"},
  {"id": "9f7f5918", "ean": "4035626003018", "produkt": "b*Speisequark/Topfen halbfett 20%", "marke": "", "menge": 6, "tage": 33, "status": "aktiv"},
  {"id": "99086048", "ean": "4035626002554", "produkt": "b*Tofu geräuchert VEGANI", "marke": "", "menge": 8, "tage": 34, "status": "aktiv"},
  {"id": "ed2d3c58", "ean": "4260067150599", "produkt": "Griechischer Ziegen Weichkse mariniert", "marke": "", "menge": 3, "tage": 35, "status": "aktiv"},
  {"id": "f3ca6ef4", "ean": "4035626114585", "produkt": "b*Quarkzubereitung Magerstufe 0,3%", "marke": "", "menge": 6, "tage": 36, "status": "aktiv"},
  {"id": "67c40e88", "ean": "4000915029147", "produkt": "Tortelli mit Steinpilz", "marke": "", "menge": 6, "tage": 38, "status": "aktiv"},
  {"id": "00dd85bc", "ean": "4035661163395", "produkt": "b*Frischkäse Kräuter", "marke": "", "menge": 6, "tage": 40, "status": "aktiv"},
  {"id": "f22c0b52", "ean": "4260067150193", "produkt": "Original griechischer Feta, mariniert", "marke": "", "menge": 3, "tage": 43, "status": "aktiv"},
  {"id": "b979b73a", "ean": "4000915029154", "produkt": "Frische Tagliatelle - Bandnudeln", "marke": "", "menge": 8, "tage": 45, "status": "aktiv"},
  {"id": "1a3400b3", "ean": "4035661162336", "produkt": "b*Frischkäse Natur", "marke": "", "menge": 6, "tage": 47, "status": "aktiv"},
  {"id": "6509ef93", "ean": "4008471514558", "produkt": "Reibekäse Quattro formaggi", "marke": "", "menge": 10, "tage": 48, "status": "aktiv"},
  {"id": "eeb454e0", "ean": "4035661162756", "produkt": "b*Butter Sauerrahm", "marke": "", "menge": 16, "tage": 49, "status": "aktiv"},
  {"id": "75b29f3e", "ean": "9007833008440", "produkt": "Schafquark Natur", "marke": "", "menge": 6, "tage": 49, "status": "aktiv"},
  {"id": "f0b6c3d3", "ean": "4000915101027", "produkt": "Sahne Schmelzkäsezubereitung", "marke": "", "menge": 7, "tage": 66, "status": "aktiv"},
  {"id": "56163bcb", "ean": "8714685907531", "produkt": "Hummus", "marke": "", "menge": 6, "tage": 51, "status": "aktiv"},
  {"id": "3c8f7e7e", "ean": "4012359115003", "produkt": "Seidentofu", "marke": "", "menge": 6, "tage": 52, "status": "aktiv"},
  {"id": "4bb216a6", "ean": "4000915105049", "produkt": "Ravioli mit Rucola & Ricotta", "marke": "", "menge": 6, "tage": 52, "status": "aktiv"},
  {"id": "ee96b53d", "ean": "4260289422030", "produkt": "Veganes Hack", "marke": "", "menge": 3, "tage": 72, "status": "aktiv"},
  {"id": "78b44a59", "ean": "4028332320111", "produkt": "Weiáenhorner Kräutercreme", "marke": "", "menge": 6, "tage": 58, "status": "aktiv"},
  {"id": "30.107.754", "ean": "4032277002704", "produkt": "Wheaty Vegane Slices Chorizo", "marke": "", "menge": 7, "tage": 76, "status": "aktiv"},
  {"id": "1bec8093", "ean": "4018462160572", "produkt": "Sahne Meerrettich, kühlpflichtig", "marke": "", "menge": 4, "tage": 77, "status": "aktiv"},
  {"id": "13e88670", "ean": "4002724000775", "produkt": "Alsan-Bio Margarine", "marke": "", "menge": 11, "tage": 63, "status": "aktiv"},
  {"id": "f9c90408", "ean": "4000915104547", "produkt": "Pesto Bärlauch, frisch", "marke": "", "menge": 6, "tage": 65, "status": "aktiv"},
  {"id": "6f690d4c", "ean": "4000915103410", "produkt": "Frische Gnocchi Originale", "marke": "", "menge": 6, "tage": 72, "status": "aktiv"},
  {"id": "4d467113", "ean": "4012359111104", "produkt": "Räuchertofu klassik", "marke": "", "menge": 8, "tage": 73, "status": "aktiv"},
  {"id": "01b15aa1", "ean": "4002824150943", "produkt": "Landkrone Bio Veganer Block", "marke": "", "menge": 12, "tage": 86, "status": "aktiv"},
  {"id": "314c3241", "ean": "8710488933296", "produkt": "Rodekool - Chou rouge", "marke": "Kramer", "menge": 12, "tage": 103, "status": "aktiv"},
  {"id": "15c88445", "ean": "4012359113405", "produkt": "Black Forest Tofu", "marke": "", "menge": 8, "tage": 90, "status": "aktiv"},
  {"id": "10a7a952", "ean": "4012359113108", "produkt": "Räuchertofu Mandel-Sesam", "marke": "", "menge": 6, "tage": 90, "status": "aktiv"},
  {"id": "a9da5ab0", "ean": "4032277005279", "produkt": "Wheaty Veganes Virginia Steak", "marke": "", "menge": 5, "tage": 101, "status": "aktiv"},
  {"id": "1f7ec9a9", "ean": "4260254440014", "produkt": "Rote bete", "marke": "Nordseeküstengenuss", "menge": 6, "tage": 130, "status": "aktiv"},
  {"id": "d0bd2344", "ean": "4032277012499", "produkt": "Wheaty Super Griller 2.0", "marke": "", "menge": 5, "tage": 122, "status": "aktiv"},
  {"id": "badb19e2", "ean": "4000915104592", "produkt": "Aioli Classico", "marke": "", "menge": 6, "tage": 122, "status": "aktiv"},
  {"id": "ac0248ba", "ean": "4260289420418", "produkt": "Hafer Joghurt Natur Alternative", "marke": "", "menge": 6, "tage": 124, "status": "aktiv"},
  {"id": "74bc623d", "ean": "4260289420456", "produkt": "Hafer Joghurt Mango-Maracuja Alternative", "marke": "", "menge": 6, "tage": 125, "status": "aktiv"},
  {"id": "f0482acf", "ean": "4250073460027", "produkt": "Kräuter Baguette", "marke": "", "menge": 12, "tage": 128, "status": "aktiv"},
  {"id": "125d5ce4", "ean": "4035626111607", "produkt": "b*griechischer Feta g.U.", "marke": "", "menge": 6, "tage": 130, "status": "aktiv"},
  {"id": "e093b94f", "ean": "4032277012475", "produkt": "Wheaty Superhero Burger 2.0", "marke": "", "menge": 5, "tage": 136, "status": "aktiv"},
  {"id": "023946bc", "ean": "4000915103373", "produkt": "Crostello Brat- & Grillkäse mariniert", "marke": "", "menge": 12, "tage": 141, "status": "aktiv"},
  {"id": "2cda549a", "ean": "4035626103824", "produkt": "b*Hafer Jogh.altern. Natur VEGANI", "marke": "", "menge": 6, "tage": 145, "status": "aktiv"},
  {"id": "8f6165aa", "ean": "4015533054266", "produkt": "Smoothie Spinat Minze Spirulina", "marke": "", "menge": 5, "tage": 185, "status": "aktiv"},
  {"id": "ed9be2a1", "ean": "4026913162280", "produkt": "Schaf Feta PDO \"Der Grieche\"", "marke": "", "menge": 10, "tage": 188, "status": "aktiv"},
  {"id": "cdd61989", "ean": "4260669270831", "produkt": "Classic Kimchi", "marke": "", "menge": 6, "tage": 210, "status": "aktiv"},
  {"id": "eca28aa0", "ean": "4015533052361", "produkt": "RAW Kombucha Ingwer Lemongras", "marke": "", "menge": 10, "tage": 211, "status": "aktiv"},
  {"id": "64d55b5d", "ean": "4260669270022", "produkt": "Love craft Kraut - Kurkuma & Curry", "marke": "", "menge": 6, "tage": 218, "status": "aktiv"},
  {"id": "f7403999", "ean": "4015533054365", "produkt": "Smoothie Erdbeere Himbeere", "marke": "", "menge": 6, "tage": 260, "status": "aktiv"},
  {"id": "9e47eea5", "ean": "4260669270008", "produkt": "Love craft Kraut - Rote Beete & Ingwer", "marke": "", "menge": 6, "tage": 260, "status": "aktiv"},
  {"id": "c9cb095c", "ean": "4035626103510", "produkt": "b*Beeren Müsli", "marke": "", "menge": 6, "tage": 276, "status": "aktiv"},
  {"id": "4b6973e7", "ean": "4100570016237", "produkt": "Ayurvedische Ghee Butter", "marke": "", "menge": 6, "tage": 290, "status": "aktiv"},
  {"id": "c639c437", "ean": "4035626103602", "produkt": "b*Bircher Müsli", "marke": "", "menge": 6, "tage": 290, "status": "aktiv"},
  {"id": "1b7e16db", "ean": "4035626113410", "produkt": "b*Vollkorn Spaghetti", "marke": "", "menge": 12, "tage": 352, "status": "aktiv"},
  {"id": "833672ea", "ean": "4035661162527", "produkt": "b*Brat”l Olive", "marke": "", "menge": 6, "tage": 365, "status": "aktiv"},
  {"id": "c92affd9", "ean": "4051147009827", "produkt": "Apfelschmalz im Glas", "marke": "", "menge": 2, "tage": 438, "status": "aktiv"},
  {"id": "8c42a2ed", "ean": "4051147009803", "produkt": "Schmalz im Glas", "marke": "", "menge": 1, "tage": 427, "status": "aktiv"},
  {"id": "3f888727", "ean": "4051147009810", "produkt": "Griebenschmalz im Glas", "marke": "", "menge": 1, "tage": 428, "status": "aktiv"},
  {"id": "2b4d915a", "ean": "4250073456075", "produkt": "Dinkel-Pizza Verdura vegan", "marke": "", "menge": 7, "tage": 453, "status": "aktiv"},
  {"id": "9acf329e", "ean": "4000915101522", "produkt": "Sonnengetrocknete Tomaten", "marke": "", "menge": 4, "tage": 495, "status": "aktiv"},
  {"id": "dad11c59", "ean": "4260515260023", "produkt": "Vegane Art Teewurst mit feinen Zutaten", "marke": "", "menge": 3, "tage": 507, "status": "aktiv"},
  {"id": "ba1ad2f9", "ean": "4260515260085", "produkt": "Vegane Art Leberwurst mit feinen Zutaten", "marke": "", "menge": 1, "tage": 541, "status": "aktiv"},
  {"id": "d771248d", "ean": "4026813020024", "produkt": "Brechbohnen", "marke": "", "menge": 1, "tage": 627, "status": "aktiv"},
  {"id": "t1", "ean": "9004145012134", "produkt": "Adios Salz mediterran", "marke": "SONNENTOR", "menge": 5, "tage": 15, "kategorie": "📦 Trockenware", "status": "aktiv"},
  {"id": "t2", "ean": "9004145123618", "produkt": "Adios Salz Gartengemüse", "marke": "SONNENTOR", "menge": 2, "tage": 2, "kategorie": "📦 Trockenware", "status": "aktiv"},
  {"id": "t3", "ean": "4012346156491", "produkt": "Anis ganz Tüte", "marke": "LEBENSBAUM", "menge": 3, "tage": 1, "kategorie": "📦 Trockenware", "status": "aktiv"},
  {"id": "t4", "ean": "4012346123456", "produkt": "Dinkel Bauernspätzle hell", "marke": "SPIELBERGER", "menge": 10, "tage": -2, "kategorie": "📦 Trockenware", "status": "aktiv"},
  {"id": "t5", "ean": "4006040007999", "produkt": "Bionella Schokocreme", "marke": "RAPUNZEL", "menge": 6, "tage": 45, "kategorie": "📦 Trockenware", "status": "aktiv"},
];


const mhdState = {
  db: null,
  tenantId: '',
  appsScriptWebAppUrl: '',
  products: [],
  categoryFilter: 'alle',
  completionFilter: 'offen',
  monitorHorizonDays: MHD_MONITOR_DEFAULT_HORIZON_DAYS,
  searchQuery: '',
  searchScanActive: false,
  pendingChanges: {},
  hasUnsavedChanges: false,
  showZeroQty: false,
  zeroQtyCount: 0,
  zeroProducts: [],
  inStockProducts: [],
  pendingUndo: null,
  undoToastTimer: null,
  unsubscribe: null,
  unsubscribeZero: null,
  expandedStichprobeBatchId: null,
  /** @type {Set<string>} Artikel-Keys (ean:/name:) mit aufgeklapptem Multi-MHD-Akkordeon */
  expandedMultiMhdIds: new Set(),
  writeOrQueueFirestore: async () => { throw new Error('MHD Sync-Engine ist nicht initialisiert.'); },
  addPendingSync: () => {},
  playFeedbackSound: () => {},
  playClickSound: () => {},
  showHUD: () => {},
  verifyAdminAction: (callback) => callback(),
  getFirebase: () => null,
  isFirebaseReady: () => false,
  openScanner: () => {},
  closeScanner: () => {},
  resumeScannerListening: () => {},
  isScannerOverlayOpen: () => false,
  onFormSaved: () => {},
  restoreDraftFields: () => 0,
  terminalEmployeeName: '',
  addRetterBoxCandidate: null,
  initialized: false,
  cloudSyncStatus: 'idle',
  pendingCloudSync: false,
  cloudSyncTimeoutId: null,
  /** True erst nach Firestore-Snapshot vom Server (nicht nur lokaler Cache). */
  awaitingServerSnapshot: true,
  serverWaitTimeoutId: null,
  /** @type {string} Tenant-ID der letzten erfolgreichen MHD-Hydration */
  lastSyncedTenantId: '',
};

/** Max. Wartezeit auf Firestore-Netzwerk; danach lokaler Snapshot / Skeleton, nie Leermeldung vortäuschen. */
const MHD_CLOUD_SYNC_TIMEOUT_MS = 3000;
/** Wie lange der Hinweis „Bestand wird geladen…“ maximal wartet, wenn nur Cache da ist. */
const MHD_SERVER_SYNC_HINT_TIMEOUT_MS = 45000;
const MHD_LOCAL_SNAPSHOT_PREFIX = 'charculogic_mhd_snapshot_v1:';
const MHD_LOCAL_SNAPSHOT_MAX_ITEMS = 400;
const MHD_ADMIN_SEARCH_LIMIT = 40;
const MHD_ADMIN_SEARCH_DEBOUNCE_MS = 280;
const mhdAdminSearchState = {
  query: '',
  requestId: 0,
  debounceTimer: null,
  loading: false,
  results: [],
};

function getFirebase() { return mhdState.getFirebase?.() || null; }
function isFirebaseReady() { return Boolean(mhdState.isFirebaseReady?.() || (mhdState.db && getFirebase())); }

function readCachedTenantIdFallback() {
  try {
    return canonicalTenantId(
      localStorage.getItem('charculogic_cached_tenant_id')
      || sessionStorage.getItem('charculogic_cached_tenant_id')
      || '',
    );
  } catch (_) {
    return '';
  }
}

function resolveMhdTenantId() {
  const tenantId = canonicalTenantId(
    getGlobalTenantId()
    || mhdState.tenantId
    || readCachedTenantIdFallback(),
  );
  if (!tenantId) return '';
  if (!getGlobalTenantId()) {
    setGlobalTenantId(tenantId);
  }
  mhdState.tenantId = tenantId;
  return tenantId;
}

function requireMhdTenantId() {
  const tenantId = resolveMhdTenantId();
  if (!tenantId) {
    console.error('[CharcuLogic Firebase] MHD-Modul ohne Mandanten-ID initialisiert.');
    return null;
  }
  return tenantId;
}

function buildTenantScopedCollectionPath(collectionName) {
  const tenantId = requireMhdTenantId();
  if (!tenantId) return null;
  const name = String(collectionName || '').replace(/^\/+|\/+$/g, '');
  if (!name) return null;
  return `tenants/${tenantId}/${name}`;
}

function resolveFinalizeDeliveryFirestoreTargets() {
  const tenantId = requireMhdTenantId();
  if (!tenantId) return null;
  return {
    tenantId,
    deliveryPath: `tenants/${tenantId}/wareneingang_lieferungen`,
    mhdPath: `tenants/${tenantId}/mhd_liste`,
  };
}

function alertFinalizeDeliveryFirestoreError(err, targetPath = 'unbekannt') {
  const details = err?.message || String(err || 'Unbekannter Fehler');
  const code = err?.code ? ` [${err.code}]` : '';
  window.alert(`FEHLER BEIM ABSCHLIESSEN! Pfad: ${targetPath} - Details: ${details}${code}`);
}

function mhdCollectionPath() {
  return buildTenantScopedCollectionPath('mhd_liste');
}
function mhdDocRef(docId) {
  try {
    return getTenantCollection('mhd_liste').doc(docId);
  } catch {
    return null;
  }
}

function mhdAuditCollectionPath() {
  return buildTenantScopedCollectionPath(MHD_AUDIT_COLLECTION);
}

async function recordMhdMovement(partial = {}) {
  try {
    const collectionPath = mhdAuditCollectionPath();
    const tenantId = canonicalTenantId(mhdState.tenantId || getGlobalTenantId());
    if (!collectionPath || !tenantId || typeof mhdState.writeOrQueueFirestore !== 'function') return;
    const record = buildMovementRecord({
      tenantId,
      actorName: getAuditActorName(),
      ...partial,
    });
    if (!record.articleName) return;
    // Write-only: collection.add / op add — no GET before write, no fixed docId.
    await mhdState.writeOrQueueFirestore({
      collectionPath,
      op: 'add',
      onlineData: record,
      queueData: record,
      offlineMessage: 'Warenbewegung wird nachträglich synchronisiert.',
      silentPermissionDenied: true,
    });
  } catch (err) {
    console.error('[CharcuLogic] Warenbewegung konnte nicht protokolliert werden:', err);
  }
}

function pendingLooksLikeMovement(updates = {}) {
  return updates.qty != null
    || updates.menge != null
    || updates.soldOut != null
    || updates.archived != null
    || updates.active != null
    || updates.status != null
    || Boolean(updates.mhdActionStatus);
}

function serverTimestampFallback() {
  const firebaseInstance = getFirebase();
  return firebaseInstance?.firestore?.FieldValue?.serverTimestamp
    ? firebaseInstance.firestore.FieldValue.serverTimestamp()
    : new Date().toISOString();
}

const RECEIVING_SAVE_LOCK_MS = 1500;

function resolveTeamSessionDisplayName() {
  if (typeof window.resolveTeamSessionName === 'function') {
    return window.resolveTeamSessionName();
  }
  const betriebsName = String(window.BRANDING?.betriebsName || 'Betrieb').trim();
  const shortName = betriebsName.split(/\s+/)[0] || betriebsName;
  return `Team ${shortName}`;
}

function getAuditActorName() {
  const active = getActiveEmployee();
  if (window.isProfileEmployeeAuth?.()) {
    return window.isNamedProfileSession?.(active) ? active : active || '';
  }
  return active || resolveTeamSessionDisplayName();
}

/**
 * Audit-Stempel für Writes.
 * @param {{ isCreate?: boolean }} [options] isCreate=true nur bei Neu-Anlage (createdAt setzen).
 *   Updates dürfen createdAt nie überschreiben – sonst landet „Korrigiert“ unter „Erfasst“.
 */
function buildHiddenAuditFields({ isCreate = false } = {}) {
  const actor = getAuditActorName();
  const fields = {
    updatedAt: serverTimestampFallback(),
  };
  if (isCreate) {
    fields.createdAt = serverTimestampFallback();
  }
  if (actor) {
    fields.scannedBy = actor;
    fields.employeeName = actor;
    fields.lastModifiedBy = actor;
  }
  return fields;
}

const MHD_LISTE_WRITE_FIELDS = new Set([
  'id', 'postenId', 'ean', 'barcode', 'scanBarcode',
  'produkt', 'name', 'marke', 'brand',
  'mhd', 'mhdDate', 'mhdText', 'mhdTimestamp', 'date',
  'tage', 'resttage', 'status',
  'qty', 'menge', 'eingangMenge', 'mengeEinheit', 'einheit',
  'kategorie', 'warenKategorie', 'category', 'soldOut',
  'archived', 'active', 'actionTimestamp', 'lastActionBy',
  'lot', 'chargenNummer', 'lieferant', 'temperatur',
  'erfassungsDatum', 'meisterOverrideReason',
  'vpeBarcode', 'vpeInhalt',
  'source', 'postentyp', 'wareneingangAt',
  'tenantId', 'updatedAt', 'createdAt', 'scannedBy', 'employeeName',
  'lastModifiedBy', 'previousQuantity',
  'qtyCorrectedAt', 'qtyCorrectedBy', 'mengeKorrigiertAt',
  'mhdActionStatus', 'lastMhdCheckDate', 'lastMhdCheckAt', 'lastCheckedDate', 'lastCheckedBy',
  'rabattiert', 'rabattiertAt',
  'kuecheAngefragt', 'kuecheAngefragtAt',
  'retterBoxAngefragt', 'retterBoxAngefragtAt',
  'lieferungId',
]);

/** Status values that must never appear in the active MHD checklist (Shared Store / CharcuLogicOS). */
const MHD_INACTIVE_STATUSES = new Set([
  'raus',
  'ausverkauft',
  'abgeschrieben',
  'rausgenommen',
  'sold_out',
  'disposed',
]);

/**
 * Firestore data contract for zero-stock bookings (Raus / Ausverkauft / Menge 0).
 * Keeps HofSync and CharcuLogicOS filters aligned on menge/status/archived/active.
 * @param {'raus'|'ausverkauft'} kind
 * @param {{ actor?: string, includeLastActionBy?: boolean }} [options]
 */
function buildMhdZeroStockContract(kind, options = {}) {
  const nowIso = new Date().toISOString();
  const actor = String(options.actor || getAuditActorName() || '').trim();
  const status = kind === 'raus' ? 'raus' : 'ausverkauft';
  const online = {
    menge: 0,
    qty: 0,
    status,
    archived: true,
    active: false,
    soldOut: true,
    actionTimestamp: serverTimestampFallback(),
    mhdActionStatus: kind === 'raus' ? 'rausgenommen' : 'ausverkauft',
  };
  const queued = {
    ...online,
    actionTimestamp: nowIso,
  };
  if (options.includeLastActionBy !== false && actor) {
    online.lastActionBy = actor;
    online.lastModifiedBy = actor;
    queued.lastActionBy = actor;
    queued.lastModifiedBy = actor;
  }
  return { online, queued, status, actor, nowIso };
}

/** Active checklist must never render zero/archived/inactive/closed statuses. */
function isInactiveMhdChecklistDoc(data = {}) {
  if (mhdItemQuantity(data) <= 0) return true;
  if (data.archived === true) return true;
  if (data.active === false) return true;
  if (data.soldOut === true) return true;
  const status = String(data.status || '').trim().toLowerCase();
  return MHD_INACTIVE_STATUSES.has(status);
}

function isActiveMhdChecklistItem(data = {}) {
  return !isInactiveMhdChecklistDoc(data);
}

function buildMhdActiveRestoreFields(options = {}) {
  const actor = String(options.actor || getAuditActorName() || '').trim();
  const fields = {
    archived: false,
    active: true,
    soldOut: false,
    status: 'aktiv',
    actionTimestamp: options.useServerTimestamp === false
      ? new Date().toISOString()
      : serverTimestampFallback(),
  };
  if (actor) {
    fields.lastActionBy = actor;
    fields.lastModifiedBy = actor;
  }
  return fields;
}

const DELIVERY_WRITE_FIELDS = new Set([
  'id', 'lieferant', 'warenKategorie', 'warenKategorieMetzgerei', 'temperatur',
  'klassifizierung', 'schlachtDatum', 'ohrmarke', 'schlachtgewichtKg',
  'stueckKisten', 'lieferscheinNr', 'lieferungsArt', 'gesamtgewichtKg',
  'lot', 'chargenNummer',
  'erfassungsDatum', 'completedAt', 'status', 'meisterOverrideReason',
  'fotos', 'items', 'itemCount',
  'source', 'scannedBy', 'tenantId',
  'createdAt', 'updatedAt',
  'lmivPending', 'lmivPendingAt', 'chargenDokuId',
]);

function pickFirestoreFields(payload, allowedFields) {
  const clean = {};
  Object.entries(payload || {}).forEach(([key, value]) => {
    if (!allowedFields.has(key) || value === undefined) return;
    clean[key] = value;
  });
  return clean;
}

function sanitizeMhdListePayload(payload) {
  return pickFirestoreFields(payload, MHD_LISTE_WRITE_FIELDS);
}

function sanitizeDeliveryPayload(payload) {
  const clean = pickFirestoreFields(payload, DELIVERY_WRITE_FIELDS);
  // Leere Optionalfelder weglassen — Rules hasOnly + saubere Pfade.
  [
    'warenKategorieMetzgerei',
    'temperatur',
    'klassifizierung',
    'schlachtDatum',
    'ohrmarke',
    'schlachtgewichtKg',
    'stueckKisten',
    'lot',
    'chargenNummer',
    'meisterOverrideReason',
  ].forEach((key) => {
    const value = clean[key];
    if (value === '' || value === null || Number.isNaN(value)) {
      delete clean[key];
    }
  });
  return clean;
}

function buildHiddenQueuedAuditFields({ isCreate = false } = {}) {
  const actor = getAuditActorName();
  const nowIso = new Date().toISOString();
  const fields = {
    updatedAt: nowIso,
  };
  if (isCreate) {
    fields.createdAt = nowIso;
  }
  if (actor) {
    fields.scannedBy = actor;
    fields.lastModifiedBy = actor;
  }
  return fields;
}

function syncInventoryActorBetweenModules() {
  const fromApp = String(window.readActiveEmployee?.() || '').trim();
  const fromMhd = getActiveEmployee();
  if (fromApp && fromApp !== fromMhd) {
    setActiveEmployee(fromApp);
    return fromApp;
  }
  if (fromMhd && !fromApp) {
    window.persistActiveEmployeeSession?.(fromMhd);
    return fromMhd;
  }
  return fromMhd || fromApp;
}

function withHiddenAudit(onlineData, queueData = onlineData, options = {}) {
  syncInventoryActorBetweenModules();
  recordInventoryProfileActivity();
  const isCreate = options.isCreate === true;
  return {
    onlineData: { ...onlineData, ...buildHiddenAuditFields({ isCreate }) },
    queueData: { ...queueData, ...buildHiddenQueuedAuditFields({ isCreate }) },
  };
}

function withSanitizedDeliveryAudit(onlineData, queueData = onlineData, options = {}) {
  const audited = withHiddenAudit(onlineData, queueData, options);
  return {
    onlineData: sanitizeDeliveryPayload(audited.onlineData),
    queueData: sanitizeDeliveryPayload(audited.queueData),
  };
}

function withSanitizedMhdAudit(onlineData, queueData = onlineData, options = {}) {
  const audited = withHiddenAudit(onlineData, queueData, options);
  const stripCreateStamp = options.isCreate !== true;
  const scrub = (payload) => {
    const clean = sanitizeMhdListePayload(payload);
    if (stripCreateStamp) delete clean.createdAt;
    return clean;
  };
  return {
    onlineData: scrub(audited.onlineData),
    queueData: scrub(audited.queueData),
  };
}

function recordInventoryProfileActivity() {
  window.touchProfileLastActionTime?.();
}

function releaseReceivingActionButtons() {
  const saveBtn = document.getElementById('we-save-delivery-btn');
  const draftBtn = document.getElementById('we-save-draft-btn');
  if (saveBtn) delete saveBtn.dataset.receivingSaveLock;
  if (draftBtn) delete draftBtn.dataset.receivingSaveLock;
  if (saveBtn) {
    const canFinalize = currentDeliveryItems.length > 0;
    saveBtn.disabled = !canFinalize;
    saveBtn.setAttribute('aria-disabled', canFinalize ? 'false' : 'true');
    saveBtn.textContent = activeEditingDraftId ? DRAFT_FINALIZE_LABEL : DEFAULT_FINALIZE_LABEL;
  }
  if (draftBtn && !draftBtn.hidden) {
    const canDraft = !activeEditingDraftId && currentDeliveryItems.length > 0;
    draftBtn.disabled = !canDraft;
    draftBtn.setAttribute('aria-disabled', canDraft ? 'false' : 'true');
    draftBtn.textContent = '📝 Als offenen Entwurf speichern';
  }
}

function beginReceivingSaveButtonLock(button, restoreState) {
  if (!button || button.dataset.receivingSaveLock === '1') return false;
  button.dataset.receivingSaveLock = '1';
  button.disabled = true;
  setTimeout(() => {
    delete button.dataset.receivingSaveLock;
    if (typeof restoreState === 'function') restoreState();
  }, RECEIVING_SAVE_LOCK_MS);
  return true;
}

const MHD_TROCKEN_CATEGORY = '📦 Trockenware';
const MHD_RENDER_LIMIT = 50;
const MHD_CANONICAL_CATEGORIES = {
  frische: '🍎 Frische',
  mopro: '🥛MoPro',
  kuehlware: '🥗 Kühlware',
  aufschnitt: '🥓 Aufschnitt',
  tk: '🧊 TK',
  trockenware: '📦 Trockenware',
  gewuerze: '🌿 Gewürze',
  getraenke: '🍺 Getränke',
};

const MHD_TROCKEN_MONITOR_CATEGORIES = new Set([
  MHD_CANONICAL_CATEGORIES.frische,
  MHD_CANONICAL_CATEGORIES.tk,
  MHD_CANONICAL_CATEGORIES.trockenware,
  MHD_CANONICAL_CATEGORIES.gewuerze,
  MHD_CANONICAL_CATEGORIES.getraenke,
]);

function getMhdMonitorGroup(prod = {}) {
  const category = getProductCategory(prod);
  if (category === MHD_CANONICAL_CATEGORIES.mopro) {
    return 'mopro';
  }
  if (
    category === MHD_CANONICAL_CATEGORIES.kuehlware
    || category === MHD_CANONICAL_CATEGORIES.aufschnitt
  ) {
    return 'kuehlware';
  }
  if (MHD_TROCKEN_MONITOR_CATEGORIES.has(category)) {
    return 'trockenware';
  }
  return 'trockenware';
}

const MHD_ACTION_STYLES = {
  tonne: { label: '🗑️ ABSCHREIBEN / TONNE', color: '#F44336', bg: 'rgba(244, 67, 54, 0.14)' },
  rabatt50: { label: '🔥 50% RABATT', color: '#EF6C00', bg: 'rgba(239, 108, 0, 0.14)' },
  rabatt30: { label: '🏷️ 30% RABATT', color: '#F57F17', bg: 'rgba(245, 127, 23, 0.14)' },
  rabatt20: { label: '🏷️ 20% RABATT', color: '#EF6C00', bg: 'rgba(239, 108, 0, 0.12)' },
  rabatt10: { label: '🏷️ 10% RABATT', color: '#F9A825', bg: 'rgba(249, 168, 37, 0.16)' },
  pruefen: { label: '👀 PRÜFEN', color: '#1565C0', bg: 'rgba(21, 101, 192, 0.14)' },
  ok: { label: '✅ OK (Regal)', color: '#2E7D32', bg: 'rgba(46, 125, 50, 0.14)' },
};

function getMhdTodayIso() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getEffectiveMhdProduct(prod = {}) {
  const pending = mhdState.pendingChanges[prod.id];
  return pending ? { ...prod, ...pending } : prod;
}

function resolveLastCheckedDate(prod = {}) {
  const effective = getEffectiveMhdProduct(prod);
  return String(effective.lastCheckedDate || effective.lastMhdCheckDate || '').trim();
}

function isMhdCheckedToday(prod = {}) {
  const checkedDate = resolveLastCheckedDate(prod);
  return Boolean(checkedDate) && checkedDate === getMhdTodayIso();
}

function buildMhdDailyCheckStamp() {
  const today = getMhdTodayIso();
  const nowIso = new Date().toISOString();
  const actor = getAuditActorName();
  const stamp = {
    lastCheckedDate: today,
    lastMhdCheckDate: today,
    lastMhdCheckAt: nowIso,
  };
  if (actor) stamp.lastCheckedBy = actor;
  return stamp;
}

function matchesMhdCompletionFilter(prod = {}) {
  const checkedToday = isMhdCheckedToday(prod);
  if (mhdState.completionFilter === 'erledigt') return checkedToday;
  return !checkedToday;
}

function filterMhdProductsByMonitorScope(products, { includeSearch = true } = {}) {
  const query = includeSearch ? mhdState.searchQuery.trim() : '';
  if (query && isEanSearchQuery(query)) {
    const ean = cleanScannedBarcode(query);
    return products.filter((prod) => {
      if (!mhdState.showZeroQty && isInactiveMhdChecklistDoc(prod)) return false;
      return getProductBarcode(prod) === ean;
    });
  }
  const groupFilter = resolveMhdCategoryFilter(mhdState.categoryFilter);
  return products.filter((prod) => {
    if (!matchesMhdMonitorHorizon(prod)) return false;
    if (!matchesMhdMonitorGroupFilter(getMhdMonitorGroup(prod), groupFilter)) return false;
    if (!query) return true;
    const display = resolveMhdProductDisplayName(prod).toLowerCase();
    const name = (prod.name || prod.produkt || '').toLowerCase();
    const brand = (prod.brand || prod.marke || '').toLowerCase();
    const barcode = getProductBarcode(prod);
    return display.includes(query)
      || name.includes(query)
      || brand.includes(query)
      || barcode.includes(cleanScannedBarcode(query));
  });
}

function countMhdOpenProducts(products = mhdState.products) {
  return filterMhdProductsByMonitorScope(products, { includeSearch: false })
    .filter((prod) => !isMhdCheckedToday(prod)).length;
}

function countMhdCompletedTodayProducts(products = mhdState.products) {
  return filterMhdProductsByMonitorScope(products, { includeSearch: false })
    .filter((prod) => isMhdCheckedToday(prod)).length;
}

function openMhdCriticalSlaView() {
  mhdState.completionFilter = 'offen';
  mhdState.categoryFilter = 'alle';
  mhdState.searchQuery = '';
  const searchInput = document.getElementById('mhd-search-input');
  if (searchInput) searchInput.value = '';
  document.querySelectorAll('[data-mhd-category-filter]').forEach((button) => {
    const isAlle = (button.dataset.mhdCategoryFilter || '') === 'alle';
    button.classList.toggle('is-active', isAlle);
    button.setAttribute('aria-pressed', isAlle ? 'true' : 'false');
  });
  updateMhdCompletionToggle();
  renderMhdList();
  // ARCH-GUARD: kein showTab aus MHD-Modul — Nav-Button löst fallbackShowTab aus.
  document.getElementById('tab-mhd')?.click();
}

function isMhdAwaitingServerData() {
  if (mhdState.cloudSyncStatus === 'error') return false;
  return mhdState.awaitingServerSnapshot === true;
}

function refreshMhdSlaIndicators() {
  try {
    refreshMhdSlaUi(mhdState.products || [], {
      todayIso: getMhdTodayIso(),
      getResttage: getMhdResttage,
      resolveEffective: getEffectiveMhdProduct,
      onOpen: openMhdCriticalSlaView,
      // Kein vorläufiger Zähler (9→40): Banner erst nach Server-Snapshot.
      loading: isMhdAwaitingServerData(),
    });
  } catch (err) {
    console.warn('[CharcuLogic MHD] Tageslauf-Anzeige fehlgeschlagen', err);
  }
}

function updateMhdCompletionToggle() {
  const buttons = document.querySelectorAll('[data-mhd-completion-filter]');
  if (!buttons.length) return;
  const openCount = countMhdOpenProducts();
  const doneCount = countMhdCompletedTodayProducts();
  buttons.forEach((button) => {
    const filter = button.dataset.mhdCompletionFilter || 'offen';
    const isActive = filter === (mhdState.completionFilter || 'offen');
    button.classList.toggle('is-active', isActive);
    button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    if (filter === 'offen') {
      button.textContent = `Offen (${openCount})`;
    } else if (filter === 'erledigt') {
      button.textContent = `Erledigt (${doneCount})`;
    }
  });
}

function applyMhdCompletionFilterOptions() {
  mhdState.completionFilter = mhdState.completionFilter || 'offen';
  updateMhdCompletionToggle();
}

function animateMhdCardExit(id) {
  return new Promise((resolve) => {
    const card = document.getElementById(`mhd-card-${id}`);
    if (!card) {
      resolve();
      return;
    }
    card.classList.add('mhd-card--leaving');
    const finish = () => resolve();
    card.addEventListener('transitionend', finish, { once: true });
    setTimeout(finish, 320);
  });
}

function shouldAnimateMhdCompletionExit(id, updates = {}) {
  if (mhdState.completionFilter !== 'offen') return false;
  const today = getMhdTodayIso();
  if (updates.lastCheckedDate === today) return true;
  const pending = {
    ...(mhdState.pendingChanges[id] || {}),
    ...updates,
  };
  return pending.lastCheckedDate === today || pending.lastMhdCheckDate === today;
}

function getMhdPendingChangeCount() {
  return Object.keys(mhdState.pendingChanges).length;
}

function applyPendingChangesToProducts() {
  mhdState.products = mergeCloudProductsWithPendingChanges(mhdState.products);
}

/**
 * Cloud-Snapshot mit lokalen Entwürfen zusammenführen.
 * pendingChanges wird nie gelöscht — lokale Edits haben Vorrang vor eingehenden Updates.
 */
function mergeCloudProductsWithPendingChanges(cloudProducts = []) {
  const pending = mhdState.pendingChanges || {};
  const pendingIds = Object.keys(pending);
  if (!pendingIds.length) return cloudProducts;

  const mergedById = new Map();
  cloudProducts.forEach((prod) => {
    const id = prod?.id;
    if (!id) return;
    mergedById.set(id, pending[id] ? { ...prod, ...pending[id] } : prod);
  });

  const previousProducts = Array.isArray(mhdState.products) ? mhdState.products : [];
  pendingIds.forEach((id) => {
    if (mergedById.has(id)) return;
    const previous = previousProducts.find((prod) => prod.id === id);
    if (previous) {
      mergedById.set(id, { ...previous, ...pending[id] });
    }
  });

  return [...mergedById.values()];
}

/**
 * Hält den MHD-Speicher-Balken oberhalb der virtuellen iOS-Tastatur.
 * Nutzt visualViewport; ohne Tastatur bleibt das CSS-Default (Nav + safe-area).
 */
function syncMhdSaveBarKeyboardOffset() {
  const root = document.documentElement;
  const vv = window.visualViewport;
  if (!vv) {
    root.style.removeProperty('--mhd-save-bar-bottom');
    root.style.setProperty('--mhd-keyboard-inset', '0px');
    root.classList.remove('mhd-keyboard-open');
    return;
  }

  const coveredByChrome = Math.max(0, window.innerHeight - (vv.height + vv.offsetTop));
  const keyboardOpen = coveredByChrome > 48;
  root.style.setProperty('--mhd-keyboard-inset', `${Math.round(coveredByChrome)}px`);

  if (keyboardOpen) {
    // Bottom-Nav steckt hinter der Tastatur — Balken direkt darüber platzieren.
    root.style.setProperty('--mhd-save-bar-bottom', `${Math.round(coveredByChrome + 10)}px`);
    root.classList.add('mhd-keyboard-open');
  } else {
    // Property entfernen → CSS-Fallbacks (Mobil: Nav+safe-area, Desktop-Sidebar: 12px)
    root.style.removeProperty('--mhd-save-bar-bottom');
    root.classList.remove('mhd-keyboard-open');
  }
}

function bindMhdSaveBarViewportSync() {
  if (typeof window === 'undefined' || window.__mhdSaveBarViewportBound) return;
  window.__mhdSaveBarViewportBound = true;
  const sync = () => syncMhdSaveBarKeyboardOffset();
  sync();
  window.addEventListener('resize', sync, { passive: true });
  window.visualViewport?.addEventListener('resize', sync, { passive: true });
  window.visualViewport?.addEventListener('scroll', sync, { passive: true });
  window.addEventListener('orientationchange', () => {
    window.setTimeout(sync, 120);
  }, { passive: true });
}

function ensureMhdStickySaveBarFixed() {
  const bar = document.getElementById('mhd-sticky-save-bar');
  const host = document.querySelector('.app-container');
  if (!bar || !host) return;

  bar.classList.add('mhd-sticky-save-bar');
  bindMhdSaveBarViewportSync();
  syncMhdSaveBarKeyboardOffset();

  const scrollHost = document.getElementById('app-content');
  if (scrollHost?.contains(bar)) {
    const bottomNav = host.querySelector('#bottom-nav');
    if (bottomNav) {
      host.insertBefore(bar, bottomNav);
    } else {
      host.appendChild(bar);
    }
  }
}

function escapeMhdDomSelector(value) {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(String(value));
  }
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function formatMhdQtyBadgeValue(qty) {
  const n = Number(qty);
  if (!Number.isFinite(n) || n < 0) return '0';
  return String(Math.round(n));
}

/**
 * Lokales Patch der Mengen-Anzeige ohne Full-List-Render.
 */
function patchMhdCardQtyDom(id, qty) {
  const safeId = escapeMhdDomSelector(id);
  const badgeValue = document.querySelector(`.mhd-qty-badge-value[data-mhd-qty-id="${safeId}"]`);
  if (!badgeValue) return false;
  const nextValue = formatMhdQtyBadgeValue(qty);
  if (badgeValue.textContent !== nextValue) {
    badgeValue.textContent = nextValue;
  }
  const badge = badgeValue.closest?.('.mhd-qty-badge');
  if (badge) {
    badge.setAttribute('aria-label', `Menge ${nextValue}, tippen zum Ändern`);
  }
  return true;
}

function mhdQtyCrossesZeroVisibility(prevQty, nextQty) {
  return (Number(prevQty) <= 0) !== (Number(nextQty) <= 0);
}

function stageMhdChange(id, updates = {}, options = {}) {
  if (!id || !updates || typeof updates !== 'object') return;
  const prev = mhdState.products.find((prod) => prod.id === id);
  const prevQty = prev ? mhdItemQuantity(prev) : 0;
  const pending = {
    ...(mhdState.pendingChanges[id] || {}),
    ...updates,
  };
  if (pending._qtyFrom == null) {
    pending._qtyFrom = Number(prev?.qty ?? 0);
  }
  mhdState.pendingChanges[id] = pending;
  const idx = mhdState.products.findIndex((prod) => prod.id === id);
  if (idx >= 0) {
    mhdState.products[idx] = { ...mhdState.products[idx], ...updates };
  }
  mhdState.hasUnsavedChanges = getMhdPendingChangeCount() > 0;
  updateMhdStickySaveBar();
  updateMhdCompletionToggle();
  if (shouldAnimateMhdCompletionExit(id, updates)) {
    animateMhdCardExit(id).then(() => renderMhdList());
    return;
  }

  const qtyLocalKeys = new Set([
    'qty', 'menge', 'previousQuantity', 'lastModifiedBy',
    'qtyCorrectedAt', 'qtyCorrectedBy', 'mengeKorrigiertAt',
  ]);
  const qtyOnlyLocal = options.localQtyPatch === true
    && Object.keys(updates).every((key) => qtyLocalKeys.has(key))
    && updates.qty != null
    && !mhdQtyCrossesZeroVisibility(prevQty, updates.qty);

  if (qtyOnlyLocal && patchMhdCardQtyDom(id, updates.qty)) {
    return;
  }
  renderMhdList();
}

function clearMhdPendingChanges() {
  mhdState.pendingChanges = {};
  mhdState.hasUnsavedChanges = false;
  updateMhdStickySaveBar();
}

function updateMhdStickySaveBar() {
  ensureMhdStickySaveBarFixed();
  const bar = document.getElementById('mhd-sticky-save-bar');
  const countEl = document.getElementById('mhd-pending-count');
  const saveBtn = document.getElementById('btn-save-mhd');
  if (!bar) return;

  const count = getMhdPendingChangeCount();
  mhdState.hasUnsavedChanges = count > 0;
  const onMhdTab = isMhdMonitorPageActive();

  if (countEl) {
    countEl.textContent = count === 1
      ? '1 Änderung ausstehend'
      : `${count} Änderungen ausstehend`;
  }
  if (saveBtn && !saveBtn.disabled) {
    saveBtn.textContent = 'JETZT SPEICHERN';
  }

  if (!onMhdTab || !mhdState.hasUnsavedChanges) {
    if (bar.classList.contains('is-visible') && !bar.classList.contains('is-hiding')) {
      bar.classList.add('is-hiding');
      bar.classList.remove('is-visible');
      const onFadeEnd = (event) => {
        if (event.propertyName !== 'opacity') return;
        bar.removeEventListener('transitionend', onFadeEnd);
        bar.hidden = true;
        bar.classList.remove('is-hiding');
      };
      bar.addEventListener('transitionend', onFadeEnd);
      return;
    }
    bar.hidden = true;
    bar.classList.remove('is-visible', 'is-hiding');
    return;
  }

  bar.hidden = false;
  bar.classList.remove('is-hiding');
  requestAnimationFrame(() => {
    bar.classList.add('is-visible');
  });
}

function enrichPendingMhdUpdatesForSave(id, updates = {}) {
  const patch = { ...updates };
  delete patch._qtyFrom;
  delete patch.createdAt;
  const qtyChanged = Object.prototype.hasOwnProperty.call(updates, 'qty')
    || Object.prototype.hasOwnProperty.call(updates, 'menge');
  if (qtyChanged && !patch.qtyCorrectedAt) {
    const prev = mhdState.products.find((prod) => prod.id === id);
    const previousQuantity = Number.isFinite(Number(updates._qtyFrom))
      ? Number(updates._qtyFrom)
      : (prev ? mhdItemQuantity(prev) : undefined);
    Object.assign(patch, buildMhdQtyCorrectionFields({
      previousQuantity,
      actor: getAuditActorName(),
    }));
  }
  return patch;
}

async function saveAllPendingMhdChanges() {
  const entries = Object.entries(mhdState.pendingChanges);
  if (!entries.length) return;

  const profileReady = await window.ensureInventoryProfileReadyForWrite?.();
  if (profileReady === false) return;

  const saveBtn = document.getElementById('btn-save-mhd');
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Speichern…';
  }

  try {
    for (const [id, updates] of entries) {
      const enriched = enrichPendingMhdUpdatesForSave(id, updates);
      const audited = withSanitizedMhdAudit(enriched);
      await mhdState.writeOrQueueFirestore({
        collectionPath: mhdCollectionPath(),
        docId: id,
        onlineData: audited.onlineData,
        queueData: audited.queueData,
        offlineMessage: 'MHD-Änderungen werden nachträglich synchronisiert.',
        silentPermissionDenied: true,
      });
      if (pendingLooksLikeMovement(updates)) {
        const prod = mhdState.products.find((entry) => entry.id === id) || {};
        const qtyFrom = updates._qtyFrom;
        const qtyTo = updates.qty ?? prod.qty;
        void recordMhdMovement({
          product: prod,
          qtyFrom,
          qtyTo,
          actionType: inferMovementAction({
            mhdActionStatus: updates.mhdActionStatus,
            soldOut: updates.soldOut,
            qtyFrom,
            qtyTo,
          }),
        });
      }
    }
    // Optimistic: gespeicherte Felder in Cache-Listen halten, bis der Snapshot nachzieht.
    for (const [id, updates] of entries) {
      const localPatch = enrichPendingMhdUpdatesForSave(id, updates);
      const applyOptimistic = (list) => {
        if (!Array.isArray(list)) return;
        const idx = list.findIndex((entry) => entry.id === id);
        if (idx >= 0) list[idx] = { ...list[idx], ...localPatch };
      };
      applyOptimistic(mhdState.products);
      applyOptimistic(mhdState.inStockProducts);
      applyOptimistic(mhdState.zeroProducts);
    }
    clearMhdPendingChanges();
    renderMhdList();
    mhdState.playClickSound(900, 0.1, 0.2);
    window.showToast?.('Änderungen gespeichert', 'success');
    updateMhdCompletionToggle();
  } catch (err) {
    if (maybeResetOnFirestorePermissionError(err, 'saveAllPendingMhdChanges')) return;
    console.error('[CharcuLogic Firebase] saveAllPendingMhdChanges() fehlgeschlagen:', err);
    const now = Date.now();
    if (now - mhdPermissionToastState.lastAt >= 3500) {
      mhdPermissionToastState.lastAt = now;
      window.showToast?.(logAndMapOperatorError(err, 'mhd'), 'error');
    }
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'JETZT SPEICHERN';
    }
    updateMhdStickySaveBar();
  }
}

function buildMhdActionUpdates(actionStatus) {
  const nowIso = new Date().toISOString();
  const dailyStamp = buildMhdDailyCheckStamp();
  const updates = {
    mhdActionStatus: actionStatus,
    ...dailyStamp,
    lastMhdCheckAt: serverTimestampFallback(),
  };
  const queuedUpdates = {
    mhdActionStatus: actionStatus,
    ...dailyStamp,
    lastMhdCheckAt: nowIso,
  };
  if (actionStatus === 'rausgenommen') {
    // Shared-Store-Vertrag: menge=0, status=raus, archived/active + Audit-Felder
    const zeroStock = buildMhdZeroStockContract('raus');
    Object.assign(updates, zeroStock.online);
    Object.assign(queuedUpdates, zeroStock.queued);
  }
  if (actionStatus === 'reduziert') {
    updates.rabattiert = true;
    updates.rabattiertAt = serverTimestampFallback();
    queuedUpdates.rabattiert = true;
    queuedUpdates.rabattiertAt = nowIso;
  }
  if (actionStatus === 'kueche') {
    updates.kuecheAngefragt = true;
    updates.kuecheAngefragtAt = serverTimestampFallback();
    queuedUpdates.kuecheAngefragt = true;
    queuedUpdates.kuecheAngefragtAt = nowIso;
  }
  if (actionStatus === 'retterbox') {
    updates.retterBoxAngefragt = true;
    updates.retterBoxAngefragtAt = serverTimestampFallback();
    queuedUpdates.retterBoxAngefragt = true;
    queuedUpdates.retterBoxAngefragtAt = nowIso;
  }
  return withHiddenAudit(updates, queuedUpdates);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function showUtilityDialog(title, bodyHtml, options = {}) {
  if (learnModeOverlay) learnModeOverlay.remove();
  learnModeOverlay = document.createElement('div');
  learnModeOverlay.className = 'learn-mode-overlay';
  const cardClass = options.wide
    ? 'learn-mode-card learn-mode-card--wide'
    : 'learn-mode-card';
  const footerHtml = options.footerHtml || '';
  learnModeOverlay.innerHTML = `
    <div class="${cardClass}" role="dialog" aria-modal="true">
      <div class="learn-mode-title">${escapeHtml(title)}</div>
      ${bodyHtml}
      ${footerHtml}
      <div class="learn-mode-actions">
        <button type="button" class="btn" id="utility-dialog-close" style="width:100%;min-height:52px;margin-top:8px;background:#E5E5EA;color:#1C1C1E;">Schließen</button>
      </div>
    </div>
  `;
  document.querySelector('.app-container')?.appendChild(learnModeOverlay);
  document.getElementById('utility-dialog-close')?.addEventListener('click', () => {
    recentReceiptCategoryDrafts.clear();
    resetScanState({ keepLearnOverlay: false });
  });
}


const RECEIVING_CATEGORIES = [
  { value: '🍎 Frische', label: '🍎 Frische' },
  { value: '🥛MoPro', label: '🥛 MoPro' },
  { value: '🥗 Kühlware', label: '❄️ Kühlware' },
  { value: '🥓 Aufschnitt', label: '🥓 Aufschnitt' },
  { value: '🧊 TK', label: '🧊 TK' },
  { value: '🍺 Getränke', label: '🍺 Getränke' },
  { value: '📦 Trockenware', label: '📦 Trockenware' },
  { value: '🌿 Gewürze', label: '🌿 Gewürze' },
];

const KAESE_THEKE_CATEGORY_VALUE = 'kaese_theke';
let kaeseThekeQtyMode = 'stueck';

function isAdvancedKaeseUpgradeEnabled() {
  return window.BRANDING?.advancedKaeseUpgrade === true;
}

function isKaeseThekeCategory(category = '') {
  const normalized = String(category || '').trim().toLowerCase();
  return normalized === KAESE_THEKE_CATEGORY_VALUE || normalized === 'käse-theke';
}

function getBrandingReceivingCategoriesExtra() {
  if (!isAdvancedKaeseUpgradeEnabled()) return [];
  const extra = window.BRANDING?.receivingCategoriesExtra;
  return Array.isArray(extra) ? extra : [];
}

function ensureKaeseThekeQtyToggle() {
  try {
    const existing = document.getElementById('we-kaese-qty-mode-wrap');
    if (!isAdvancedKaeseUpgradeEnabled()) {
      existing?.remove();
      return null;
    }
    if (existing?.isConnected) return existing;
    if (existing) existing.remove();

    const categorySelect = document.getElementById('we-category-quick');
    const categoryField = categorySelect?.closest?.('.receiving-field');
    if (!categoryField?.parentElement) return null;

    const wrap = document.createElement('div');
    wrap.id = 'we-kaese-qty-mode-wrap';
    wrap.className = 'receiving-field hidden';
    wrap.hidden = true;
    wrap.innerHTML = `
    <span class="kaese-qty-field-label">Einheit (Käse-Theke)</span>
    <div class="kaese-qty-segment" role="group" aria-label="Käse-Theke Einheit">
      <button type="button" class="kaese-qty-segment-btn active" data-kaese-qty-mode="stueck" aria-pressed="true">Stück</button>
      <button type="button" class="kaese-qty-segment-btn" data-kaese-qty-mode="gewicht" aria-pressed="false">Gewicht (kg)</button>
    </div>
  `;
    categoryField.insertAdjacentElement('afterend', wrap);
    if (!wrap.isConnected) return null;

    if (wrap.dataset.kaeseQtyBound !== '1') {
      wrap.dataset.kaeseQtyBound = '1';
      wrap.addEventListener('click', (event) => {
        const modeBtn = event.target?.closest?.('[data-kaese-qty-mode]');
        if (!modeBtn || !wrap.isConnected) return;
        kaeseThekeQtyMode = modeBtn.dataset.kaeseQtyMode === 'gewicht' ? 'gewicht' : 'stueck';
        wrap.querySelectorAll('[data-kaese-qty-mode]').forEach((btn) => {
          const active = btn.dataset.kaeseQtyMode === kaeseThekeQtyMode;
          btn.classList.toggle('active', active);
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        updateReceivingQtyFieldUi();
      });
    }

    return wrap;
  } catch (err) {
    console.warn('[CharcuLogic MHD] Käse-Theke Einheit konnte nicht initialisiert werden:', err);
    return null;
  }
}

function updateKaeseThekeQtyModeVisibility(category = '') {
  try {
    const wrap = ensureKaeseThekeQtyToggle();
    if (!wrap?.isConnected) return;
    const show = isAdvancedKaeseUpgradeEnabled() && isKaeseThekeCategory(category);
    wrap.classList.toggle('hidden', !show);
    wrap.hidden = !show;
    if (!show && kaeseThekeQtyMode !== 'stueck') {
      kaeseThekeQtyMode = 'stueck';
      wrap.querySelectorAll('[data-kaese-qty-mode]').forEach((btn) => {
        const active = btn.dataset.kaeseQtyMode === 'stueck';
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }
  } catch (err) {
    console.warn('[CharcuLogic MHD] Käse-Theke Sichtbarkeit konnte nicht aktualisiert werden:', err);
  }
}

function getReceivingCategoriesForTenant() {
  const extra = getBrandingReceivingCategoriesExtra();
  if (!extra.length) return RECEIVING_CATEGORIES;
  return [...RECEIVING_CATEGORIES, ...extra];
}

function formatIsoToGermanDate(isoDate) {
  if (!isoDate) return '';
  const parts = String(isoDate).split('-');
  if (parts.length !== 3) return '';
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function applyReceivingCategoryOptions() {
  try {
    const select = document.getElementById('we-category-quick');
    if (!select) return;
    const categories = getReceivingCategoriesForTenant() || RECEIVING_CATEGORIES;
    const previous = normalizeMhdCategory(select.value || lastReceivingHeadCategory || '');
    const optionsHtml = [
      '<option value="">-- Kategorie wählen --</option>',
      ...categories.map((cat) => `<option value="${escapeHtml(cat?.value || '')}">${escapeHtml(cat?.label || cat?.value || '')}</option>`),
    ].join('');
    select.innerHTML = optionsHtml;
    const hasPrevious = categories.some((cat) => normalizeMhdCategory(cat?.value || '') === previous);
    if (hasPrevious) {
      select.value = categories.find((cat) => normalizeMhdCategory(cat?.value || '') === previous)?.value || '';
    } else if (lastReceivingHeadCategory) {
      const sticky = categories.find(
        (cat) => normalizeMhdCategory(cat?.value || '') === normalizeMhdCategory(lastReceivingHeadCategory),
      );
      if (sticky?.value) select.value = sticky.value;
    }
    updateReceivingQtyFieldUi();
    updateReceivingTemperatureFieldUi();
  } catch (err) {
    console.warn('[CharcuLogic MHD] Wareneingang-Kategorien konnten nicht aktualisiert werden:', err);
  }
}

function applyMhdCategoryFilterOptions() {
  const buttons = document.querySelectorAll('#mhd-category-toggle [data-mhd-category-filter]');
  const activeValue = resolveMhdCategoryFilter(mhdState.categoryFilter);
  mhdState.categoryFilter = activeValue;
  buttons.forEach((button) => {
    const isActive = button.dataset.mhdCategoryFilter === activeValue;
    button.classList.toggle('is-active', isActive);
    button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
  const legacySelect = document.getElementById('mhd-category-select');
  if (legacySelect) legacySelect.value = activeValue;
}

function setMhdCategoryFilter(nextFilter) {
  mhdState.categoryFilter = resolveMhdCategoryFilter(nextFilter);
  applyMhdCategoryFilterOptions();
  updateMhdMonitorHintText(document.getElementById('mhd-monitor-hint'));
  refreshMhdToolbarSummary();
  updateMhdCompletionToggle();
}

function applyMhdHorizonOptions() {
  const select = document.getElementById('mhd-horizon-select');
  if (!select) return;
  const current = MHD_MONITOR_HORIZON_OPTIONS.includes(mhdState.monitorHorizonDays)
    ? mhdState.monitorHorizonDays
    : MHD_MONITOR_DEFAULT_HORIZON_DAYS;
  select.innerHTML = MHD_MONITOR_HORIZON_OPTIONS
    .map((days) => `<option value="${days}">${formatMhdHorizonLabel(days)}</option>`)
    .join('');
  select.value = String(current);
  mhdState.monitorHorizonDays = current;
}

function formatMhdHorizonLabel(days) {
  return `0-${days} Tage`;
}

function updateMhdMonitorHintText(monitorHint) {
  if (!monitorHint) return;
  const filter = resolveMhdCategoryFilter(mhdState.categoryFilter);
  if (filter === 'alle') {
    monitorHint.textContent = 'Alle Warengruppen: MHD 0-7 Tage (zuerst die dringendsten MHDs, unabhängig von der Warengruppe)';
    return;
  }
  if (filter === 'mopro') {
    monitorHint.textContent = 'MoPro: MHD 0-2 Tage';
    return;
  }
  if (filter === 'kuehlware') {
    monitorHint.textContent = 'Kühlware & Aufschnitt: MHD 0-2 Tage';
    return;
  }
  monitorHint.textContent = 'Trockenware: MHD 0-30 Tage (TK, Gewürze, Getränke)';
}

function updateMhdToolbarAccordionLabel() {
  const accordion = document.getElementById('mhd-toolbar-accordion');
  const label = document.getElementById('mhd-toolbar-accordion-label');
  if (!accordion || !label) return;
  label.textContent = accordion.open
    ? '🔼 Suche & Filter ausblenden'
    : '🔍 Suche & Filter einblenden';
}

function updateMhdToolbarAccordionMeta() {
  const accordion = document.getElementById('mhd-toolbar-accordion');
  const meta = document.getElementById('mhd-toolbar-accordion-meta');
  if (!meta) return;
  if (!accordion || accordion.open) {
    meta.hidden = true;
    meta.textContent = '';
    return;
  }
  const parts = [];
  const query = mhdState.searchQuery.trim();
  if (query) parts.push(query.length > 16 ? `${query.slice(0, 16)}…` : query);
  const filter = resolveMhdCategoryFilter(mhdState.categoryFilter);
  const horizon = filter === 'alle'
    ? '0-7 Tage'
    : filter === 'trockenware'
      ? '0-30 Tage'
      : '0-2 Tage';
  const category = getMhdCategoryFilterLabel(filter);
  parts.push(category);
  parts.push(horizon);
  meta.textContent = parts.join(' · ');
  meta.hidden = !parts.length;
}

function updateMhdToolbarLimitHint(visibleCount) {
  const hint = document.getElementById('mhd-toolbar-limit-hint');
  if (!hint) return;
  if (visibleCount > MHD_RENDER_LIMIT) {
    hint.textContent = `Zeige die dringendsten ${MHD_RENDER_LIMIT} von ${visibleCount} Treffern. Nutze die Suche zum Eingrenzen.`;
    hint.classList.remove('hidden');
    hint.hidden = false;
    return;
  }
  hint.textContent = '';
  hint.classList.add('hidden');
  hint.hidden = true;
}

function refreshMhdToolbarSummary() {
  updateMhdToolbarAccordionLabel();
  const label = document.getElementById('mhd-toolbar-accordion-label');
  if (label) label.textContent = 'Suche/Filter';
  updateMhdToolbarAccordionMeta();
}
const VPE_MASTER_STORAGE_KEY = 'charculogic.vpeMaster.v1';
const VPE_MASTER_CSV_URL = 'vpe-master.csv';

function productMasterStorageKey() {
  return getProductMasterStorageKey(mhdState.tenantId || getGlobalTenantId());
}

/** Praxis-Alias: VPE-EAN → Einzelpackung (TK). */
const RECEIVING_ALIAS_CATALOG = [
  {
    ean: '4260100263774',
    name: 'Bio Brokkoli',
    category: '❄️ TK',
    aliasEans: ['4260100268779'],
    packageSize: 8,
    vpeLabel: '8x300g',
  },
  {
    ean: '4026584903465',
    name: 'Bio Mango gewürfelt',
    category: '❄️ TK',
    aliasEans: ['4026584903465'],
    packageSize: 6,
    vpeLabel: '6x300g',
  },
];

let lastReceivingHeadCategory = '';
let lastMhdScanCategory = '';
let learnModeOverlay = null;
/** Offene Kategorie-Änderungen in „Letzte Eingänge“: id → { original, current }. */
let recentReceiptCategoryDrafts = new Map();
let mhdStammdatenEditId = null;
let currentBarcode = '';
let activeScan = null;
let selectedProduct = null;
let lastScanInputSource = 'camera';
let csvVpeMaster = {};

function setScannerStatus(message) {
  const scannerStatusText = document.getElementById('scanner-status-text');
  if (scannerStatusText) scannerStatusText.textContent = message;
}

function renderReceivingStatus({ status } = {}) {
  const vpeCountEl = document.getElementById('receiving-vpe-count');
  const countEl = document.getElementById('receiving-item-count');
  const statusEl = document.getElementById('receiving-status');
  if (vpeCountEl) {
    const localVpe = readLocalMaster(VPE_MASTER_STORAGE_KEY);
    const total = Object.keys(localVpe).length + Object.keys(csvVpeMaster).length;
    vpeCountEl.textContent = total > 0 ? String(total) : '-';
  }
  if (countEl) countEl.textContent = String(currentDeliveryItems.length);
  if (statusEl && status) statusEl.textContent = status;
}

function cleanScannedBarcode(rawCode) {
  return normalizeBarcodeScan(rawCode);
}

/**
 * GS1-Zusatz vom letzten Kamerascan oder aus dem Rohstring (Manuell/Eintippen).
 * @param {string} rawOrEan
 * @param {object} [extras]
 * @returns {{ bestBeforeIso?: string, lot?: string, isGs1?: boolean }|null}
 */
function resolveScanExtras(rawOrEan, extras = null) {
  if (extras?.bestBeforeIso || extras?.isGs1) return extras;
  const parsed = parseBarcodeScan(rawOrEan);
  if (parsed.isGs1) {
    return {
      bestBeforeIso: parsed.bestBeforeIso,
      expiryIso: parsed.expiryIso,
      lot: parsed.lot,
      isGs1: true,
      gtin: parsed.gtin,
    };
  }
  return null;
}

function rememberReceivingHeadCategory(category) {
  const value = String(category || '').trim();
  if (!value) return;
  lastReceivingHeadCategory = value;
}

function rememberMhdScanCategory(category) {
  const normalized = normalizeMhdCategory(category || '');
  if (!normalized) return;
  lastMhdScanCategory = normalized;
}

function applyLastReceivingHeadCategory() {
  try {
    const categorySelect = document.getElementById('we-category-quick');
    if (!categorySelect || !lastReceivingHeadCategory) return;
    const hasOption = Array.from(categorySelect.options || []).some((option) => option.value === lastReceivingHeadCategory);
    if (!hasOption) return;
    categorySelect.value = lastReceivingHeadCategory;
    updateReceivingQtyFieldUi();
    updateReceivingTemperatureFieldUi();
  } catch (err) {
    console.warn('[CharcuLogic MHD] Letzte Wareneingang-Kategorie konnte nicht wiederhergestellt werden:', err);
  }
}

function setReceivingCategoryLocked(_locked) {
  const categorySelect = document.getElementById('we-category-quick');
  if (!categorySelect) return;
  categorySelect.disabled = false;
  categorySelect.title = 'Kategorie für diesen und folgende Posten wählen (bleibt nach Speichern vorausgewählt).';
}

function parseReceivingQty(rawValue, qtyUnit = 'Stk') {
  const trimmed = String(rawValue ?? '').trim();
  if (!trimmed) return 1;
  const parsed = parseFloat(trimmed.replace(',', '.'));
  if (!Number.isFinite(parsed) || parsed <= 0) return Number.NaN;
  if (qtyUnit === 'Stk') return Math.max(1, Math.round(parsed));
  return Math.round(parsed * 100) / 100;
}

function parseMhdCardQty(rawValue) {
  const trimmed = String(rawValue ?? '').trim();
  if (!trimmed) return 1;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return Number.NaN;
  return parsed;
}

function formatMhdQtyInputValue(qty) {
  const n = Number(qty);
  if (!Number.isFinite(n) || n === 1) return '';
  return String(Math.max(0, Math.round(n)));
}

function dismissUnknownBarcodePrompt() {
  document.getElementById('mhd-unknown-barcode-prompt')?.remove();
}

function showUnknownBarcodePromptForMhd(ean) {
  dismissUnknownBarcodePrompt();
  const code = cleanScannedBarcode(ean);
  if (!code) return;

  const prompt = document.createElement('div');
  prompt.id = 'mhd-unknown-barcode-prompt';
  prompt.className = 'mhd-unknown-barcode-prompt';
  prompt.innerHTML = `
    <p class="mhd-unknown-barcode-text">Unbekannter Barcode <strong>${escapeHtml(code)}</strong></p>
    <div class="mhd-unknown-barcode-actions">
      <button type="button" class="btn btn-primary" id="btn-mhd-manual-create">Artikel manuell anlegen</button>
      <button type="button" class="btn btn-secondary" id="btn-mhd-unknown-dismiss">Später</button>
    </div>
  `;

  const container = document.getElementById('page-mhd') || document.querySelector('.app-content') || document.body;
  container.prepend(prompt);

  document.getElementById('btn-mhd-manual-create')?.addEventListener('click', () => {
    dismissUnknownBarcodePrompt();
    showLearnModeDialog(code);
  });
  document.getElementById('btn-mhd-unknown-dismiss')?.addEventListener('click', () => {
    dismissUnknownBarcodePrompt();
    resetScanState({ keepLearnOverlay: false });
    mhdState.playClickSound(700, 0.04, 0.12);
  });
}

function openReceivingManualCreateForm() {
  const eanEl = document.getElementById('we-ean');
  if (eanEl && currentDeliveryItemBarcode && !eanEl.value) {
    eanEl.value = currentDeliveryItemBarcode;
  }
  document.getElementById('we-product-manual-wrap')?.classList.add('is-manual-open');
  updateDeliveryItemProductUi();
  document.getElementById('we-product-name')?.focus()
    || document.getElementById('we-product-manual')?.focus();
  setReceivingMode('schnell');
}

function resolveActiveEmployeeStorageTenantKey() {
  return normalizeTenantId(resolveMhdTenantId());
}

function isAnonymousTeamEmployeeName(employeeName) {
  const clean = String(employeeName || '').trim();
  if (!clean) return true;
  if (typeof window.isTeamSessionName === 'function') {
    return window.isTeamSessionName(clean);
  }
  const normalized = clean.toLowerCase();
  return normalized.startsWith('team ')
    || normalized.endsWith('-team')
    || normalized.endsWith(' team')
    || /^laden-?team$/i.test(clean);
}

function getActiveEmployee() {
  try {
    const fromScoped = readScopedLocalStorageValue(
      ACTIVE_EMPLOYEE_STORAGE_KEY,
      resolveActiveEmployeeStorageTenantKey(),
    );
    const fromApp = String(window.readActiveEmployee?.() || '').trim();
    return String(
      fromScoped
      || fromApp
      || mhdState.terminalEmployeeName
      || '',
    ).trim();
  } catch (err) {
    console.warn('[CharcuLogic MHD] Aktive Mitarbeiter-Session konnte nicht gelesen werden:', err);
    return mhdState.terminalEmployeeName;
  }
}

function setActiveEmployee(employeeName) {
  const cleanName = String(employeeName || '').trim();
  if (!cleanName) return;
  try {
    writeScopedLocalStorageValue(
      ACTIVE_EMPLOYEE_STORAGE_KEY,
      resolveActiveEmployeeStorageTenantKey(),
      cleanName,
    );
    localStorage.removeItem(ACTIVE_EMPLOYEE_STORAGE_KEY);
  } catch (err) {
    console.warn('[CharcuLogic MHD] Aktive Mitarbeiter-Session konnte nicht gespeichert werden:', err);
  }
  if (typeof window.persistActiveEmployeeSession === 'function') {
    try {
      window.persistActiveEmployeeSession(cleanName);
      return;
    } catch (_) { /* fall through to local event */ }
  }
  window.dispatchEvent(new CustomEvent('charculogic:active-employee-changed', {
    detail: { employeeName: cleanName },
  }));
}

/**
 * Liefert den aktuellen Erfasser für Scan/Wareneingang.
 * Soft-Lock- und Firebase-Namen haben Vorrang vor dem PIN-Gate —
 * sonst blockiert „Profil fehlt“ trotz sichtbarem Header-Namen (z. B. LENA).
 */
async function resolveInventoryActorForScan() {
  const adopt = (name) => {
    const clean = String(name || '').trim();
    if (!clean || isAnonymousTeamEmployeeName(clean)) return '';
    setActiveEmployee(clean);
    return clean;
  };

  if (window.isFirebaseRoleAuth?.()) {
    return adopt(
      window.syncFirebaseEmployeeSession?.()
      || window.resolveFirebaseEmployeeName?.()
      || getActiveEmployee(),
    );
  }

  if (window.isProfileEmployeeAuth?.()) {
    const firebaseReady = await window.ensureTenantFirebaseAuth?.();
    if (!firebaseReady) {
      mhdState.showHUD(
        'Betriebs-Anmeldung fehlt',
        'Bitte zuerst den Geräte-Zugang bestätigen, danach Profil wählen.',
        '!',
      );
      return '';
    }
    if (!window.isInventoryWriteReady?.()) {
      return adopt(await window.requireProfileSessionForInventory?.());
    }
    return adopt(getActiveEmployee() || await window.requireProfileSessionForInventory?.());
  }

  // Bereits gewähltes Soft-Lock-/Header-Profil (auch bei employeeAuth=pin).
  const existing = adopt(getActiveEmployee());
  if (existing) return existing;

  // Eingeloggter Firebase-Nutzer ohne Team-Roster → DisplayName als Erfasser.
  const authName = adopt(
    window.resolveFirebaseEmployeeName?.()
    || window.resolveLoggedInAuthDisplayName?.(),
  );
  if (authName) return authName;

  if (window.isEmployeePinRequired?.() === false) {
    return adopt(
      (typeof window.ensureEmployeeSessionForProtectedArea === 'function'
        ? window.ensureEmployeeSessionForProtectedArea()
        : resolveTeamSessionDisplayName()),
    );
  }
  return '';
}

async function ensureInventoryProfileReadyForDelivery() {
  if (window.isFirebaseRoleAuth?.()) {
    resolveMhdTenantId();
    return window.ensureInventoryProfileReadyForWrite?.();
  }
  if (!window.isProfileEmployeeAuth?.()) return true;
  resolveMhdTenantId();
  const ready = await window.ensureInventoryProfileReadyForWrite?.();
  if (!ready) {
    mhdState.showHUD(
      'Profil fehlt',
      'Bitte zuerst dein Profil für den Wareneingang wählen.',
      '!',
    );
    return false;
  }
  syncInventoryActorBetweenModules();
  return true;
}

function requestEmployeePinForScan(barcode) {
  if (window.isFirebaseRoleAuth?.() || window.isProfileEmployeeAuth?.() || window.isEmployeePinRequired?.() === false) {
    return resolveInventoryActorForScan().then((employeeName) => employeeName || null);
  }

  return new Promise((resolve) => {
    document.getElementById('pin-auth-overlay')?.remove();

    let enteredPin = '';
    const overlay = document.createElement('div');
    overlay.id = 'pin-auth-overlay';
    overlay.innerHTML = `
      <div class="pin-auth-card" role="dialog" aria-modal="true" aria-labelledby="pin-auth-title">
        <div class="pin-auth-title" id="pin-auth-title">Mitarbeiter-PIN</div>
        <div class="pin-auth-scan">PIN eingeben fuer Scan: <strong>${escapeHtml(barcode)}</strong></div>
        <div class="pin-auth-dots" id="employee-pin-dots">
          <span></span><span></span><span></span><span></span>
        </div>
        <div class="pin-auth-keypad">
          ${['1','2','3','4','5','6','7','8','9','C','0','X'].map((key) =>
            `<button type="button" class="pin-auth-key" data-pin-key="${key}">${key}</button>`
          ).join('')}
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const dots = Array.from(overlay.querySelectorAll('#employee-pin-dots span'));
    const close = (employeeName = null) => {
      overlay.remove();
      resolve(employeeName);
    };
    const updateDots = () => {
      dots.forEach((dot, index) => dot.classList.toggle('filled', index < enteredPin.length));
    };
    const failPin = () => {
      window.showToast?.("Falsche PIN! Bitte erneut versuchen.", "error");
      enteredPin = '';
      updateDots();
      overlay.querySelector('.pin-auth-card')?.classList.add('pin-shake');
      setTimeout(() => overlay.querySelector('.pin-auth-card')?.classList.remove('pin-shake'), 260);
    };

    overlay.addEventListener('click', (event) => {
      const key = event.target.closest('[data-pin-key]')?.dataset.pinKey;
      if (!key) return;
      if (key === 'X') {
        close(null);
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
        void (async () => {
          const employeeName = await resolveEmployeeByPin(enteredPin);
          if (!employeeName) {
            failPin();
            return;
          }
          setActiveEmployee(employeeName);
          window.showToast?.(`Erfasst durch ${employeeName}`, "success");
          close(employeeName);
        })();
      }
    });

    updateDots();
  });
}

function resetScanState({ keepLearnOverlay = false } = {}) {
  currentBarcode = '';
  activeScan = null;
  selectedProduct = null;
  lastScanInputSource = 'camera';
  dismissUnknownBarcodePrompt();

  if (!keepLearnOverlay && learnModeOverlay) {
    learnModeOverlay.remove();
    learnModeOverlay = null;
  }
}

function readLocalMaster(key) {
  if (!key) return {};
  try {
    return JSON.parse(localStorage.getItem(key) || '{}') || {};
  } catch (err) {
    console.warn('[CharcuLogic Scanner] Lokale Stammdaten konnten nicht gelesen werden:', err);
    return {};
  }
}

function writeLocalMaster(key, value) {
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(value || {}));
  } catch (err) {
    console.warn('[CharcuLogic Scanner] Lokale Stammdaten konnten nicht gespeichert werden:', err);
  }
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"' && inQuotes && nextChar === '"') {
      cell += '"';
      i += 1;
      continue;
    }
    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (char === ',' && !inQuotes) {
      row.push(cell);
      cell = '';
      continue;
    }
    if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') i += 1;
      row.push(cell);
      if (row.some((value) => String(value).trim() !== '')) rows.push(row);
      row = [];
      cell = '';
      continue;
    }
    cell += char;
  }

  row.push(cell);
  if (row.some((value) => String(value).trim() !== '')) rows.push(row);
  return rows;
}

function normalizeCsvHeader(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/-/g, '');
}

function parseVpeSize(value) {
  const parsed = parseFloat(String(value || '').replace(',', '.'));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function decodeCp850Byte(byte) {
  const cp850 = {
    0x81: '\u00fc',
    0x84: '\u00e4',
    0x8e: '\u00c4',
    0x94: '\u00f6',
    0x99: '\u00d6',
    0x9a: '\u00dc',
    0xe1: '\u00df',
  };
  if (byte < 128) return String.fromCharCode(byte);
  return cp850[byte] || String.fromCharCode(byte);
}

function repairLegacyGermanText(text) {
  return String(text || '')
    .replace(/\u0081/g, '\u00fc')
    .replace(/\u0084/g, '\u00e4')
    .replace(/\u008e/g, '\u00c4')
    .replace(/\u0094/g, '\u00f6')
    .replace(/\u0099/g, '\u00d6')
    .replace(/\u009a/g, '\u00dc')
    .replace(/\u00c2(?=[\u00fc\u00e4\u00f6\u00dc\u00d6\u00c4\u00df])/g, '');
}

function decodeVpeCsvBuffer(buffer) {
  const bytes = new Uint8Array(buffer);
  const utf8Text = new TextDecoder('utf-8').decode(bytes);
  if (/[\u0081\u0084\u008e\u0094\u0099\u009a]/.test(utf8Text)) {
    return repairLegacyGermanText(utf8Text);
  }
  if (!/\uFFFD/.test(utf8Text)) return utf8Text;
  return Array.from(bytes, decodeCp850Byte).join('');
}

function normalizeTextForCategory(value = '') {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss');
}

function inferMhdCategoryFromProductName(productName = '', fallbackCategory = '') {
  const fallback = normalizeMhdCategory(fallbackCategory || '') || MHD_CANONICAL_CATEGORIES.trockenware;
  // Nie pauschal MoPro als Fallback — Keyword-Heuristik aus receiving.js.
  const inferred = inferReceivingCategoryFromProductName(
    productName,
    fallback === MHD_CANONICAL_CATEGORIES.mopro
      ? MHD_CANONICAL_CATEGORIES.trockenware
      : fallback,
  );
  return normalizeMhdCategory(inferred) || MHD_CANONICAL_CATEGORIES.trockenware;
}

/**
 * Kategorie für Scan/Auto-Add: EAN-Gedächtnis → Keywords → Sticky → Trockenware.
 */
function resolveCategoryForReceivingScan(productName = '', eanCategory = '') {
  const sticky = document.getElementById('we-category-quick')?.value || lastReceivingHeadCategory || '';
  const resolved = resolveReceivingScanCategory({
    productName,
    eanCategory: eanCategory ? (normalizeMhdCategory(eanCategory) || eanCategory) : '',
    stickyCategory: sticky,
  });
  const category = normalizeMhdCategory(resolved.category) || RECEIVING_SMART_CATEGORIES.trockenware;
  return { category, source: resolved.source };
}

function applyResolvedCategoryToReceivingForm(category) {
  const mappedCategory = mapMhdCategoryToHeadCategory(category);
  const categorySelect = document.getElementById('we-category-quick');
  if (!mappedCategory || !categorySelect) return '';
  const hasOption = Array.from(categorySelect.options || []).some((option) => option.value === mappedCategory);
  if (!hasOption) return '';
  categorySelect.value = mappedCategory;
  rememberReceivingHeadCategory(mappedCategory);
  updateReceivingQtyFieldUi();
  updateReceivingTemperatureFieldUi();
  return mappedCategory;
}

function mapVpeCsv(text) {
  const rows = parseCsvRows(text);
  if (rows.length < 2) return {};

  const headers = rows[0].map(normalizeCsvHeader);
  const indexes = {
    gebinde: headers.findIndex((header) => header === 'gebindeean' || header === 'gebinde'),
    einzel: headers.findIndex((header) => header === 'einzelean' || header === 'einzel'),
    name: headers.findIndex((header) => header === 'produktname' || header === 'produkt'),
    size: headers.findIndex((header) => header === 'vpe' || header === 'vpeinhalt'),
    brand: headers.findIndex((header) => header === 'hersteller' || header === 'marke'),
  };

  return rows.slice(1).reduce((master, row) => {
    const barcode = cleanScannedBarcode(row[indexes.gebinde]);
    if (!barcode) return master;

    const name = repairLegacyGermanText(row[indexes.name]).trim();
    const brand = repairLegacyGermanText(row[indexes.brand]).trim();

    master[barcode] = {
      barcode,
      einzelBarcode: cleanScannedBarcode(row[indexes.einzel]),
      name,
      brand,
      packageSize: parseVpeSize(row[indexes.size]),
      category: inferMhdCategoryFromProductName(name, MHD_CANONICAL_CATEGORIES.trockenware),
      isVpe: true,
      source: 'csv-vpe-stammdaten',
    };
    return master;
  }, {});
}

async function loadVpeMasterFromCsv() {
  try {
    const response = await fetch(VPE_MASTER_CSV_URL, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    csvVpeMaster = mapVpeCsv(decodeVpeCsvBuffer(await response.arrayBuffer()));
    console.info(`[CharcuLogic Scanner] ${Object.keys(csvVpeMaster).length} VPE-Barcodes lokal geladen.`);
    renderReceivingStatus({ status: 'VPE-Stamm geladen' });
  } catch (err) {
    csvVpeMaster = {};
    console.warn('[CharcuLogic Scanner] VPE-CSV konnte nicht geladen werden:', err);
    renderReceivingStatus({ status: 'VPE-Stamm fehlt' });
  }
}

function saveProductMaster(product) {
  const barcode = cleanScannedBarcode(product.barcode || product.ean || product.id);
  const name = sanitizeProductName(product.name || product.articleName || product.produkt || '');
  if (!barcode || !name) {
    window.showToast?.('Bitte Artikelname und Mindesthaltbarkeit angeben.', 'warning');
    return null;
  }
  const category = product.kategorie || product.category || '📦 Trockenware';
  const localEntry = writeLocalProductMasterEntry({
    id: barcode,
    barcode,
    ean: barcode,
    name,
    brand: product.brand || product.marke || '',
    category,
    kategorie: category,
    daysFresh: product.daysFresh ?? product.tage ?? product.resttage,
    active: product.active !== false,
    createdAt: product.createdAt,
    scanBarcode: product.scanBarcode,
  });
  // Sofort im UI sichtbar, auch wenn Firestore noch leer / verzögert ist.
  if (localEntry && !currentDeliveryItemProduct) {
    currentDeliveryItemProduct = localEntry.name;
  }
  const tenantId = canonicalTenantId(mhdState.tenantId || getGlobalTenantId());
  if (!tenantId) return localEntry;
  void persistProductMasterToFirestore(tenantId, {
    id: barcode,
    ean: barcode,
    name,
    brand: product.brand || product.marke || '',
    category,
    kategorie: category,
    daysFresh: product.daysFresh ?? product.tage ?? product.resttage,
    active: true,
  }, getAuditActorName()).catch((err) => {
    console.warn('[CharcuLogic] Gemeinsame Artikeldaten konnten nicht gespeichert werden:', err);
    window.showToast?.(
      'Artikel lokal gespeichert – Sync folgt, sobald die Verbindung steht.',
      'warning',
    );
  });
  return localEntry;
}

async function refreshSharedProductMaster() {
  try {
    const tenantId = canonicalTenantId(mhdState.tenantId || getGlobalTenantId());
    if (!tenantId) return 0;
    return await hydrateProductMasterFromFirestore(tenantId);
  } catch (err) {
    console.warn('[CharcuLogic] Gemeinsame Artikeldaten übersprungen:', err);
    return 0;
  }
}

function saveVpeMaster(vpe) {
  const barcode = cleanScannedBarcode(vpe.barcode);
  const packageSize = Number(vpe.packageSize);
  if (!barcode || !vpe.name || !Number.isFinite(packageSize) || packageSize <= 1) return;
  const vpeMaster = readLocalMaster(VPE_MASTER_STORAGE_KEY);
  vpeMaster[barcode] = {
    barcode,
    name: vpe.name,
    brand: vpe.brand || '',
    category: vpe.category || '📦 Trockenware',
    packageSize,
  };
  writeLocalMaster(VPE_MASTER_STORAGE_KEY, vpeMaster);
}

// --- MHD-ANOMALIE-WÄCHTER ---
function getHistoricShelfLifeDays(barcode) {
  const clean = cleanScannedBarcode(barcode);
  if (!clean) return null;

  const historic = (mhdState.products || []).filter((p) => {
    const pBarcode = cleanScannedBarcode(p.ean || p.barcode || '');
    return pBarcode === clean && p.wareneingangAt && (p.mhd || p.mhdDate);
  });

  if (!historic.length) return null;

  const shelfDays = historic.map((p) => {
    const eingangDate = new Date(p.wareneingangAt);
    const mhdStr = p.mhd || p.mhdDate;
    const mhdDate = new Date(`${mhdStr}T00:00:00`);
    if (Number.isNaN(eingangDate.getTime()) || Number.isNaN(mhdDate.getTime())) return null;
    return Math.ceil((mhdDate.getTime() - eingangDate.getTime()) / 86400000);
  }).filter((d) => d != null && d > 0);

  if (!shelfDays.length) return null;
  return Math.max(...shelfDays);
}

function checkMhdAnomaly(barcode, mhdDateStr, kategorie) {
  const iso = normalizeDateInputToIso(mhdDateStr) || String(mhdDateStr || '').slice(0, 10);
  const assessment = assessMhdDatePlausibility(iso, {
    kategorie,
    historicShelfDays: barcode ? getHistoricShelfLifeDays(barcode) : null,
  });
  if (!assessment || assessment.severity === 'ok') return null;
  return {
    ...assessment,
    restTage: assessment.resttage,
    reason: assessment.reason,
  };
}

/**
 * @param {object} anomaly Ergebnis von checkMhdAnomaly / assessMhdDatePlausibility
 * @returns {Promise<'save'|'correct'>}
 */
function showMhdAnomalyWarning(anomaly) {
  return new Promise((resolve) => {
    mhdState.playFeedbackSound('alarm');
    const severity = anomaly?.severity === 'block' ? 'block' : 'warn';
    const title = anomaly?.title || 'MHD prüfen';
    const hint = anomaly?.hint
      || 'Bitte prüfen: Ist das MHD korrekt von der Verpackung abgelesen?';
    const altHint = anomaly?.altIso
      ? `<p class="learn-mode-desc" style="font-weight:800;color:var(--text-dark);">Alternative: ${escapeHtml(formatMhdGuardIsoDe(anomaly.altIso) || anomaly.altIso)}</p>`
      : '';
    const saveButton = severity === 'block'
      ? ''
      : '<button type="button" class="btn btn-learn-submit" id="btn-anomaly-save" style="background:var(--warning-color);">Trotzdem speichern</button>';
    const overlay = document.createElement('div');
    overlay.className = 'learn-mode-overlay';
    overlay.innerHTML = `
      <div class="learn-mode-card mhd-anomaly-card" role="alertdialog" aria-modal="true">
        <div class="mhd-anomaly-icon">⚠️</div>
        <div class="learn-mode-title" style="color:var(--warning-color);">${escapeHtml(title)}</div>
        <p class="learn-mode-desc">${escapeHtml(anomaly?.reason || '')}</p>
        <p class="learn-mode-desc" style="font-weight:800;color:var(--text-dark);">${escapeHtml(hint)}</p>
        ${altHint}
        <div class="learn-mode-actions" style="display:flex;flex-direction:column;gap:10px;">
          ${saveButton}
          <button type="button" class="btn btn-learn-submit" id="btn-anomaly-correct" style="background:var(--primary-color);">Korrigieren</button>
        </div>
      </div>
    `;
    document.querySelector('.app-container')?.appendChild(overlay);

    const cleanup = (result) => { overlay.remove(); resolve(result); };
    document.getElementById('btn-anomaly-save')?.addEventListener('click', () => cleanup('save'));
    document.getElementById('btn-anomaly-correct')?.addEventListener('click', () => cleanup('correct'));
  });
}

/**
 * Speichern nur nach Plausibilitäts-Check (block → immer korrigieren).
 * @returns {Promise<boolean>} true = weiter speichern
 */
async function ensureMhdDatePlausible(mhdDateStr, { barcode = '', kategorie = '' } = {}) {
  const anomaly = checkMhdAnomaly(barcode, mhdDateStr, kategorie);
  if (!anomaly) return true;
  const decision = await showMhdAnomalyWarning(anomaly);
  return decision === 'save' && anomaly.severity !== 'block';
}

function createReceivingPostenId(barcode, mhdDate) {
  return buildMhdBatchDocId(barcode, mhdDate);
}

function buildMhdBatchDocId(barcode, mhdDate, tenantId = resolveMhdTenantId() || mhdState.tenantId) {
  const tenant = canonicalTenantId(tenantId) || 'tenant';
  const ean = cleanScannedBarcode(barcode) || 'unknown';
  const mhdIso = normalizeDateInputToIso(mhdDate) || String(mhdDate || 'ohne-mhd').replace(/[^0-9-]/g, '') || 'ohne-mhd';
  return `${tenant}_${ean}_${mhdIso}`.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 1500);
}

function resolveMhdBatchKey(prod = {}) {
  const ean = getProductBarcode(prod);
  const mhdIso = normalizeDateInputToIso(getExplicitMhdDateValue(prod));
  if (!ean || !mhdIso) return `id:${prod.id || ''}`;
  return `${ean}__${mhdIso}`;
}

function findExistingMhdBatch(barcode, mhdDate) {
  const docId = buildMhdBatchDocId(barcode, mhdDate);
  const byId = mhdState.products.find((entry) => entry.id === docId);
  if (byId) return byId;
  const ean = cleanScannedBarcode(barcode);
  const mhdIso = normalizeDateInputToIso(mhdDate);
  if (!ean || !mhdIso) return null;
  return mhdState.products.find((entry) => (
    getProductBarcode(entry) === ean
    && normalizeDateInputToIso(getExplicitMhdDateValue(entry)) === mhdIso
  )) || null;
}

function sanitizeMhdProductRecord(record = {}) {
  const next = { ...record };
  if (next.name) next.name = sanitizeProductName(next.name);
  if (next.produkt) next.produkt = sanitizeProductName(next.produkt);
  if (next.brand) next.brand = sanitizeProductName(next.brand);
  if (next.marke) next.marke = sanitizeProductName(next.marke);
  return next;
}

function isEanSearchQuery(query = '') {
  const clean = cleanScannedBarcode(query);
  return Boolean(clean && /^\d{8,}$/.test(clean));
}

function resolveMhdProductDisplayParts(prod = {}) {
  return composeProductDisplayTitle({
    name: prod.name || prod.produkt,
    produkt: prod.produkt,
    brand: prod.brand || prod.marke,
    marke: prod.marke,
    kategorie: prod.kategorie || prod.category || prod.warenKategorie,
    vpeInhalt: prod.vpeInhalt,
    einheit: prod.einheit || prod.mengeEinheit,
  });
}

function resolveMhdProductDisplayName(prod = {}) {
  return resolveMhdProductDisplayParts(prod).title;
}

function resolveMhdProductGrammageBadge(prod = {}) {
  return resolveMhdProductDisplayParts(prod).grammageBadge;
}

function applyMhdSearchQuery(rawValue = '') {
  const raw = String(rawValue || '').trim();
  mhdState.searchQuery = isEanSearchQuery(raw) ? cleanScannedBarcode(raw) : raw.toLowerCase();
  const searchInput = document.getElementById('mhd-search-input');
  if (searchInput && searchInput.value.trim() !== raw) {
    searchInput.value = raw;
  }
  refreshMhdToolbarSummary();
  renderMhdList();
}

function applyMhdEanSearch(scannedCode) {
  const ean = cleanScannedBarcode(scannedCode);
  if (!ean) return;
  applyMhdSearchQuery(ean);
  document.getElementById('mhd-toolbar-accordion')?.setAttribute('open', '');
  refreshMhdToolbarSummary();
  mhdState.playClickSound?.(1200, 0.05, 0.15);
  window.showToast?.(`Suche: EAN ${ean}`, 'success');
}

async function openMhdSearchBarcodeScanner() {
  mhdState.searchScanActive = true;
  if (isCameraBlockedForPwa()) {
    mhdState.searchScanActive = false;
    window.showToast?.('Kamera nicht verfügbar. EAN bitte eintippen.', 'warning');
    document.getElementById('mhd-search-input')?.focus();
    return;
  }
  try {
    await mhdState.openScanner();
  } catch (err) {
    mhdState.searchScanActive = false;
    window.isCameraAvailable = false;
    console.warn('[CharcuLogic Scanner] MHD-Suche Kamera-Start fehlgeschlagen:', err);
    window.showToast?.('Kamera nicht verfügbar. EAN bitte eintippen.', 'warning');
    document.getElementById('mhd-search-input')?.focus();
  }
}

function isMhdMonitorPageActive() {
  return document.getElementById('page-mhd')?.classList.contains('active');
}

function groupMhdDuplicateBatches(products = []) {
  const groups = new Map();
  products.forEach((prod) => {
    const key = resolveMhdBatchKey(prod);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(prod);
  });

  return [...groups.values()].map((items) => {
    if (items.length === 1) {
      return { ...items[0], _duplicateCount: 1, _duplicateIds: [] };
    }
    const sorted = [...items].sort((a, b) => {
      const aTime = resolveMhdRecordCreatedAt(a)?.getTime() || 0;
      const bTime = resolveMhdRecordCreatedAt(b)?.getTime() || 0;
      return aTime - bTime;
    });
    const primary = sorted[0];
    const duplicateIds = sorted.slice(1).map((entry) => entry.id).filter(Boolean);
    const totalQty = sorted.reduce((sum, entry) => sum + Number(entry.qty ?? entry.menge ?? 0), 0);
    return {
      ...primary,
      qty: totalQty,
      menge: totalQty,
      _duplicateCount: sorted.length,
      _duplicateIds: duplicateIds,
      _duplicateSourceItems: sorted,
    };
  });
}

function lookupAliasCatalogProduct(scannedCode) {
  const clean = cleanScannedBarcode(scannedCode);
  if (!clean) return null;
  for (const entry of RECEIVING_ALIAS_CATALOG) {
    for (const alias of entry.aliasEans || []) {
      if (cleanScannedBarcode(alias) === clean) {
        return {
          barcode: entry.ean,
          scanBarcode: clean,
          name: entry.name,
          category: entry.category,
          isVpe: true,
          packageSize: entry.packageSize,
          vpeLabel: entry.vpeLabel,
          matchedAlias: clean,
          source: 'alias-katalog',
        };
      }
    }
    if (cleanScannedBarcode(entry.ean) === clean) {
      return {
        barcode: entry.ean,
        name: entry.name,
        category: entry.category,
        packageSize: 1,
        vpeLabel: entry.vpeLabel,
        source: 'alias-katalog',
      };
    }
  }
  return null;
}

function searchReceivingArticlesByName(query = '', limit = 8) {
  const needle = String(query || '').trim().toLowerCase();
  if (needle.length < 2) return [];
  if (/^\d{4,}$/.test(needle)) {
    const hit = lookupScannedProduct(needle);
    return hit ? [hit] : [];
  }
  const hits = [];
  const seen = new Set();
  const push = (item) => {
    const key = `${cleanScannedBarcode(item.barcode || item.ean || '')}|${String(item.name || '').toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push(item);
  };
  RECEIVING_ALIAS_CATALOG.forEach((entry) => {
    if (entry.name.toLowerCase().includes(needle)) {
      push({
        barcode: entry.ean,
        name: entry.name,
        category: entry.category,
        packageSize: entry.packageSize,
        vpeLabel: entry.vpeLabel,
        source: 'alias-katalog',
      });
    }
  });
  const productMaster = readLocalMaster(productMasterStorageKey());
  Object.values(productMaster).forEach((entry) => {
    if (String(entry.name || '').toLowerCase().includes(needle)) push({ ...entry, source: 'lokale-stammdaten' });
  });
  mhdState.products.forEach((prod) => {
    const name = String(prod.name || prod.produkt || '');
    if (name.toLowerCase().includes(needle)) {
      push({
        barcode: cleanScannedBarcode(prod.ean || prod.barcode || ''),
        name,
        brand: prod.brand || prod.marke || '',
        category: normalizeMhdCategory(prod.kategorie || prod.category || ''),
        source: 'bestand',
      });
    }
  });
  return hits.slice(0, limit);
}

function barcodeLookupKeys(scannedCode) {
  const clean = cleanScannedBarcode(scannedCode);
  if (!clean) return [];
  const keys = [clean];
  // GTIN-14 mit Indikator 0 ↔ EAN-13 (häufig bei Umverpackungs-GS1).
  if (clean.length === 13) keys.push(`0${clean}`);
  if (clean.length === 14 && clean.startsWith('0')) keys.push(clean.slice(1));
  return [...new Set(keys)];
}

function lookupScannedProduct(scannedCode) {
  const keys = barcodeLookupKeys(scannedCode);
  const primary = keys[0] || cleanScannedBarcode(scannedCode);
  if (!primary) return null;

  const aliasHit = lookupAliasCatalogProduct(primary);
  if (aliasHit) {
    const existingProduct = mhdState.products.find((p) => {
      const productBarcode = cleanScannedBarcode(p.ean || p.barcode || p.id);
      return productBarcode === cleanScannedBarcode(aliasHit.barcode) || keys.includes(productBarcode);
    });
    return { ...aliasHit, existingProduct };
  }

  const vpeMaster = readLocalMaster(VPE_MASTER_STORAGE_KEY);
  for (const key of keys) {
    if (!vpeMaster[key]) continue;
    const existingProduct = mhdState.products.find((p) => keys.includes(cleanScannedBarcode(p.ean || p.barcode || p.id)));
    return { ...vpeMaster[key], barcode: primary, existingProduct, isVpe: true, source: 'vpe-stammdaten' };
  }

  const productMaster = readLocalMaster(productMasterStorageKey());
  for (const key of keys) {
    if (!productMaster[key]) continue;
    const entry = productMaster[key];
    return {
      ...entry,
      name: sanitizeProductName(entry.name),
      brand: sanitizeProductName(entry.brand || ''),
      barcode: primary,
      source: 'lokale-stammdaten',
    };
  }

  for (const key of keys) {
    if (!csvVpeMaster[key]) continue;
    const csvVpe = csvVpeMaster[key];
    const existingProduct = mhdState.products.find((product) => {
      const productBarcode = cleanScannedBarcode(product.ean || product.barcode || product.id);
      return productBarcode === cleanScannedBarcode(csvVpe.einzelBarcode) || keys.includes(productBarcode);
    });
    return { ...csvVpe, barcode: primary, existingProduct };
  }

  const csvProduct = Object.values(csvVpeMaster).find((entry) =>
    keys.includes(cleanScannedBarcode(entry.einzelBarcode))
  );
  if (csvProduct) {
    const existingProduct = mhdState.products.find((product) => {
      const productBarcode = cleanScannedBarcode(product.ean || product.barcode || product.id);
      return keys.includes(productBarcode) || productBarcode === cleanScannedBarcode(csvProduct.barcode);
    });
    return {
      barcode: primary,
      name: csvProduct.name,
      brand: csvProduct.brand,
      category: csvProduct.category || '📦 Trockenware',
      existingProduct,
      source: 'csv-produkt-stammdaten',
    };
  }

  const existing = mhdState.products.find((p) => keys.includes(cleanScannedBarcode(p.ean || p.barcode || p.id)));
  if (existing) {
    return {
      barcode: primary,
      name: existing.name || existing.produkt || '',
      brand: existing.brand || existing.marke || '',
      category: normalizeMhdCategory(existing.kategorie || existing.category || ''),
      existingProduct: existing,
      source: 'bestand',
    };
  }

  return null;
}

function buildCategoryOptions(selectedCategory) {
  const normalized = selectedCategory ? normalizeMhdCategory(selectedCategory) : '';
  const emptySelected = !normalized ? ' selected' : '';
  const options = getReceivingCategoriesForTenant().map((category) => {
    const selected = normalized && normalizeMhdCategory(category.value) === normalized ? ' selected' : '';
    return `<option value="${escapeHtml(category.value)}"${selected}>${escapeHtml(category.label)}</option>`;
  }).join('');
  return `<option value=""${emptySelected}>-- Kategorie wählen --</option>${options}`;
}

function isReceivingPageActive() {
  return document.getElementById('page-receiving')?.classList.contains('active');
}

function updateDeliveryItemProductUi() {
  const resolved = document.getElementById('we-product-resolved');
  const resolvedName = document.getElementById('we-product-resolved-name');
  const manualWrap = document.getElementById('we-product-manual-wrap');
  const unknownActions = document.getElementById('we-unknown-barcode-actions');
  const displayName = document.getElementById('we-product-name')?.value?.trim()
    || currentDeliveryItemProduct;
  const hasName = Boolean(displayName);
  const hasBarcode = Boolean(currentDeliveryItemBarcode);
  const isUnknown = hasBarcode && !hasName;
  const manualOpen = manualWrap?.classList.contains('is-manual-open');

  resolved?.classList.toggle('hidden', !hasName);
  if (resolvedName) resolvedName.textContent = displayName;
  unknownActions?.classList.toggle('hidden', !isUnknown || manualOpen);
  manualWrap?.classList.toggle('hidden', hasName || (isUnknown && !manualOpen));
  syncHerstellerZusatzVisibility();
}

function syncHerstellerZusatzVisibility() {
  const wrap = document.getElementById('we-hersteller-zusatz-wrap');
  if (!wrap) return;
  const code = cleanScannedBarcode(currentDeliveryItemBarcode || document.getElementById('we-ean')?.value || '');
  const knownCatalogItem = Boolean(code && lookupScannedProduct(code)?.name);
  wrap.classList.toggle('hidden', knownCatalogItem);
  wrap.hidden = knownCatalogItem;
}

function applyBarcodeToDeliveryItemDraft(barcode, scanExtras = null) {
  const code = cleanScannedBarcode(barcode);
  if (!code) {
    mhdState.showHUD('Barcode fehlt', 'Bitte EAN eingeben oder scannen.', '!');
    document.getElementById('we-ean')?.focus();
    return false;
  }

  recordInventoryProfileActivity();
  const eanEl = document.getElementById('we-ean');
  if (eanEl) eanEl.value = code;
  currentDeliveryItemBarcode = code;

  const extras = resolveScanExtras(barcode, scanExtras);
  const gs1Mhd = extras?.bestBeforeIso || extras?.expiryIso || '';
  const mhdEl = document.getElementById('we-mhd');
  if (gs1Mhd && mhdEl) {
    setGermanDateField(mhdEl, gs1Mhd);
  }

  const info = lookupScannedProduct(code);
  const productNameEl = document.getElementById('we-product-name');
  const herstellerEl = document.getElementById('we-hersteller-zusatz');
  const qtyEl = document.getElementById('we-qty');
  if (info?.name) {
    currentDeliveryItemProduct = String(info.name).trim();
    if (productNameEl) productNameEl.value = currentDeliveryItemProduct;
    if (herstellerEl && info.brand) herstellerEl.value = String(info.brand).trim();
    if (info.isVpe && Number(info.packageSize) > 1 && qtyEl) {
      qtyEl.value = String(Math.max(1, Number(info.packageSize)));
      window.showToast?.(
        `Gebinde erkannt${info.vpeLabel ? ` (${info.vpeLabel})` : ''}: ${info.packageSize} Packungen vorgewählt.`,
        'info',
      );
    }
    const { category: smartCategory } = resolveCategoryForReceivingScan(
      currentDeliveryItemProduct,
      info.category || '',
    );
    applyResolvedCategoryToReceivingForm(smartCategory);
    const manualInput = document.getElementById('we-product-manual');
    if (manualInput) manualInput.value = '';
    renderReceivingStatus({ lastScan: code, status: 'Produkt erkannt' });
    mhdState.playClickSound(1200, 0.04, 0.12);
  } else {
    currentDeliveryItemProduct = '';
    if (productNameEl) productNameEl.value = '';
    applyLastReceivingHeadCategory();
    renderReceivingStatus({ lastScan: code, status: 'EAN unbekannt – manuell anlegen möglich' });
    mhdState.playFeedbackSound('unknown');
  }

  updateDeliveryItemProductUi();
  setReceivingMode('schnell');
  if (info?.name && eanEl) {
    eanEl.value = '';
    eanEl.focus();
  }
  return true;
}

async function processDeliveryItemBarcode(decodedText, source = 'camera', scanExtras = null) {
  // Soft-Lock / Header-Profil nutzen; bei Bedarf Picker öffnen — kein stilles „Profil fehlt“.
  const actor = await ensureReceivingActorOrWarn();
  if (!actor) {
    mhdState.closeScanner?.({ preserveScanState: true });
    return;
  }
  recordInventoryProfileActivity();
  const scannedCode = cleanScannedBarcode(decodedText);
  if (!scannedCode) return;
  if (scannedCode === '40999999') {
    renderReceivingStatus({ status: 'Test-Barcode ignoriert' });
    if (source === 'camera' && mhdState.isScannerOverlayOpen?.()) {
      mhdState.resumeScannerListening?.(700);
    }
    return;
  }

  const extras = resolveScanExtras(decodedText, scanExtras);
  const keepScannerOpen = source === 'camera' && Boolean(mhdState.isScannerOverlayOpen?.());
  const autoAdded = tryAutoAddScannedDeliveryItem(scannedCode, { fromScan: true, scanExtras: extras });
  if (autoAdded) {
    if (keepScannerOpen) {
      // Quick-Adjust bleibt sichtbar; Kamera hört nach kurzer Pause wieder zu (Mehrfachscan).
      mhdState.resumeScannerListening?.(900);
      if (!document.getElementById('scanner-quick-adjust') || document.getElementById('scanner-quick-adjust').hidden) {
        setScannerStatus('Posten erfasst – nächsten Barcode halten.');
      }
    } else {
      mhdState.closeScanner?.({ preserveScanState: true });
    }
    return;
  }

  mhdState.closeScanner?.({ preserveScanState: true });
  applyBarcodeToDeliveryItemDraft(scannedCode, extras);
  document.getElementById('we-qty')?.focus()
    || document.getElementById('we-mhd')?.focus()
    || document.getElementById('we-product-name')?.focus();
}

async function processScannedBarcode(decodedText, source = 'camera', scanExtras = null) {
  const scannedCode = cleanScannedBarcode(decodedText);
  if (!scannedCode) return;
  if (scannedCode === '40999999') {
    console.warn('[CharcuLogic Scanner] Alter Test-Barcode wurde ignoriert.');
    renderReceivingStatus({ status: 'Test-Barcode ignoriert' });
    return;
  }

  if (isReceivingPageActive()) {
    await processDeliveryItemBarcode(decodedText, source, scanExtras);
    return;
  }

  if (mhdState.searchScanActive) {
    mhdState.searchScanActive = false;
    mhdState.closeScanner?.({ preserveScanState: true });
    applyMhdEanSearch(scannedCode);
    mhdState.playFeedbackSound?.('success');
    return;
  }

  if (!isMhdMonitorPageActive()) {
    return;
  }

  resetScanState({ keepLearnOverlay: false });
  lastScanInputSource = source;
  currentBarcode = scannedCode;
  mhdState.closeScanner({ preserveScanState: true });
  let employeeName = getActiveEmployee();
  if (!employeeName || (window.isProfileEmployeeAuth?.() && !window.isNamedProfileSession?.(employeeName))) {
    employeeName = await resolveInventoryActorForScan();
  }
  if (!employeeName && window.isEmployeePinRequired?.() !== false) {
    employeeName = await requestEmployeePinForScan(scannedCode);
  }
  if (!employeeName) {
    renderReceivingStatus({ lastScan: scannedCode, status: 'Profil erforderlich' });
    resetScanState({ keepLearnOverlay: false });
    return;
  }
  recordInventoryProfileActivity();
  window.showToast?.(`Erfasst durch ${employeeName}`, 'success');
  activeScan = {
    barcode: scannedCode,
    scannedAt: Date.now(),
    scannedBy: employeeName,
    employeeName,
    source,
    handled: false
  };

  handleScannedEan(scannedCode);
}

async function postNewArticleToAppsScript(article) {
  if (!mhdState.appsScriptWebAppUrl) return;

  const payload = {
    action: 'save',
    barcode: article.ean,
    scanBarcode: article.scanBarcode || article.ean,
    manualName: article.name,
    name: article.name,
    produkt: article.name,
    marke: article.brand,
    menge: article.qty,
    mhd: article.mhdDate,
    kategorie: article.kategorie,
    vpeBarcode: article.vpeBarcode || '',
    vpeInhalt: article.vpeInhalt || '',
    scannedBy: article.scannedBy || '',
    tenantId: mhdState.tenantId
  };
  const body = JSON.stringify(payload);

  if (!navigator.onLine) {
    mhdState.addPendingSync({ _syncType: 'appsScript', data: payload });
    return;
  }

  if (navigator.sendBeacon) {
    const sent = navigator.sendBeacon(
      mhdState.appsScriptWebAppUrl,
      new Blob([body], { type: 'text/plain;charset=utf-8' })
    );
    if (sent) return;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller
    ? setTimeout(() => controller.abort(), 2500)
    : null;

  try {
    await fetch(mhdState.appsScriptWebAppUrl, {
      method: 'POST',
      mode: 'no-cors',
      keepalive: true,
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body,
      signal: controller?.signal,
    });
  } catch (err) {
    mhdState.addPendingSync({ _syncType: 'appsScript', data: payload });
    throw err;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

async function handleScannedEan(ean) {
  const scannedCode = cleanScannedBarcode(ean);
  if (!scannedCode) return;

  if (!activeScan || activeScan.barcode !== scannedCode) {
    const scannedBy = activeScan?.scannedBy || '';
    resetScanState({ keepLearnOverlay: false });
    currentBarcode = scannedCode;
    activeScan = {
      barcode: scannedCode,
      scannedAt: Date.now(),
      scannedBy,
      handled: false
    };
  }

  const existing = null;
  selectedProduct = lookupScannedProduct(scannedCode);
  renderReceivingStatus({
    lastScan: scannedCode,
    status: selectedProduct?.name ? 'Produkt erkannt' : 'Unbekanntes Produkt'
  });

  if (existing) {
    selectedProduct = existing;
    const newQty = existing.soldOut ? 1 : (existing.qty ?? 0) + 1;
    const updates = { qty: newQty, soldOut: false, scannedBy: activeScan?.scannedBy || '' };
    const audited = withHiddenAudit(updates);

    try {
      await mhdState.writeOrQueueFirestore({
        collectionPath: mhdCollectionPath(),
        docId: existing.id,
        op: 'set',
        onlineData: audited.onlineData,
        queueData: audited.queueData,
        offlineMessage: 'Bestandsaenderung wird nachtraeglich synchronisiert.',
      });
      activeScan.handled = true;
      mhdState.playFeedbackSound('success');
      mhdState.showHUD("➕ Bestand erhöht", `${existing.name} – Menge: ${newQty}`);
    } catch (err) {
      if (maybeResetOnFirestorePermissionError(err, 'handleScannedEan')) return;
      console.error('[CharcuLogic Firebase] handleScannedEan() Update fehlgeschlagen:', err);
    }
    resetScanState({ keepLearnOverlay: false });
    return;
  }

  if (openMhdBatchInspection(scannedCode)) {
    if (activeScan) activeScan.handled = true;
    mhdState.playFeedbackSound('success');
    return;
  }

  showUnknownBarcodePromptForMhd(scannedCode);
}

function showLegacyLearnModeDialog(ean) {
  if (learnModeOverlay) learnModeOverlay.remove();

  learnModeOverlay = document.createElement('div');
  learnModeOverlay.className = 'learn-mode-overlay';
  learnModeOverlay.innerHTML = `
    <div class="learn-mode-card" role="dialog" aria-modal="true" aria-labelledby="learn-mode-title">
      <div class="learn-mode-title" id="learn-mode-title">📦 Neuer Artikel erkannt!</div>
      <p class="learn-mode-desc">Der Barcode <strong>${ean}</strong> ist unbekannt. Bitte einmalig benennen:</p>
      <label class="learn-mode-label">
        Produktname
        <input type="text" id="learn-product-name" class="input-text-touch" placeholder="z.B. Gallo-Rizo-Patties">
      </label>
      <label class="learn-mode-label">
        Marke / Erzeuger
        <input type="text" id="learn-product-brand" class="input-text-touch" placeholder="z.B. Hofmarke">
      </label>
      <div class="learn-mode-actions">
        <button type="button" class="btn btn-learn-submit" id="btn-learn-save">Artikel lernen &amp; einbuchen</button>
      </div>
    </div>
  `;

  document.querySelector('.app-container').appendChild(learnModeOverlay);

  const descEl = learnModeOverlay.querySelector('.learn-mode-desc');
  if (descEl) {
    descEl.innerHTML = `Barcode <strong>${escapeHtml(currentBarcode)}</strong>${isKnownVpe ? ` - VPE-Inhalt: ${defaultQty} Stück` : ''}`;
  }

  const inputName = document.getElementById('learn-product-name');
  const inputBrand = document.getElementById('learn-product-brand');
  const btnLearnSave = document.getElementById('btn-learn-save');

  setTimeout(() => inputName?.focus(), 100);

  btnLearnSave?.addEventListener('click', async () => {
    if (!beginReceivingSaveButtonLock(btnLearnSave)) return;

    const name = sanitizeProductName(inputName?.value.trim());
    const brand = sanitizeProductName(inputBrand?.value.trim() || '');

    if (!name) {
      inputName?.focus();
      mhdState.showHUD("⚠️ Name fehlt", "Bitte einen Produktnamen eingeben.", "⚠️");
      return;
    }

    const learnDocId = `learn_${cleanScannedBarcode(ean)}_${Date.now().toString(36)}`;
    const newProduct = {
      ean,
      name,
      brand,
      mhdText: 'Neu eingelernt – MHD prüfen',
      date: new Date().toLocaleDateString('de-DE'),
      status: 'ok',
      qty: 1,
      soldOut: false,
      scannedBy: activeScan?.scannedBy || '',
      tenantId: mhdState.tenantId,
    };

    const auditedProduct = withHiddenAudit(newProduct, newProduct, { isCreate: true });

    try {
      await mhdState.writeOrQueueFirestore({
        collectionPath: mhdCollectionPath(),
        docId: learnDocId,
        op: 'set',
        onlineData: auditedProduct.onlineData,
        queueData: auditedProduct.queueData,
        offlineMessage: 'Neuer Artikel wird nachträglich synchronisiert.',
      });
      learnModeOverlay?.remove();
      learnModeOverlay = null;
      mhdState.onFormSaved(['manual-barcode-input']);
      mhdState.playClickSound(1300, 0.08, 0.2);
      mhdState.showHUD("✅ Artikel gelernt", `${name} wurde in Firestore verbucht.`);
      void recordMhdMovement({
        product: { ...newProduct, id: learnDocId },
        qtyFrom: 0,
        qtyTo: 1,
        actionType: 'neu',
      });
    } catch (err) {
      if (maybeResetOnFirestorePermissionError(err, 'mhd-learn-mode')) return;
      console.error('[CharcuLogic Firebase] Lernmodus speichern fehlgeschlagen:', err);
      mhdState.showHUD("⚠️ Fehler", "Artikel konnte nicht gespeichert werden.", "⚠️");
    }
  });
}

function showLearnModeDialog(ean) {
  if (learnModeOverlay) learnModeOverlay.remove();

  const scannedBy = activeScan?.scannedBy || '';
  currentBarcode = cleanScannedBarcode(ean);
  activeScan = {
    barcode: currentBarcode,
    scannedAt: Date.now(),
    scannedBy,
    source: lastScanInputSource,
    handled: false
  };

  const today = new Date().toISOString().slice(0, 10);
  const productInfo = selectedProduct || null;
  const isKnown = Boolean(productInfo?.name);
  const isKnownVpe = Boolean(productInfo?.isVpe);
  const defaultQty = Math.max(1, Number(productInfo?.packageSize || 1));
  const defaultCategory = productInfo?.category || productInfo?.kategorie || lastMhdScanCategory || '';

  learnModeOverlay = document.createElement('div');
  learnModeOverlay.className = 'learn-mode-overlay';
  learnModeOverlay.innerHTML = `
    <div class="learn-mode-card" role="dialog" aria-modal="true" aria-labelledby="learn-mode-title">
      <div class="learn-mode-title" id="learn-mode-title">${isKnownVpe ? 'VPE erkannt' : isKnown ? 'Produkt erkannt' : 'Unbekanntes Produkt'}</div>
      <p class="learn-mode-desc">Der Barcode <strong>${escapeHtml(currentBarcode)}</strong> ist unbekannt. Bitte vollständig erfassen:</p>
      <label class="learn-mode-label">
        Barcode / EAN
        <input type="text" id="learn-product-barcode" class="input-text-touch" value="${escapeHtml(currentBarcode)}" inputmode="numeric" pattern="[0-9]*" autocomplete="off" readonly>
      </label>
      <label class="learn-mode-label">
        Produktname
        <input type="text" id="learn-product-name" class="input-text-touch" placeholder="z.B. Schwarzkümmel">
      </label>
      <label class="learn-mode-label">
        Hersteller / Marke
        <input type="text" id="learn-product-brand" class="input-text-touch" placeholder="z.B. Hofmarke">
      </label>
      <label class="learn-mode-label">
        Menge / Bestand
        <input type="number" id="learn-product-qty" class="input-text-touch" min="1" step="1" placeholder="1" inputmode="numeric">
      </label>
      <label class="learn-mode-label">
        MHD-Datum
        <input type="text" id="learn-product-mhd" class="input-text-touch input-date-de" placeholder="TT.MM.JJJJ" inputmode="numeric" autocomplete="off" maxlength="10" value="${formatIsoToGerman(today)}">
      </label>
      <label class="learn-mode-label">
        LOT / Chargen-Nr.
        <input type="text" id="learn-product-lot" class="gastro-input" placeholder="LOT / Chargen-Nr. (Pflichtfeld)" autocomplete="off" required>
      </label>
      <label class="learn-mode-label">
        Kategorie
        <select id="learn-product-category" class="input-text-touch"></select>
      </label>
      <div class="learn-mode-actions">
        <button type="button" class="btn btn-learn-submit" id="btn-learn-save">Artikel speichern</button>
        <button type="button" class="btn" id="btn-learn-cancel" style="width:100%;min-height:52px;margin-top:8px;background:#E5E5EA;color:#1C1C1E;">Schließen</button>
      </div>
    </div>
  `;

  document.querySelector('.app-container').appendChild(learnModeOverlay);
  mhdState.playFeedbackSound(isKnown ? 'success' : 'unknown');

  const inputName = document.getElementById('learn-product-name');
  const inputBrand = document.getElementById('learn-product-brand');
  const inputQty = document.getElementById('learn-product-qty');
  const inputMhd = document.getElementById('learn-product-mhd');
  const inputLot = document.getElementById('learn-product-lot');
  const inputCategory = document.getElementById('learn-product-category');
  const btnLearnSave = document.getElementById('btn-learn-save');
  const btnLearnCancel = document.getElementById('btn-learn-cancel');

  if (btnLearnSave) btnLearnSave.textContent = 'Wareneingang speichern';
  if (inputName) inputName.value = productInfo?.name || document.getElementById('we-product-manual')?.value.trim() || '';
  if (inputBrand) inputBrand.value = productInfo?.brand || readDeliveryHeadValues().supplier || '';
  initGermanDateInputs(learnModeOverlay);
  if (inputMhd && document.getElementById('we-mhd')?.value) {
    const isoMhd = normalizeDateInputToIso(document.getElementById('we-mhd').value);
    if (isoMhd) setGermanDateField(inputMhd, isoMhd);
  } else if (inputMhd) {
    setGermanDateField(inputMhd, today);
  }
  if (inputQty && document.getElementById('we-qty')?.value) {
    inputQty.value = String(Math.max(1, parseReceivingQty(document.getElementById('we-qty').value, 'Stk')));
  }
  if (inputQty) {
    inputQty.min = '1';
    inputQty.step = isKnownVpe ? '1' : '0.1';
    inputQty.inputMode = 'numeric';
    if (!inputQty.value && defaultQty > 1) {
      inputQty.value = String(defaultQty);
    }
  }
  if (inputCategory) inputCategory.innerHTML = buildCategoryOptions(defaultCategory);

  const actionsEl = learnModeOverlay.querySelector('.learn-mode-actions');
  const vpeLabel = document.createElement('label');
  vpeLabel.className = 'learn-mode-label learn-vpe-row';
  vpeLabel.innerHTML = `
    <span>
      <input type="checkbox" id="learn-product-is-vpe" ${isKnownVpe ? 'checked' : ''}>
      Dieser Barcode ist eine VPE
    </span>
    <input type="number" id="learn-product-vpe-size" class="input-text-touch" min="2" step="0.1" value="${isKnownVpe ? defaultQty : 6}">
  `;
  actionsEl?.before(vpeLabel);

  const inputIsVpe = document.getElementById('learn-product-is-vpe');
  const inputVpeSize = document.getElementById('learn-product-vpe-size');
  const updateLotGate = () => {
    if (!btnLearnSave) return;
    const hasLot = Boolean(inputLot?.value.trim());
    btnLearnSave.disabled = !hasLot;
    btnLearnSave.setAttribute('aria-disabled', hasLot ? 'false' : 'true');
  };

  setTimeout(() => inputName?.focus(), 100);
  updateLotGate();
  inputLot?.addEventListener('input', updateLotGate);

  inputIsVpe?.addEventListener('change', () => {
    const size = Math.max(2, parseInt(inputVpeSize?.value || '6', 10) || 6);
    if (inputIsVpe.checked && inputQty) inputQty.value = String(size);
  });

  inputVpeSize?.addEventListener('input', () => {
    if (!inputIsVpe?.checked || !inputQty) return;
    const size = Math.max(2, parseInt(inputVpeSize.value || '6', 10) || 6);
    inputQty.value = String(size);
  });

  btnLearnCancel?.addEventListener('click', () => {
    resetScanState({ keepLearnOverlay: false });
    mhdState.playClickSound(700, 0.04, 0.12);
  });

  btnLearnSave?.addEventListener('click', async () => {
    if (!beginReceivingSaveButtonLock(btnLearnSave, updateLotGate)) return;

    const name = sanitizeProductName(inputName?.value.trim());
    const brand = sanitizeProductName(inputBrand?.value.trim() || '');
    const isVpe = Boolean(inputIsVpe?.checked);
    const qty = parseReceivingQty(inputQty?.value, isVpe ? 'Stk' : 'kg');
    const mhdDate = readGermanDateField(inputMhd) || today;
    const lot = inputLot?.value.trim() || '';
    const kategorie = normalizeMhdCategory(inputCategory?.value || '');
    const barcodeForSave = currentBarcode || cleanScannedBarcode(ean);
    const vpeSize = Math.max(2, parseFloat(String(inputVpeSize?.value || '6').replace(',', '.')) || 6);
    const inventoryBarcode = cleanScannedBarcode(productInfo?.einzelBarcode) || barcodeForSave;

    if (!name || !mhdDate) {
      if (!name) inputName?.focus();
      else inputMhd?.focus();
      mhdState.showHUD('Angaben fehlen', 'Bitte Artikelname und Mindesthaltbarkeit angeben.', '!');
      window.showToast?.('Bitte Artikelname und Mindesthaltbarkeit angeben.', 'warning');
      return;
    }

    if (!kategorie) {
      inputCategory?.focus();
      mhdState.showHUD('Kategorie fehlt', 'Bitte eine Kategorie wählen.', '!');
      return;
    }

    if (!lot) {
      inputLot?.focus();
      updateLotGate();
      mhdState.showHUD("LOT fehlt", "Bitte die Chargennummer eintragen.", "!");
      return;
    }

    if (!barcodeForSave) {
      mhdState.showHUD("Barcode fehlt", "Bitte den Artikel erneut scannen.", "!");
      resetScanState({ keepLearnOverlay: false });
      return;
    }

    const mhdTime = new Date(`${mhdDate}T00:00:00`);
    const todayTime = new Date();
    todayTime.setHours(0, 0, 0, 0);
    const tage = Number.isNaN(mhdTime.getTime())
      ? null
      : Math.ceil((mhdTime.getTime() - todayTime.getTime()) / 86400000);

    const allowed = await ensureMhdDatePlausible(mhdDate, {
      barcode: inventoryBarcode,
      kategorie,
    });
    if (!allowed) return;

    const postenId = buildMhdBatchDocId(inventoryBarcode, mhdDate);
    const existingBatch = findExistingMhdBatch(inventoryBarcode, mhdDate);
    const mergedQty = (existingBatch ? Number(existingBatch.qty ?? existingBatch.menge ?? 0) : 0) + qty;
    const newProduct = sanitizeMhdProductRecord({
      id: postenId,
      postenId,
      ean: inventoryBarcode,
      barcode: inventoryBarcode,
      scanBarcode: barcodeForSave,
      produkt: name,
      name,
      marke: brand,
      brand,
      mhd: mhdDate,
      mhdDate,
      mhdText: Number.isFinite(tage) ? `${tage} Resttage` : 'Neu eingelernt - MHD prüfen',
      mhdTimestamp: Number.isNaN(mhdTime.getTime()) ? null : mhdTime,
      date: mhdDate ? new Date(`${mhdDate}T00:00:00`).toLocaleDateString('de-DE') : new Date().toLocaleDateString('de-DE'),
      tage,
      resttage: tage,
      status: 'aktiv',
      qty: mergedQty,
      menge: mergedQty,
      eingangMenge: mergedQty,
      lot,
      chargenNummer: lot,
      kategorie,
      soldOut: false,
      vpeBarcode: isVpe ? barcodeForSave : '',
      vpeInhalt: isVpe ? vpeSize : '',
      source: 'wareneingang-app',
      postentyp: 'wareneingang',
      wareneingangAt: new Date().toISOString(),
      scannedBy: activeScan?.scannedBy || getAuditActorName(),
      tenantId: mhdState.tenantId,
      updatedAt: serverTimestampFallback(),
    });
    const auditedProduct = withHiddenAudit(newProduct, newProduct, { isCreate: !existingBatch });
    const writeOp = existingBatch ? 'update' : 'set';
    const newProductOnline = { ...auditedProduct.onlineData, updatedAt: serverTimestampFallback() };
    const queuedProduct = {
      ...auditedProduct.queueData,
      updatedAt: new Date().toISOString(),
    };
    if (existingBatch) {
      delete newProductOnline.createdAt;
      delete queuedProduct.createdAt;
      Object.assign(
        newProductOnline,
        buildMhdQtyCorrectionFields({
          previousQuantity: Number(existingBatch.qty ?? existingBatch.menge ?? 0),
          actor: getAuditActorName(),
        }),
      );
      Object.assign(
        queuedProduct,
        buildMhdQtyCorrectionFields({
          previousQuantity: Number(existingBatch.qty ?? existingBatch.menge ?? 0),
          actor: getAuditActorName(),
        }),
      );
    }

    try {
      if (btnLearnSave) {
        btnLearnSave.disabled = true;
        btnLearnSave.textContent = 'Speichere...';
      }
      const saveJobs = [
        postNewArticleToAppsScript({ ...newProduct, qty }),
        mhdState.writeOrQueueFirestore({
          collectionPath: mhdCollectionPath(),
          docId: postenId,
          op: writeOp,
          onlineData: newProductOnline,
          queueData: queuedProduct,
          offlineMessage: "Wareneingang wird nachträglich synchronisiert.",
        }),
      ];
      const saveResults = await Promise.allSettled(saveJobs);
      const failedSave = saveResults.find((result) => result.status === 'rejected');
      if (failedSave) {
        if (maybeResetOnFirestorePermissionError(failedSave.reason, 'receiving-learn-save')) return;
        console.warn('[CharcuLogic Firebase] Mindestens ein Speicherziel hat nicht geantwortet:', failedSave.reason);
      }
      const firestoreResult = saveResults[1]?.status === 'fulfilled' ? saveResults[1].value : null;
      saveProductMaster(newProduct);
      rememberMhdScanCategory(kategorie);
      if (isVpe) {
        saveVpeMaster({
          barcode: barcodeForSave,
          name,
          brand,
          category: kategorie,
          packageSize: vpeSize,
        });
      }
      activeScan = activeScan ? { ...activeScan, handled: true } : null;
      mhdState.onFormSaved(['manual-barcode-input']);
      mhdState.playClickSound(1300, 0.08, 0.2);
      const wasQueued = firestoreResult === 'queued';
      const qtyFrom = existingBatch ? Number(existingBatch.qty ?? existingBatch.menge ?? 0) : 0;
      void recordMhdMovement({
        product: { ...newProduct, id: postenId },
        qtyFrom,
        qtyTo: mergedQty,
        actionType: existingBatch ? 'menge' : 'neu',
      });
      if (lastScanInputSource === 'manual') {
        mhdState.showHUD(
          wasQueued ? "Lokal vorgemerkt" : "Lokal gesichert (Manuelle Eingabe)",
          wasQueued ? "Wird automatisch synchronisiert, sobald WLAN verfügbar ist." : `${qty} Stueck ${name} wurden erfasst.`
        );
        renderReceivingStatus({ lastScan: barcodeForSave, status: wasQueued ? 'Lokal vorgemerkt' : 'Gespeichert' });
      } else {
        mhdState.showHUD(
          wasQueued ? "Lokal vorgemerkt" : "Wareneingang gespeichert",
          wasQueued ? "Wird automatisch synchronisiert, sobald WLAN verfügbar ist." : `${qty} Stueck ${name} wurden erfasst.`
        );
        renderReceivingStatus({ lastScan: barcodeForSave, status: wasQueued ? 'Lokal vorgemerkt' : 'Gespeichert' });
      }
      resetScanState({ keepLearnOverlay: false });
    } catch (err) {
      if (maybeResetOnFirestorePermissionError(err, 'receiving-learn-save')) return;
      console.error('[CharcuLogic Firebase] Lernmodus speichern fehlgeschlagen:', err);
      mhdState.showHUD("Fehler", "Artikel konnte nicht gespeichert werden.", "!");
      resetScanState({ keepLearnOverlay: false });
    } finally {
      if (btnLearnSave) {
        btnLearnSave.disabled = false;
        btnLearnSave.textContent = 'Wareneingang speichern';
      }
    }
  });
}


function normalizeMhdCategory(kategorie) {
  const kat = (kategorie || '').trim();
  // Leere Kategorie nicht zu MoPro hochschreiben — Fallback entscheidet der Aufrufer / Keyword-Heuristik.
  if (!kat) return '';
  if (kat === 'kaese_theke' || kat === 'Käse-Theke') return MHD_CANONICAL_CATEGORIES.kuehlware;
  if (kat === '❄️Kühlware' || kat === '❄️ Kühlware') return MHD_CANONICAL_CATEGORIES.kuehlware;
  if (kat === 'Gewürze' || kat === '🌿Gewürze' || kat === '🌿 Gewürze') return MHD_CANONICAL_CATEGORIES.gewuerze;
  if (/getränke|getraenke/i.test(kat) || kat.startsWith('🍺')) return MHD_CANONICAL_CATEGORIES.getraenke;
  if (kat === 'MoPro' || kat === '🥛 MoPro') return MHD_CANONICAL_CATEGORIES.mopro;
  if (kat === 'Frische') return MHD_CANONICAL_CATEGORIES.frische;
  if (kat === 'Kühlware' || kat === 'Kuehlware') return MHD_CANONICAL_CATEGORIES.kuehlware;
  if (kat === 'Aufschnitt' || kat === '🥓 Aufschnitt' || kat === '🥓Aufschnitt') return MHD_CANONICAL_CATEGORIES.aufschnitt;
  if (kat === 'TK') return MHD_CANONICAL_CATEGORIES.tk;
  if (kat === 'Trockenware') return MHD_CANONICAL_CATEGORIES.trockenware;
  return kat;
}

function getProductCategory(prod) {
  const rawCategory = prod.kategorie || prod.category || prod.warenKategorie || '';
  const storedCategory = normalizeMhdCategory(rawCategory);
  const productName = prod.name || prod.produkt || prod.product || '';
  if (!storedCategory || storedCategory === MHD_CANONICAL_CATEGORIES.trockenware) {
    return inferMhdCategoryFromProductName(productName, storedCategory || MHD_CANONICAL_CATEGORIES.trockenware);
  }
  return storedCategory;
}


function computeResttageFromMhd(mhdDateStr) {
  const iso = normalizeDateInputToIso(mhdDateStr);
  if (!iso) return null;
  const mhdTime = new Date(`${iso}T00:00:00`);
  const todayTime = new Date();
  todayTime.setHours(0, 0, 0, 0);
  if (Number.isNaN(mhdTime.getTime())) return null;
  return Math.ceil((mhdTime.getTime() - todayTime.getTime()) / 86400000);
}

function getExplicitMhdDateValue(prod = {}) {
  return prod.mhd || prod.mhdDate || '';
}

function getMhdResttage(prod) {
  const computed = computeResttageFromMhd(getExplicitMhdDateValue(prod));
  if (Number.isFinite(computed)) return computed;
  const rawValue = prod.tage ?? prod.resttage;
  const days = Number(rawValue);
  if (Number.isFinite(days)) return days;
  return Number.POSITIVE_INFINITY;
}

function sortMhdProductsByResttage(products) {
  return [...products].sort((a, b) => getMhdResttage(a) - getMhdResttage(b));
}

/** Allgemeine Ansicht: zuerst nach Resttagen; bei Gleichstand MoPro → Kühlware → Trockenware. */
function sortMhdProductsForMonitor(products, categoryFilter = mhdState.categoryFilter) {
  return sortMhdProductsForMonitorPure(products, {
    categoryFilter,
    getResttage: getMhdResttage,
    getMonitorGroup: getMhdMonitorGroup,
  });
}

function getMhdMonitorHorizonDaysForProduct(prod, categoryFilter = mhdState.categoryFilter) {
  return getMhdMonitorHorizonDays(categoryFilter, getMhdMonitorGroup(prod));
}

function isMhdActionWindow(prod) {
  const days = getMhdResttage(prod);
  if (!Number.isFinite(days)) return false;
  const category = getProductCategory(prod);
  const upperLimit = category === MHD_TROCKEN_CATEGORY
    ? Math.max(15, getMhdActionWindowUpperLimit(category, prod))
    : getMhdActionWindowUpperLimit(category, prod);
  return days >= 1 && days <= upperLimit;
}

function matchesMhdMonitorHorizon(prod) {
  // Ohne 0er/Archiv-Filter: inaktive Posten (Raus/Ausverkauft/archiviert) nie in der Prüfliste.
  if (!mhdState.showZeroQty && isInactiveMhdChecklistDoc(prod)) return false;
  return matchesMhdMonitorHorizonDays(
    getMhdResttage(prod),
    mhdState.categoryFilter,
    getMhdMonitorGroup(prod),
  );
}

function getMhdMonitorEmptyHorizonText() {
  const filter = resolveMhdCategoryFilter(mhdState.categoryFilter);
  if (filter === 'alle') return 'im Zeitraum 0-7 Tage';
  if (filter === 'trockenware') return 'im Zeitraum 0-30 Tage';
  return 'im Zeitraum 0-2 Tage';
}

function filterMhdProducts(products) {
  const query = mhdState.searchQuery.trim();
  const scoped = query && isEanSearchQuery(query)
    ? filterMhdProductsByMonitorScope(products, { includeSearch: true })
    : filterMhdProductsByMonitorScope(products).filter((prod) => matchesMhdCompletionFilter(prod));
  if (mhdState.showZeroQty) return scoped;
  // Aktive Prüfliste: nie menge<=0, archived, active=false oder Raus/Ausverkauft/Abgeschrieben.
  return scoped.filter((prod) => isActiveMhdChecklistItem(prod));
}

function countZeroQtyInHorizon(products = mhdState.products) {
  const source = mhdState.showZeroQty
    ? products
    : (mhdState.zeroProducts?.length ? mhdState.zeroProducts : products);
  const localCount = source.filter((prod) => {
    if (mhdItemQuantity(prod) > 0) return false;
    const days = getMhdResttage(prod);
    if (!Number.isFinite(days)) return false;
    return days <= getMhdMonitorHorizonDaysForProduct(prod);
  }).length;
  if (mhdState.showZeroQty) return localCount;
  return Math.max(localCount, Number(mhdState.zeroQtyCount) || 0);
}

/** Later open batches for the same article (same EAN/name, later MHD). */
function getLaterBatchesForItem(prod) {
  const currentStamp = batchExpiryStamp(prod);
  if (!Number.isFinite(currentStamp)) return [];
  return getBatchesForArticle(prod).filter((batch) => {
    if (batch.id === prod.id) return false;
    const stamp = batchExpiryStamp(batch);
    return Number.isFinite(stamp) && stamp > currentStamp;
  });
}

function formatMhdBadgeDate(prod) {
  const dotted = formatMhdDateForCardMeta(prod);
  if (dotted) return dotted;
  const iso = normalizeDateInputToIso(getExplicitMhdDateValue(prod));
  if (!iso) return '–';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

function resolveMhdArticleExpandKey(prodOrId) {
  const prod = prodOrId && typeof prodOrId === 'object'
    ? prodOrId
    : (mhdState.products || []).find((entry) => entry.id === prodOrId);
  if (!prod) {
    const fallbackId = String(prodOrId || '');
    return fallbackId ? `id:${fallbackId}` : '';
  }
  const ean = cleanScannedBarcode(prod.ean || prod.barcode || prod.scanBarcode);
  if (ean) return `ean:${ean}`;
  const name = normalizeArticleName(prod.artikelName || prod.name || prod.produkt);
  if (name) return `name:${name}`;
  return prod.id ? `id:${prod.id}` : '';
}

function isMultiMhdAccordionExpanded(prodOrId) {
  const key = resolveMhdArticleExpandKey(prodOrId);
  if (!key || !(mhdState.expandedMultiMhdIds instanceof Set)) return false;
  return mhdState.expandedMultiMhdIds.has(key);
}

function applyMultiMhdAccordionDomState(prodOrId, expanded) {
  const id = prodOrId && typeof prodOrId === 'object'
    ? String(prodOrId.id || '')
    : String(prodOrId || '');
  if (!id) return false;
  const card = document.getElementById(`mhd-card-${id}`);
  if (!card) return false;
  const badge = card.querySelector('.mhd-multi-batch-badge');
  const content = card.querySelector('.mhd-accordion-content');
  const chevron = badge?.querySelector('.mhd-multi-batch-chevron');
  if (badge) {
    badge.classList.toggle('is-expanded', expanded);
    badge.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  }
  if (content) content.classList.toggle('is-open', expanded);
  if (chevron) chevron.textContent = expanded ? '▲' : '▼';
  return true;
}

function toggleMultiMhdAccordion(prodOrId) {
  const key = resolveMhdArticleExpandKey(prodOrId);
  if (!key) return false;
  if (!(mhdState.expandedMultiMhdIds instanceof Set)) {
    mhdState.expandedMultiMhdIds = new Set();
  }
  const willExpand = !mhdState.expandedMultiMhdIds.has(key);
  if (willExpand) mhdState.expandedMultiMhdIds.add(key);
  else mhdState.expandedMultiMhdIds.delete(key);

  if (!applyMultiMhdAccordionDomState(prodOrId, willExpand)) {
    renderMhdList();
  }
  return true;
}

function toggleMhdAccordion(button) {
  if (!button) return false;
  const id = button.getAttribute('data-mhd-id') || button.dataset?.mhdId;
  return toggleMultiMhdAccordion(id);
}

/** Verhindert Doppel-Toggle wenn iOS sowohl pointerdown als auch click feuert. */
let mhdMultiBatchToggleHandledByPointer = false;
let mhdMultiBatchToggleHandledTimer = null;

function isMhdAccordionToggleTarget(target) {
  return Boolean(target?.closest?.(
    '[data-action="toggle-mhd-accordion"], .mhd-multi-batch-badge, [data-mhd-command="toggle-multi-batch"]',
  ));
}

function handleMultiMhdAccordionToggleEvent(event, { fromPointer = false } = {}) {
  const button = event.target?.closest?.(
    '[data-action="toggle-mhd-accordion"], .mhd-multi-batch-badge, [data-mhd-command="toggle-multi-batch"]',
  );
  if (!button) return false;
  const id = button.getAttribute('data-mhd-id') || button.dataset?.mhdId;
  if (!id) return false;

  event.preventDefault();
  event.stopPropagation();
  button.classList.add('is-pressed');

  if (fromPointer) {
    mhdMultiBatchToggleHandledByPointer = true;
    if (mhdMultiBatchToggleHandledTimer != null) {
      window.clearTimeout(mhdMultiBatchToggleHandledTimer);
    }
    mhdMultiBatchToggleHandledTimer = window.setTimeout(() => {
      mhdMultiBatchToggleHandledByPointer = false;
      mhdMultiBatchToggleHandledTimer = null;
    }, 450);
    toggleMhdAccordion(button);
    return true;
  }

  if (mhdMultiBatchToggleHandledByPointer) {
    mhdMultiBatchToggleHandledByPointer = false;
    if (mhdMultiBatchToggleHandledTimer != null) {
      window.clearTimeout(mhdMultiBatchToggleHandledTimer);
      mhdMultiBatchToggleHandledTimer = null;
    }
    return true;
  }

  toggleMhdAccordion(button);
  return true;
}

function buildLaterMhdBadgeHtml(prod) {
  const later = getLaterBatchesForItem(prod);
  if (!later.length) return '';
  const next = later[0];
  const count = later.length;
  const nextLabel = formatMhdBadgeDate(next);
  const countLabel = count === 1
    ? '+1 Folge-Charge'
    : `+${count} Folge-Chargen`;
  const expanded = isMultiMhdAccordionExpanded(prod);
  const panelId = `mhd-multi-batch-panel-${prod.id}`;
  return `
    <button
      type="button"
      class="mhd-multi-batch-badge${expanded ? ' is-expanded' : ''}"
      data-action="toggle-mhd-accordion"
      data-mhd-command="toggle-multi-batch"
      data-mhd-id="${escapeHtml(prod.id)}"
      aria-expanded="${expanded ? 'true' : 'false'}"
      aria-controls="${escapeHtml(panelId)}"
    >
      <span class="mhd-multi-batch-badge-text">📦 ${countLabel} (nächste: ${escapeHtml(nextLabel)})</span>
      <span class="mhd-multi-batch-chevron" aria-hidden="true">${expanded ? '▲' : '▼'}</span>
    </button>`;
}

function buildLaterMhdAccordionRowHtml(batch) {
  const id = String(batch.id || '');
  const resttage = getMhdResttage(batch);
  const qty = mhdItemQuantity(batch);
  const dateLabel = formatMhdBadgeDate(batch);
  const qtyLabel = formatMhdQtyBadgeValue(qty);
  const ampelHtml = buildMhdAmpelBadgeHtml(resttage, batch);
  return `
    <div class="mhd-multi-batch-row mhd-accordion-row" data-mhd-multi-batch-row="${escapeHtml(id)}">
      <div class="mhd-multi-batch-row-head">
        <div class="mhd-multi-batch-row-date">${escapeHtml(dateLabel)}</div>
        ${ampelHtml}
      </div>
      <div class="mhd-multi-batch-row-controls">
        <button
          type="button"
          class="mhd-qty-badge mhd-multi-batch-qty"
          data-mhd-command="qty-edit"
          data-mhd-id="${escapeHtml(id)}"
          aria-label="Menge ${escapeHtml(qtyLabel)}, tippen zum Ändern"
        >
          <span class="mhd-qty-badge-label">Menge</span>
          <span class="mhd-qty-badge-value" data-mhd-qty-id="${escapeHtml(id)}">${escapeHtml(qtyLabel)}</span>
        </button>
        <div class="mhd-multi-batch-row-actions">
          <button type="button" class="btn-mhd-action btn-mhd-action--primary" data-mhd-command="action" data-mhd-id="${escapeHtml(id)}" data-mhd-action-status="geprueft">✓ OK</button>
          <button type="button" class="btn-mhd-action btn-mhd-action--raus" data-mhd-command="action" data-mhd-id="${escapeHtml(id)}" data-mhd-action-status="rausgenommen">📦 Raus</button>
        </div>
      </div>
    </div>`;
}

function buildLaterMhdAccordionHtml(prod) {
  const later = getLaterBatchesForItem(prod);
  if (!later.length) return '';
  const expanded = isMultiMhdAccordionExpanded(prod);
  const panelId = `mhd-multi-batch-panel-${prod.id}`;
  const body = later.map((batch) => buildLaterMhdAccordionRowHtml(batch)).join('')
    || `<div class="mhd-accordion-empty" role="status">Keine weiteren MHDs im Bestand gefunden.</div>`;
  return `
    <div
      class="mhd-multi-batch-accordion mhd-accordion-list mhd-accordion-content${expanded ? ' is-open' : ''}"
      id="${escapeHtml(panelId)}"
      role="region"
      aria-label="Weitere MHDs für ${escapeHtml(resolveMhdProductDisplayParts(prod).title || 'Artikel')}"
    >
      ${body}
    </div>`;
}

function formatMhdDateForCardMeta(prod = {}) {
  const rawMhd = getExplicitMhdDateValue(prod);
  const dotted = normalizeDateInputToDotted(rawMhd);
  return dotted || '';
}

function resolveMhdRecordActor(prod = {}) {
  const scannedBy = String(prod.scannedBy || '').trim();
  if (scannedBy) return scannedBy;
  const lieferant = String(prod.lieferant || '').trim();
  const match = /^Direkterfassung\s*\(([^)]+)\)/i.exec(lieferant);
  return match ? match[1].trim() : '';
}

function formatMhdRecordTimestampLabel(prod = {}) {
  const createdAt = resolveMhdRecordCreatedAt(prod);
  const correctedAt = resolveMhdQtyCorrectedAt(prod);
  const parts = [];

  if (createdAt) {
    const now = new Date();
    const isToday = createdAt.toDateString() === now.toDateString();
    const timeStr = createdAt.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    parts.push(isToday
      ? `Erfasst: ${timeStr} Uhr`
      : `Eingepflegt am ${createdAt.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })}, ${timeStr} Uhr`);
  }

  if (correctedAt) {
    const sameInstant = createdAt
      && Math.abs(correctedAt.getTime() - createdAt.getTime()) < 60_000;
    if (!sameInstant) {
      const corrDay = correctedAt.toLocaleDateString('de-DE', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
      const corrTime = correctedAt.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
      parts.push(`Menge korrigiert am ${corrDay}, ${corrTime} Uhr`);
    }
  }

  if (!parts.length) return '';
  let label = parts.join(' · ');
  const actor = resolveMhdRecordActor(prod);
  if (actor) label += ` (${actor})`;
  return label;
}

function appendMhdRecordActorLabel(label, prod = {}) {
  const actor = resolveMhdRecordActor(prod);
  if (!actor) return label;
  return `${label} (${actor})`;
}

function resolveMhdProductMetaSecondaryLabel(prod = {}) {
  const timestampLabel = formatMhdRecordTimestampLabel(prod);
  if (timestampLabel) return timestampLabel;

  const mhdDate = formatMhdDateForCardMeta(prod);
  if (mhdDate) return appendMhdRecordActorLabel(`MHD: ${mhdDate}`, prod);

  return appendMhdRecordActorLabel('Zugefügt vor Update', prod);
}

function getCategoryBadgeLabel(prod = {}) {
  const category = getProductCategory(prod);
  return category || 'Kategorie';
}

function getMhdCategoryShortLabel(prod = {}) {
  const raw = String(getProductCategory(prod) || '').trim();
  if (!raw) return 'Artikel';
  return raw
    .replace(/^🥛\s*/u, '')
    .replace(/^🥗\s*/u, '')
    .replace(/^🍎\s*/u, '')
    .replace(/^🥓\s*/u, '')
    .replace(/^🧊\s*/u, '')
    .replace(/^📦\s*/u, '')
    .replace(/^🌿\s*/u, '')
    .replace(/^🍺\s*/u, '')
    .replace(/^❄️\s*/u, '')
    .trim() || 'Artikel';
}

function resolveMhdCardKuerzel(prod = {}) {
  const brand = String(prod.brand || prod.marke || '').trim();
  if (brand) {
    const parts = brand.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return parts.map((part) => part.charAt(0)).join('').toUpperCase().slice(0, 4);
    }
    return brand.slice(0, 3).toUpperCase();
  }
  const actor = resolveMhdRecordActor(prod);
  if (!actor) return '';
  const parts = actor.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return parts.map((part) => part.charAt(0)).join('').toUpperCase().slice(0, 4);
  }
  return actor.slice(0, 3).toUpperCase();
}

function buildMhdCardCategoryLine(prod = {}) {
  const category = getMhdCategoryShortLabel(prod);
  const kuerzel = resolveMhdCardKuerzel(prod);
  return kuerzel ? `${category} · ${kuerzel}` : category;
}

function resolveMhdAmpelTone(resttage) {
  if (!Number.isFinite(resttage)) return 'unknown';
  if (resttage < 0) return 'expired';
  if (resttage === 0) return 'due';
  return 'future';
}

function resolveMhdAmpelDaysLabel(resttage) {
  if (!Number.isFinite(resttage)) return '—';
  if (resttage < 0) {
    const days = Math.abs(resttage);
    return resttage === -1 ? '🔴 GESTERN (-1 T)' : `🔴 -${days} TAGE`;
  }
  if (resttage === 0) return '🟡 HEUTE FÄLLIG';
  if (resttage === 1) return '🟢 MORGEN';
  return `🟢 IN ${resttage} TAGEN`;
}

function buildMhdAmpelBadgeHtml(resttage, prod = null) {
  const tone = resolveMhdAmpelTone(resttage);
  const daysLabel = resolveMhdAmpelDaysLabel(resttage);
  const dateRaw = prod ? formatMhdBadgeDate(prod) : '';
  const canToggleDate = Boolean(dateRaw) && dateRaw !== '–';
  if (!canToggleDate) {
    return `<span class="mhd-ampel-badge mhd-ampel--${tone}">${escapeHtml(daysLabel)}</span>`;
  }
  const dateLabel = `MHD ${dateRaw}`;
  return `<button
      type="button"
      class="mhd-ampel-badge mhd-days-badge mhd-ampel--${tone}"
      data-mhd-days-badge="1"
      data-mhd-days-label="${escapeHtml(daysLabel)}"
      data-mhd-date-label="${escapeHtml(dateLabel)}"
      data-mhd-badge-mode="days"
      aria-label="MHD-Datum anzeigen"
      title="Tippen für MHD-Datum"
    >${escapeHtml(daysLabel)}</button>`;
}

function formatMhdEanShortLabel(barcode) {
  return `EAN: …${String(barcode || '').slice(-4)}`;
}

function formatMhdEanFullLabel(barcode) {
  return `EAN: ${String(barcode || '')}`;
}

/** Tippbare EAN: zuerst gekürzt, tippen zeigt die komplette Nummer (Bestellportale). */
function buildMhdEanToggleHtml(barcode) {
  const clean = cleanScannedBarcode(barcode);
  if (!clean || clean.length < 4) return '';
  const shortLabel = formatMhdEanShortLabel(clean);
  const fullLabel = formatMhdEanFullLabel(clean);
  return `<button
    type="button"
    class="mhd-ean-toggle"
    data-mhd-ean-toggle="1"
    data-mhd-ean-short="${escapeHtml(shortLabel)}"
    data-mhd-ean-full="${escapeHtml(fullLabel)}"
    data-mhd-ean-value="${escapeHtml(clean)}"
    data-mhd-ean-mode="short"
    aria-label="Komplette EAN anzeigen"
    title="Tippen für komplette EAN"
  >${escapeHtml(shortLabel)}</button>`;
}

function buildMhdCompactMetaLine(prod = {}) {
  const parts = [];
  const barcode = cleanScannedBarcode(prod.ean || prod.barcode || prod.scanBarcode);
  if (barcode && barcode.length >= 4) {
    parts.push(`EAN: …${barcode.slice(-4)}`);
  }
  const teamOrKuerzel = resolveMhdRecordActor(prod)
    || String(prod.brand || prod.marke || '').trim()
    || resolveMhdCardKuerzel(prod);
  if (teamOrKuerzel) parts.push(teamOrKuerzel);
  const captureParts = buildMhdCaptureCorrectionMetaParts(prod);
  if (captureParts.length) {
    parts.push(...captureParts);
  } else {
    const mhdDate = formatMhdDateForCardMeta(prod);
    if (mhdDate) parts.push(`MHD: ${mhdDate}`);
  }
  return parts.join(' · ');
}

function resolveMhdCardUiSettings() {
  return readMhdCardUiSettings(getGlobalTenantId());
}

function buildMhdProductMetaHtml(prod = {}) {
  const parts = [];
  const barcode = cleanScannedBarcode(prod.ean || prod.barcode || prod.scanBarcode);
  if (barcode && barcode.length >= 4) {
    parts.push(buildMhdEanToggleHtml(barcode));
  } else if (isOfficeUser()) {
    const barcodeLabel = resolveMhdRecordBarcodeLabel(prod);
    if (barcodeLabel) parts.push(`<span>${escapeHtml(barcodeLabel)}</span>`);
  }
  const teamOrKuerzel = resolveMhdRecordActor(prod)
    || String(prod.brand || prod.marke || '').trim()
    || resolveMhdCardKuerzel(prod);
  if (teamOrKuerzel) {
    parts.push(`<span>${escapeHtml(teamOrKuerzel)}</span>`);
  } else {
    const brand = String(prod.brand || prod.marke || '').trim();
    const secondaryLabel = resolveMhdProductMetaSecondaryLabel(prod);
    if (brand) parts.push(`<span>${escapeHtml(brand)}</span>`);
    if (secondaryLabel) parts.push(`<span>${escapeHtml(secondaryLabel)}</span>`);
  }
  const captureParts = buildMhdCaptureCorrectionMetaParts(prod);
  if (captureParts.length) {
    captureParts.forEach((label) => {
      parts.push(`<span>${escapeHtml(label)}</span>`);
    });
  } else {
    const mhdDate = formatMhdDateForCardMeta(prod);
    if (mhdDate) parts.push(`<span>${escapeHtml(`MHD: ${mhdDate}`)}</span>`);
  }
  if (parts.length) {
    return parts.join('<span class="mhd-product-meta-sep" aria-hidden="true"> · </span>');
  }
  return escapeHtml(buildMhdCompactMetaLine(prod));
}

function resolveMhdRecordBarcodeLabel(prod = {}) {
  const barcode = cleanScannedBarcode(prod.ean || prod.barcode || prod.scanBarcode);
  if (!barcode || !/^\d{4,}$/.test(barcode)) return '';
  return formatMhdEanFullLabel(barcode);
}

function toggleMhdEanReveal(button) {
  if (!button) return;
  const shortLabel = button.dataset.mhdEanShort || '';
  const fullLabel = button.dataset.mhdEanFull || '';
  const showingFull = button.dataset.mhdEanMode === 'full';
  if (showingFull) {
    button.textContent = shortLabel;
    button.dataset.mhdEanMode = 'short';
    button.setAttribute('aria-label', 'Komplette EAN anzeigen');
    button.title = 'Tippen für komplette EAN';
    button.classList.remove('mhd-ean-toggle--full');
    return;
  }
  button.textContent = fullLabel;
  button.dataset.mhdEanMode = 'full';
  button.setAttribute('aria-label', 'EAN wieder kürzen');
  button.title = 'Tippen zum Einklappen';
  button.classList.add('mhd-ean-toggle--full');
}

async function copyMhdProductEan(prodOrId) {
  const prod = prodOrId && typeof prodOrId === 'object'
    ? prodOrId
    : mhdState.products.find((entry) => entry.id === prodOrId);
  const barcode = cleanScannedBarcode(prod?.ean || prod?.barcode || prod?.scanBarcode);
  if (!barcode) {
    window.showToast?.('Für diesen Artikel ist keine EAN hinterlegt.', 'warning');
    return false;
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(barcode);
    } else {
      const ta = document.createElement('textarea');
      ta.value = barcode;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    window.showToast?.(`EAN ${barcode} kopiert.`, 'success');
    return true;
  } catch (err) {
    console.error('[CharcuLogic MHD] EAN kopieren fehlgeschlagen:', err);
    window.showToast?.('EAN konnte nicht kopiert werden.', 'error');
    return false;
  }
}

function getProductBarcode(prod = {}) {
  return cleanScannedBarcode(prod.ean || prod.barcode || prod.scanBarcode || prod.id);
}

function findProductsByBarcode(barcode) {
  const clean = cleanScannedBarcode(barcode);
  if (!clean) return [];
  return mhdState.products.filter((entry) => getProductBarcode(entry) === clean);
}

function rememberCategoryForBarcode(product = {}, barcode, kategorie) {
  const clean = cleanScannedBarcode(barcode);
  if (!clean || !kategorie) return;
  const name = product.name || product.produkt || '';
  const brand = product.brand || product.marke || '';

  const productMaster = readLocalMaster(productMasterStorageKey());
  productMaster[clean] = {
    ...(productMaster[clean] || {}),
    barcode: clean,
    name: productMaster[clean]?.name || name,
    brand: productMaster[clean]?.brand || brand,
    category: kategorie,
  };
  writeLocalMaster(productMasterStorageKey(), productMaster);

  const vpeMaster = readLocalMaster(VPE_MASTER_STORAGE_KEY);
  if (vpeMaster[clean] || product.isVpe) {
    vpeMaster[clean] = {
      ...(vpeMaster[clean] || {}),
      barcode: clean,
      name: vpeMaster[clean]?.name || name,
      brand: vpeMaster[clean]?.brand || brand,
      category: kategorie,
      packageSize: Number(vpeMaster[clean]?.packageSize || product.packageSize || 1),
    };
    writeLocalMaster(VPE_MASTER_STORAGE_KEY, vpeMaster);
  }
}

function openPostenHistory(prodId) {
  const prod = mhdState.products.find((entry) => entry.id === prodId);
  if (!prod) return;
  const barcode = cleanScannedBarcode(prod.ean || prod.barcode || prod.scanBarcode);
  const posten = mhdState.products
    .filter((entry) => cleanScannedBarcode(entry.ean || entry.barcode || entry.scanBarcode) === barcode)
    .sort((a, b) => getMhdResttage(a) - getMhdResttage(b));

  showUtilityDialog('Posten-Historie', `
    <p class="learn-mode-desc">${escapeHtml(resolveMhdProductDisplayName(prod))} · Barcode ${escapeHtml(barcode)}</p>
    <div class="utility-list">
      ${posten.map((entry) => `
        <div class="utility-row recent-receipt-row">
          <div class="utility-row-title">${escapeHtml(resolveMhdProductDisplayName(entry))}</div>
          <div class="utility-row-meta">
            MHD: ${escapeHtml(formatMhdDateForCardMeta(entry) || '-')} · Resttage: ${escapeHtml(getMhdResttage(entry))} · Menge: ${escapeHtml(entry.qty ?? entry.menge ?? '-')}
          </div>
          <div class="utility-row-meta">${entry.soldOut ? 'Erledigt / abverkauft' : 'Aktiv'}</div>
        </div>
      `).join('')}
    </div>
  `);
}

function computeMhdAction(prod) {
  const tage = getMhdResttage(prod);
  const category = getProductCategory(prod);
  const key = resolveMhdActionKey(category, tage, prod);
  return getMhdActionStyle(key, category);
}

function readOriginalPrice(prod = {}) {
  const raw = prod.preis ?? prod.vkPreis ?? prod.verkaufspreis ?? prod.price ?? prod.einzelpreis ?? prod.vk;
  const number = typeof raw === 'string' ? Number(String(raw).trim().replace(',', '.')) : Number(raw);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function formatEuro(value) {
  return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(value);
}

function articleLabel(prod = {}) {
  return String(prod.artikelName || prod.name || prod.produkt || prod.bezeichnung || '');
}

function getMhdCardAction(prod) {
  const tage = getMhdResttage(prod);
  const category = getProductCategory(prod);
  const articleName = articleLabel(prod);
  if (Number.isFinite(tage) && tage < 0) {
    const key = 'tonne';
    const action = getMhdActionStyle(key, category);
    return {
      ...action,
      key,
      showPercentBadge: false,
      label: getMhdActionShortLabel(key, category),
      discount: null,
      price: null,
    };
  }
  const price = readOriginalPrice(prod);
  const discount = calculateDiscount(price ?? 0, tage, category, getGlobalTenantId(), articleName);
  if (discount.hasDiscount) {
    return {
      key: 'matrix',
      label: discount.badgeText,
      color: '#EF6C00',
      bg: 'rgba(239, 108, 0, 0.14)',
      showPercentBadge: true,
      discount,
      price,
    };
  }
  return {
    key: 'ok',
    label: '',
    color: '',
    bg: '',
    showPercentBadge: false,
    discount,
    price,
  };
}

function initMhdSubnavAndSearch() {
  const categoryButtons = document.querySelectorAll('[data-mhd-category-filter]');
  const horizonSelect = document.getElementById('mhd-horizon-select');
  const monitorHint = document.getElementById('mhd-monitor-hint');
  const toolbarAccordion = document.getElementById('mhd-toolbar-accordion');
  const searchInput = document.getElementById('mhd-search-input');
  const searchClear = document.getElementById('mhd-search-clear');
  const searchScan = document.getElementById('mhd-search-scan');

  const setMhdToolbarExpanded = (expanded) => {
    if (!toolbarAccordion) return;
    toolbarAccordion.open = expanded;
    refreshMhdToolbarSummary();
    if (expanded) {
      requestAnimationFrame(() => searchInput?.focus());
    }
  };

  const clearMhdSearch = () => {
    mhdState.searchQuery = '';
    if (searchInput) searchInput.value = '';
    refreshMhdToolbarSummary();
    renderMhdList();
  };

  applyMhdCategoryFilterOptions();
  applyMhdHorizonOptions();
  applyMhdCompletionFilterOptions();

  const updateMonitorHint = () => {
    updateMhdMonitorHintText(monitorHint);
    refreshMhdToolbarSummary();
  };
  updateMonitorHint();

  if (toolbarAccordion && toolbarAccordion.dataset.mhdBound !== '1') {
    toolbarAccordion.dataset.mhdBound = '1';
    toolbarAccordion.addEventListener('toggle', () => {
      refreshMhdToolbarSummary();
      if (toolbarAccordion.open) {
        requestAnimationFrame(() => searchInput?.focus());
      }
    });
  }

  if (categoryButtons.length && !document.getElementById('mhd-category-toggle')?.dataset.mhdBound) {
    const toggle = document.getElementById('mhd-category-toggle');
    if (toggle) toggle.dataset.mhdBound = '1';
    categoryButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const nextFilter = resolveMhdCategoryFilter(button.dataset.mhdCategoryFilter || 'alle');
        if (mhdState.categoryFilter === nextFilter) return;
        mhdState.categoryFilter = nextFilter;
        applyMhdCategoryFilterOptions();
        updateMonitorHint();
        refreshMhdToolbarSummary();
        updateMhdCompletionToggle();
        mhdState.playClickSound(940, 0.04, 0.12);
        renderMhdList();
      });
    });
  }

  const completionButtons = document.querySelectorAll('[data-mhd-completion-filter]');
  if (completionButtons.length && !document.getElementById('mhd-completion-toggle')?.dataset.mhdBound) {
    const completionToggle = document.getElementById('mhd-completion-toggle');
    if (completionToggle) completionToggle.dataset.mhdBound = '1';
    completionButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const nextFilter = button.dataset.mhdCompletionFilter || 'offen';
        if (mhdState.completionFilter === nextFilter) return;
        mhdState.completionFilter = nextFilter;
        applyMhdCompletionFilterOptions();
        refreshMhdToolbarSummary();
        mhdState.playClickSound(880, 0.04, 0.12);
        renderMhdList();
      });
    });
  }

  const categorySelect = document.getElementById('mhd-category-select');
  if (categorySelect && categorySelect.dataset.mhdBound !== '1') {
    categorySelect.dataset.mhdBound = '1';
    categorySelect.addEventListener('change', () => {
      mhdState.categoryFilter = resolveMhdCategoryFilter(categorySelect.value || 'alle');
      applyMhdCategoryFilterOptions();
      updateMonitorHint();
      refreshMhdToolbarSummary();
      mhdState.playClickSound(940, 0.04, 0.12);
      renderMhdList();
    });
  }

  if (horizonSelect && horizonSelect.dataset.mhdBound !== '1') {
    horizonSelect.dataset.mhdBound = '1';
    horizonSelect.addEventListener('change', () => {
      const selectedDays = Number(horizonSelect.value);
      mhdState.monitorHorizonDays = MHD_MONITOR_HORIZON_OPTIONS.includes(selectedDays)
        ? selectedDays
        : MHD_MONITOR_DEFAULT_HORIZON_DAYS;
      updateMonitorHint();
      mhdState.playClickSound(940, 0.04, 0.12);
      renderMhdList();
    });
  }

  const zeroToggle = document.getElementById('mhd-zero-qty-toggle');
  if (zeroToggle && zeroToggle.dataset.mhdBound !== '1') {
    zeroToggle.dataset.mhdBound = '1';
    zeroToggle.addEventListener('click', () => {
      mhdState.showZeroQty = !mhdState.showZeroQty;
      mhdState.playClickSound(940, 0.04, 0.12);
      if (mhdState.showZeroQty) {
        startMhdZeroQtyLiveSync();
      } else {
        stopMhdZeroQtyLiveSync();
        mergeMhdLiveProducts();
        renderMhdList();
      }
    });
  }

  searchClear?.addEventListener('click', () => {
    clearMhdSearch();
    searchInput?.focus();
  });

  searchInput?.addEventListener('input', (event) => {
    applyMhdSearchQuery(event.target.value);
  });

  searchScan?.addEventListener('click', () => {
    setMhdToolbarExpanded(true);
    openMhdSearchBarcodeScanner();
  });
  if (searchScan) searchScan.dataset.mhdBound = '1';

  searchInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setMhdToolbarExpanded(false);
  });
}

function mapMhdDoc(doc) {
  const data = doc.data();
  const computedTage = computeResttageFromMhd(getExplicitMhdDateValue(data));
  const storedTage = Number(data.tage ?? data.resttage);
  const tage = Number.isFinite(computedTage)
    ? computedTage
    : Number.isFinite(storedTage)
      ? storedTage
      : null;
  const category = getProductCategory({
    kategorie: data.kategorie,
    category: data.category,
    warenKategorie: data.warenKategorie,
    name: data.name,
    produkt: data.produkt,
  });
  const rawStatus = String(data.status || '').trim().toLowerCase();
  const keepBookedStatus = data.soldOut === true
    || data.archived === true
    || data.active === false
    || MHD_INACTIVE_STATUSES.has(rawStatus);
  let status = data.status;
  if (!keepBookedStatus && Number.isFinite(Number(tage))) {
    const actionKey = resolveMhdActionKey(category, tage, {
      ...data,
      kategorie: category,
      name: data.name,
      produkt: data.produkt,
    });
    status = mapMhdActionKeyToStatus(actionKey);
  }
  return {
    ...data,
    id: doc.id,
    ean: data.ean,
    name: sanitizeProductName(data.produkt || data.name || 'Unbekannt'),
    produkt: sanitizeProductName(data.produkt || data.name || 'Unbekannt'),
    brand: sanitizeProductName(data.marke || data.brand || ''),
    marke: sanitizeProductName(data.marke || data.brand || ''),
    qty: data.qty ?? data.menge ?? 0,
    menge: data.menge ?? data.qty ?? 0,
    tage,
    status: status || 'ok',
    mhdText: data.mhdText || (tage != null ? `${tage} Resttage` : ''),
    kategorie: data.kategorie || '',
    soldOut: data.soldOut ?? false,
    archived: data.archived === true,
    active: data.active !== false,
  };
}

function setMhdCloudSyncStatus(nextStatus) {
  mhdState.cloudSyncStatus = nextStatus;
}

function clearMhdCloudSyncTimeout() {
  if (!mhdState.cloudSyncTimeoutId) return;
  clearTimeout(mhdState.cloudSyncTimeoutId);
  mhdState.cloudSyncTimeoutId = null;
}

function clearMhdServerWaitTimeout() {
  if (!mhdState.serverWaitTimeoutId) return;
  clearTimeout(mhdState.serverWaitTimeoutId);
  mhdState.serverWaitTimeoutId = null;
}

function markMhdServerSnapshotSeen() {
  mhdState.awaitingServerSnapshot = false;
  clearMhdServerWaitTimeout();
}

function startMhdServerWaitHintTimeout() {
  clearMhdServerWaitTimeout();
  mhdState.serverWaitTimeoutId = setTimeout(() => {
    if (!mhdState.awaitingServerSnapshot) return;
    // Offline / sehr langsames Netz: Hinweis ausblenden, Cache weiter nutzen.
    mhdState.awaitingServerSnapshot = false;
    renderMhdList();
  }, MHD_SERVER_SYNC_HINT_TIMEOUT_MS);
}

function snapshotsIncludeServerData(snapshots = []) {
  return (snapshots || []).filter(Boolean).some((snap) => {
    const meta = snap?.metadata;
    return Boolean(meta) && meta.fromCache === false;
  });
}

function markMhdCloudSyncLoading() {
  setMhdCloudSyncStatus('loading');
  mhdState.awaitingServerSnapshot = true;
  clearMhdCloudSyncTimeout();
  startMhdServerWaitHintTimeout();
  // Nach max. 3s: lokalen Bestand zeigen falls vorhanden — sonst Fehler + Retry (kein Dauer-Skeleton).
  mhdState.cloudSyncTimeoutId = setTimeout(() => {
    if (mhdState.cloudSyncStatus !== 'loading') return;
    if (hasMhdCachedProducts()) {
      setMhdCloudSyncStatus('ready');
      mhdState.pendingCloudSync = false;
      renderMhdList();
      return;
    }
    // Kein Cache: Fehlerzustand mit Retry statt endlosem Skeleton.
    markMhdCloudSyncError();
    renderMhdList();
  }, MHD_CLOUD_SYNC_TIMEOUT_MS);
}

function markMhdCloudSyncReady() {
  clearMhdCloudSyncTimeout();
  mhdState.pendingCloudSync = false;
  setMhdCloudSyncStatus('ready');
}

function markMhdCloudSyncError() {
  clearMhdCloudSyncTimeout();
  clearMhdServerWaitTimeout();
  mhdState.pendingCloudSync = false;
  mhdState.awaitingServerSnapshot = false;
  setMhdCloudSyncStatus('error');
}

/** True once the first definitive cloud/cache hydration finished for this tenant session. */
function isMhdCloudLoadSettled() {
  return mhdState.cloudSyncStatus === 'ready' || mhdState.cloudSyncStatus === 'error';
}

function hasMhdCachedProducts() {
  return (Array.isArray(mhdState.products) && mhdState.products.length > 0)
    || (Array.isArray(mhdState.inStockProducts) && mhdState.inStockProducts.length > 0);
}

/**
 * Initial Loading vs. wirklich leer:
 * - Mit bereits hydrierten Artikeln nie den Spinner zeigen (Cache-first).
 * - Leermeldung erst nach settled (ready/error).
 * - idle/loading/pending ohne Artikel → ruhiger Ladezustand.
 */
function shouldShowMhdCloudLoadingState() {
  if (hasMhdCachedProducts()) return false;
  if (isMhdCloudLoadSettled()) return false;
  return mhdState.cloudSyncStatus === 'loading'
    || mhdState.cloudSyncStatus === 'idle'
    || mhdState.pendingCloudSync === true;
}

function buildMhdLoadingHtml() {
  return `
    <div class="mhd-loading-hint" role="status" aria-live="polite" aria-busy="true">
      <div class="mhd-loading-skeleton" aria-hidden="true">
        <div class="mhd-skeleton-card"></div>
        <div class="mhd-skeleton-card"></div>
        <div class="mhd-skeleton-card"></div>
      </div>
      <div class="mhd-loading-spinner" aria-hidden="true"></div>
      <p class="mhd-loading-text">Frische-Bestand wird geladen…</p>
    </div>`;
}

function updateMhdServerSyncHint() {
  const hint = document.getElementById('mhd-server-sync-hint');
  const show = isMhdAwaitingServerData();
  const wasLoading = Boolean(updateMhdServerSyncHint._wasLoading);
  // Banner bleibt im DOM (Tests/Binder), steuert aber nur noch die Header-Progress-Line.
  if (hint) {
    hint.hidden = true;
    hint.classList.add('hidden');
    hint.setAttribute('aria-busy', show ? 'true' : 'false');
  }
  updateMhdServerSyncHint._wasLoading = show;
  try {
    window.setHeaderCloudLoading?.(show);
    if (wasLoading && !show) window.rememberSuccessfulSync?.();
  } catch (_) { /* optional chrome */ }
}

function buildMhdLoadErrorHtml() {
  return `
    <div class="mhd-loading-hint mhd-load-error" role="alert" aria-live="assertive">
      <p class="mhd-loading-text">Frische-Bestand konnte nicht geladen werden.</p>
      <p class="mhd-loading-text" style="font-size:0.85rem;opacity:0.85;">Netz prüfen und erneut versuchen – lokale Scans bleiben erhalten.</p>
      <button type="button" class="btn btn-primary" data-mhd-retry-cloud="1">Erneut laden</button>
    </div>`;
}

function bindMhdLoadRetryOnce() {
  const container = document.getElementById('mhd-items-container');
  if (!container || container.dataset.mhdRetryBound === '1') return;
  container.dataset.mhdRetryBound = '1';
  container.addEventListener('click', (event) => {
    if (!event.target.closest('[data-mhd-retry-cloud]')) return;
    event.preventDefault();
    mhdState.pendingCloudSync = true;
    markMhdCloudSyncLoading();
    renderMhdList();
    startMhdLiveSync();
  });
}

function mhdLocalSnapshotKey(tenantId = '') {
  const tid = String(tenantId || resolveMhdTenantId() || '').trim() || 'default';
  return `${MHD_LOCAL_SNAPSHOT_PREFIX}${tid}`;
}

function persistMhdLocalSnapshot(products = []) {
  try {
    const tenantId = resolveMhdTenantId();
    if (!tenantId) return;
    const list = Array.isArray(products) ? products : [];
    if (!list.length) return;
    const compact = list.slice(0, MHD_LOCAL_SNAPSHOT_MAX_ITEMS).map((item) => ({
      id: item.id,
      name: item.name || item.produkt || item.product || '',
      qty: item.qty ?? item.menge ?? 0,
      menge: item.menge ?? item.qty ?? 0,
      mhd: item.mhd || item.mhdDate || item.expiryDate || '',
      mhdDate: item.mhdDate || item.mhd || '',
      status: item.status || 'ok',
      kategorie: item.kategorie || '',
      tage: item.tage ?? null,
      mhdText: item.mhdText || '',
      soldOut: item.soldOut === true,
      archived: item.archived === true,
      active: item.active !== false,
    }));
    localStorage.setItem(mhdLocalSnapshotKey(tenantId), JSON.stringify({
      savedAt: Date.now(),
      products: compact,
    }));
  } catch (err) {
    console.warn('[CharcuLogic MHD] Lokaler MHD-Snapshot konnte nicht gespeichert werden:', err);
  }
}

function hydrateMhdFromLocalSnapshot() {
  try {
    if (hasMhdCachedProducts()) return false;
    const tenantId = resolveMhdTenantId();
    if (!tenantId) return false;
    const raw = localStorage.getItem(mhdLocalSnapshotKey(tenantId));
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    const products = Array.isArray(parsed?.products) ? parsed.products : [];
    if (!products.length) return false;
    mhdState.inStockProducts = products.filter((item) => (Number(item.qty ?? item.menge) || 0) > 0);
    mergeMhdLiveProducts();
    // Cache sichtbar machen, ohne Sync als „fertig/leer“ zu markieren.
    renderMhdList();
    return true;
  } catch (err) {
    console.warn('[CharcuLogic MHD] Lokaler MHD-Snapshot konnte nicht geladen werden:', err);
    return false;
  }
}

function isMhdSnapshotWaitingForServer(snapshot) {
  return Boolean(snapshot?.metadata?.fromCache) && Boolean(snapshot?.empty);
}

function shouldKeepMhdCloudLoading(snapshots = [], expectedCount = 2) {
  const readySnaps = (snapshots || []).filter(Boolean);
  // Dual-Query (qty + menge): nicht „ready/leer“ melden, solange ein Listener fehlt —
  // sonst Empty-Flash bevor der zweite Snapshot ankommt.
  if (readySnaps.length < expectedCount) return true;
  // Firestore Persistence: leerer fromCache-Snapshot ≠ „wirklich leer“ —
  // erst Server-/definitive Antwort darf den Ladezustand beenden.
  return readySnaps.every((snap) => isMhdSnapshotWaitingForServer(snap));
}

function buildMhdListRenderKey(products = []) {
  return products.map((prod) => {
    const qty = mhdItemQuantity(prod);
    const mhd = String(prod?.mhd || prod?.mhdDate || prod?.expiryDate || '');
    const status = String(prod?.status || '');
    // Completion/action must participate — otherwise exit-animation cards
    // (mhd-card--leaving, pointer-events:none) can stick when qty/mhd/status are unchanged.
    const checked = String(prod?.lastCheckedDate || prod?.lastMhdCheckDate || '');
    const action = String(prod?.mhdActionStatus || '');
    return `${prod?.id || ''}:${qty}:${mhd}:${status}:${checked}:${action}`;
  }).join('|');
}

function isAusverkauftMhdDoc(data = {}) {
  if (data.soldOut === true) return true;
  if (data.archived === true || data.active === false) return true;
  const status = String(data.status || '').toLowerCase();
  return MHD_INACTIVE_STATUSES.has(status);
}

function mergeMhdDocsById(...docLists) {
  const byId = new Map();
  docLists.flat().forEach((item) => {
    if (!item?.id) return;
    byId.set(item.id, item);
  });
  return [...byId.values()];
}

function mergeMhdLiveProducts() {
  const inStock = Array.isArray(mhdState.inStockProducts) ? mhdState.inStockProducts : [];
  const cloudProducts = !mhdState.showZeroQty
    ? inStock
    : mergeMhdDocsById(inStock, Array.isArray(mhdState.zeroProducts) ? mhdState.zeroProducts : []);
  // Lokale Entwürfe (pendingChanges) haben Vorrang vor jedem Live-Snapshot —
  // sonst werden lastCheckedDate / mhdActionStatus bei onSnapshot verworfen.
  mhdState.products = mergeCloudProductsWithPendingChanges(cloudProducts);
  return mhdState.products;
}

function stopMhdLiveSync() {
  if (mhdState.unsubscribe) {
    mhdState.unsubscribe();
    mhdState.unsubscribe = null;
  }
  stopMhdZeroQtyLiveSync();
}

function stopMhdZeroQtyLiveSync() {
  if (mhdState.unsubscribeZero) {
    mhdState.unsubscribeZero();
    mhdState.unsubscribeZero = null;
  }
  mhdState.zeroProducts = [];
}

async function refreshMhdZeroQtyCount() {
  if (!canStartMhdFirestoreLiveSync() || !mhdState.db) {
    mhdState.zeroQtyCount = 0;
    updateZeroQtyToggleUi();
    return;
  }
  try {
    const coll = mhdState.db.collection(mhdCollectionPath());
    const qtyQuery = coll.where('qty', '==', 0);
    if (typeof qtyQuery.count === 'function') {
      const agg = await qtyQuery.count().get();
      mhdState.zeroQtyCount = Number(agg.data()?.count || 0);
    } else {
      const snap = await qtyQuery.limit(1).get();
      mhdState.zeroQtyCount = snap.empty ? 0 : Math.max(1, mhdState.zeroQtyCount || 1);
    }
  } catch (err) {
    if (maybeResetOnFirestorePermissionError(err, 'refreshMhdZeroQtyCount')) return;
    console.warn('[CharcuLogic MHD] 0er-Zähler konnte nicht geladen werden:', err);
  }
  updateZeroQtyToggleUi();
}

function startMhdZeroQtyLiveSync() {
  if (!canStartMhdFirestoreLiveSync() || !mhdState.db) return;
  stopMhdZeroQtyLiveSync();
  const coll = mhdState.db.collection(mhdCollectionPath());
  const unsubscribers = [];

  const applyZeroSnapshots = (snapshots) => {
    const mapped = mergeMhdDocsById(
      ...snapshots.map((snapshot) => (snapshot?.docs || []).map(mapMhdDoc)),
    ).filter((item) => mhdItemQuantity(item) <= 0);
    mhdState.zeroProducts = mapped;
    mhdState.zeroQtyCount = mapped.length;
    mergeMhdLiveProducts();
    renderMhdList();
    refreshMhdAdminSearchFromCache();
  };

  /** @type {FirebaseFirestore.QuerySnapshot[]} */
  const snaps = [null, null];
  const onErr = (err) => {
    if (maybeResetOnFirestorePermissionError(err, 'loadMhdZeroQty')) return;
    console.error('[CharcuLogic Firebase] MHD 0er Live-Sync Fehler:', err);
  };

  unsubscribers.push(
    coll.where('qty', '==', 0).onSnapshot((snapshot) => {
      snaps[0] = snapshot;
      applyZeroSnapshots(snaps.filter(Boolean));
    }, onErr),
  );
  unsubscribers.push(
    coll.where('menge', '==', 0).onSnapshot((snapshot) => {
      snaps[1] = snapshot;
      applyZeroSnapshots(snaps.filter(Boolean));
    }, onErr),
  );

  mhdState.unsubscribeZero = () => {
    unsubscribers.forEach((unsub) => {
      try { unsub(); } catch (_) { /* noop */ }
    });
  };
}

function loadMhdFromCloud() {
  // Sofort-Hydration aus lokalem Snapshot (<150 ms), bevor Auth/Firestore greifen.
  hydrateMhdFromLocalSnapshot();

  if (!canStartMhdFirestoreLiveSync()) {
    // Auth/Listener noch nicht bereit: Ladezustand halten, kein Leermeldungs-Flackern.
    mhdState.pendingCloudSync = true;
    markMhdCloudSyncLoading();
    renderMhdList();
    return;
  }
  if (!resolveMhdTenantId()) {
    mhdState.pendingCloudSync = true;
    markMhdCloudSyncLoading();
    renderMhdList();
    return;
  }
  if (!isFirebaseReady() || !mhdState.db) {
    mhdState.pendingCloudSync = true;
    markMhdCloudSyncLoading();
    renderMhdList();
    return;
  }

  const tenantId = resolveMhdTenantId();
  const tenantChanged = Boolean(
    tenantId
    && mhdState.lastSyncedTenantId
    && mhdState.lastSyncedTenantId !== tenantId,
  );
  if (tenantChanged) {
    mhdState.products = [];
    mhdState.inStockProducts = [];
    mhdState.zeroProducts = [];
    mhdState.zeroQtyCount = 0;
    const container = document.getElementById('mhd-items-container');
    if (container) {
      container.dataset.mhdRenderMode = '';
      container.dataset.mhdRenderKey = '';
    }
  }

  mhdState.pendingCloudSync = false;
  // Cache-first: wenn bereits Artikel im Speicher sind, kein Spinner-Overlay —
  // still im Hintergrund weiter synchronisieren.
  if (!hasMhdCachedProducts() || tenantChanged) {
    markMhdCloudSyncLoading();
    renderMhdList();
  } else if (!isMhdCloudLoadSettled()) {
    markMhdCloudSyncLoading();
  }

  stopMhdLiveSync();

  const coll = mhdState.db.collection(mhdCollectionPath());
  /** @type {FirebaseFirestore.QuerySnapshot[]} */
  const inStockSnaps = [null, null];
  const unsubscribers = [];

  const applyInStock = () => {
    const readySnaps = inStockSnaps.filter(Boolean);
    if (!readySnaps.length) return;

    const mapped = mergeMhdDocsById(
      ...readySnaps.map((snapshot) => (snapshot.docs || []).map(mapMhdDoc)),
    ).filter((item) => isActiveMhdChecklistItem(item));
    mhdState.inStockProducts = mapped;
    mergeMhdLiveProducts();

    const waitingForServer = shouldKeepMhdCloudLoading(inStockSnaps, 2);
    if (snapshotsIncludeServerData(inStockSnaps)) {
      markMhdServerSnapshotSeen();
    }
    // Cache-Hydration: sobald Artikel da sind (auch fromCache), sofort zeigen.
    // Nur bei unvollständigen/leeren fromCache-Snapshots weiter laden.
    // Hinweis „Cloud-Abgleich“ bleibt bis zum echten Server-Snapshot (oder Timeout).
    if (!waitingForServer || hasMhdCachedProducts()) {
      markMhdCloudSyncReady();
      if (tenantId) mhdState.lastSyncedTenantId = tenantId;
      if (hasMhdCachedProducts()) {
        persistMhdLocalSnapshot(mhdState.products);
      }
    }
    renderMhdList();
    refreshMhdAdminSearchFromCache();
  };

  const onErr = (err) => {
    if (maybeResetOnFirestorePermissionError(err, 'loadMhdFromCloud')) return;
    console.error('[CharcuLogic Firebase] MHD Live-Sync Fehler:', err);
    markMhdCloudSyncError();
    renderMhdList();
  };

  // Default: only in-stock docs (skip historical zero-qty / ausverkauft backlog).
  unsubscribers.push(
    coll.where('qty', '>', 0).onSnapshot((snapshot) => {
      inStockSnaps[0] = snapshot;
      applyInStock();
    }, onErr),
  );
  unsubscribers.push(
    coll.where('menge', '>', 0).onSnapshot((snapshot) => {
      inStockSnaps[1] = snapshot;
      applyInStock();
    }, onErr),
  );

  mhdState.unsubscribe = () => {
    unsubscribers.forEach((unsub) => {
      try { unsub(); } catch (_) { /* noop */ }
    });
  };

  void refreshMhdZeroQtyCount();
  if (mhdState.showZeroQty) startMhdZeroQtyLiveSync();
}

async function isMhdCollectionEmpty() {
  if (!canStartMhdFirestoreLiveSync()) return true;
  const snap = await mhdState.db.collection(mhdCollectionPath()).limit(1).get();
  return snap.empty;
}

async function importMhdBestandToCloud() {
  if (!canStartMhdFirestoreLiveSync()) return;
  if (!isFirebaseReady() || !mhdState.db) {
    return;
  }
  try {
    const empty = await isMhdCollectionEmpty();
    if (!empty) {
      console.info('[CharcuLogic Firebase] mhd_liste nicht leer – MHD-Seed übersprungen.');
      return;
    }
    await Promise.all(
      mhdBestandSeed.map((item) =>
        mhdState.db.collection(mhdCollectionPath()).doc(item.id).set(item)
      )
    );
    console.info(`[CharcuLogic Firebase] ${mhdBestandSeed.length} MHD-Artikel in Firestore geseedet.`);
  } catch (err) {
    if (maybeResetOnFirestorePermissionError(err, 'importMhdBestandToCloud')) return;
    console.error('[CharcuLogic Firebase] MHD-Seed fehlgeschlagen:', err);
  }
}

function normalizeAdminSearchQuery(value = '') {
  return String(value || '').trim();
}

function isAdminBarcodeSearchQuery(query = '') {
  const clean = cleanScannedBarcode(query);
  return Boolean(clean && /^\d{4,}$/.test(clean));
}

function matchesAdminSearchLocally(prod = {}, needle = '', rawQuery = '') {
  const name = String(prod.name || prod.produkt || '').toLowerCase();
  const brand = String(prod.brand || prod.marke || '').toLowerCase();
  const barcode = getProductBarcode(prod);
  if (isAdminBarcodeSearchQuery(rawQuery)) {
    return barcode === cleanScannedBarcode(rawQuery);
  }
  const cleanNeedle = cleanScannedBarcode(rawQuery) || '';
  return name.includes(needle)
    || brand.includes(needle)
    || (cleanNeedle && barcode.includes(cleanNeedle));
}

function mergeMhdAdminSearchDocs(...snapshots) {
  const byId = new Map();
  snapshots.forEach((snapshot) => {
    snapshot?.docs?.forEach((doc) => {
      if (!byId.has(doc.id)) byId.set(doc.id, mapMhdDoc(doc));
    });
  });
  return [...byId.values()];
}

async function fetchMhdAdminSearchSnapshot(queryPromise) {
  try {
    return await queryPromise;
  } catch (err) {
    if (maybeResetOnFirestorePermissionError(err, 'queryMhdListeAdmin')) return { docs: [] };
    console.warn('[CharcuLogic MHD Admin] Firestore-Suche fehlgeschlagen:', err);
    return { docs: [] };
  }
}

async function queryMhdListeAdmin(searchText = '') {
  if (!mhdState.db || !canStartMhdFirestoreLiveSync()) return [];
  const query = normalizeAdminSearchQuery(searchText);
  if (query.length < 2) return [];

  const coll = mhdState.db.collection(mhdCollectionPath());
  const snapshots = [];

  if (isAdminBarcodeSearchQuery(query)) {
    const barcode = cleanScannedBarcode(query);
    const [eanSnap, barcodeSnap, scanSnap] = await Promise.all([
      fetchMhdAdminSearchSnapshot(coll.where('ean', '==', barcode).limit(MHD_ADMIN_SEARCH_LIMIT).get()),
      fetchMhdAdminSearchSnapshot(coll.where('barcode', '==', barcode).limit(MHD_ADMIN_SEARCH_LIMIT).get()),
      fetchMhdAdminSearchSnapshot(coll.where('scanBarcode', '==', barcode).limit(MHD_ADMIN_SEARCH_LIMIT).get()),
    ]);
    snapshots.push(eanSnap, barcodeSnap, scanSnap);
  } else {
    const prefixVariants = [...new Set([
      query,
      query.charAt(0).toUpperCase() + query.slice(1),
      query.toLowerCase(),
    ])].filter(Boolean);

    for (const prefix of prefixVariants) {
      const end = `${prefix}\uf8ff`;
      const [nameSnap, produktSnap] = await Promise.all([
        fetchMhdAdminSearchSnapshot(
          coll.where('name', '>=', prefix).where('name', '<=', end).limit(MHD_ADMIN_SEARCH_LIMIT).get(),
        ),
        fetchMhdAdminSearchSnapshot(
          coll.where('produkt', '>=', prefix).where('produkt', '<=', end).limit(MHD_ADMIN_SEARCH_LIMIT).get(),
        ),
      ]);
      snapshots.push(nameSnap, produktSnap);
    }
  }

  const needle = query.toLowerCase();
  const byId = new Map(mergeMhdAdminSearchDocs(...snapshots).map((prod) => [prod.id, prod]));
  mhdState.products.forEach((prod) => {
    if (matchesAdminSearchLocally(prod, needle, query)) {
      byId.set(prod.id, prod);
    }
  });

  return sortMhdProductsByResttage([...byId.values()])
    .filter((prod) => matchesAdminSearchLocally(prod, needle, query))
    .slice(0, MHD_ADMIN_SEARCH_LIMIT);
}

function syncMhdAdminSearchLayout() {
  const mainList = document.getElementById('mhd-items-container');
  const hasQuery = normalizeAdminSearchQuery(mhdAdminSearchState.query).length >= 2;
  if (!mainList || !isOfficeUser()) return;
  mainList.hidden = hasQuery;
  mainList.style.display = hasQuery ? 'none' : '';
}

function clearMhdAdminSearch() {
  mhdAdminSearchState.query = '';
  mhdAdminSearchState.results = [];
  mhdAdminSearchState.loading = false;
  mhdAdminSearchState.requestId += 1;
  if (mhdAdminSearchState.debounceTimer) {
    clearTimeout(mhdAdminSearchState.debounceTimer);
    mhdAdminSearchState.debounceTimer = null;
  }
  const input = document.getElementById('mhd-admin-search-input');
  if (input) input.value = '';
  syncMhdAdminSearchLayout();
  renderMhdAdminSearchResults();
}

function renderMhdAdminSearchResults() {
  const container = document.getElementById('mhd-admin-search-results');
  const statusEl = document.getElementById('mhd-admin-search-status');
  if (!container) return;

  const query = normalizeAdminSearchQuery(mhdAdminSearchState.query);
  syncMhdAdminSearchLayout();

  if (query.length < 2) {
    container.hidden = true;
    container.innerHTML = '';
    if (statusEl) statusEl.hidden = true;
    return;
  }

  container.hidden = false;
  if (statusEl) statusEl.hidden = false;

  if (mhdAdminSearchState.loading) {
    container.innerHTML = '<div class="mhd-empty-hint">Suche läuft…</div>';
    if (statusEl) statusEl.textContent = 'Firestore-Abfrage läuft…';
    return;
  }

  const results = mhdAdminSearchState.results;
  if (statusEl) {
    statusEl.textContent = results.length
      ? `${results.length} Treffer für „${query}“`
      : `Keine Treffer für „${query}“`;
  }

  if (!results.length) {
    container.innerHTML = '<div class="mhd-empty-hint">Kein passender Bestandseintrag gefunden.</div>';
    return;
  }

  container.innerHTML = results.map((prod) => buildMhdCardHtml(prod)).join('');
}

function refreshMhdAdminSearchFromCache() {
  const query = normalizeAdminSearchQuery(mhdAdminSearchState.query);
  if (query.length < 2 || !isOfficeUser() || mhdAdminSearchState.loading) return;
  const needle = query.toLowerCase();
  const byId = new Map(mhdAdminSearchState.results.map((prod) => [prod.id, prod]));
  mhdState.products.forEach((prod) => {
    if (matchesAdminSearchLocally(prod, needle, query)) {
      byId.set(prod.id, prod);
    }
  });
  mhdAdminSearchState.results = sortMhdProductsByResttage([...byId.values()])
    .filter((prod) => matchesAdminSearchLocally(prod, needle, query))
    .slice(0, MHD_ADMIN_SEARCH_LIMIT);
  renderMhdAdminSearchResults();
}

function scheduleMhdAdminSearch(rawQuery = '') {
  const query = normalizeAdminSearchQuery(rawQuery);
  mhdAdminSearchState.query = query;
  mhdAdminSearchState.requestId += 1;
  const requestId = mhdAdminSearchState.requestId;

  if (mhdAdminSearchState.debounceTimer) {
    clearTimeout(mhdAdminSearchState.debounceTimer);
  }

  if (query.length < 2) {
    mhdAdminSearchState.loading = false;
    mhdAdminSearchState.results = [];
    renderMhdAdminSearchResults();
    return;
  }

  mhdAdminSearchState.loading = true;
  renderMhdAdminSearchResults();

  mhdAdminSearchState.debounceTimer = setTimeout(() => {
    void (async () => {
      const results = await queryMhdListeAdmin(query);
      if (requestId !== mhdAdminSearchState.requestId) return;
      mhdAdminSearchState.loading = false;
      mhdAdminSearchState.results = results;
      renderMhdAdminSearchResults();
    })();
  }, MHD_ADMIN_SEARCH_DEBOUNCE_MS);
}

function initMhdAdminSearch() {
  const section = document.getElementById('mhd-admin-search');
  const input = document.getElementById('mhd-admin-search-input');
  if (!section || !input || section.dataset.mhdAdminBound === '1') return;
  section.dataset.mhdAdminBound = '1';

  input.addEventListener('input', (event) => {
    scheduleMhdAdminSearch(event.target.value);
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      clearMhdAdminSearch();
      section.open = false;
    }
  });

  section.addEventListener('toggle', () => {
    if (!section.open) clearMhdAdminSearch();
  });
}

export function updateMhdAdminSearchVisibility(isAdmin = isOfficeUser()) {
  const section = document.getElementById('mhd-admin-search');
  if (!section) return;
  section.hidden = !isAdmin;
  if (!isAdmin) {
    section.open = false;
    clearMhdAdminSearch();
  }
}

function normalizeArticleName(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function articleLookup(articleOrEan) {
  if (articleOrEan && typeof articleOrEan === 'object') {
    return {
      ean: cleanScannedBarcode(articleOrEan.ean || articleOrEan.barcode || articleOrEan.scanBarcode || ''),
      name: normalizeArticleName(articleOrEan.artikelName || articleOrEan.name || articleOrEan.produkt || ''),
    };
  }
  const raw = String(articleOrEan || '').trim();
  const byId = (mhdState.products || []).find((entry) => entry.id === raw);
  if (byId) return articleLookup(byId);
  const ean = cleanScannedBarcode(raw);
  if (ean && ean === raw.replace(/\s+/g, '')) {
    const named = (mhdState.products || []).find((entry) =>
      cleanScannedBarcode(entry.ean || entry.barcode || entry.scanBarcode) === ean
    );
    return {
      ean,
      name: named ? normalizeArticleName(named.artikelName || named.name || named.produkt) : '',
    };
  }
  return { ean: '', name: normalizeArticleName(raw) };
}

function mhdItemQuantity(item) {
  const qty = Number(item?.menge ?? item?.qty ?? 0);
  return Number.isFinite(qty) ? qty : 0;
}

function isOpenMhdBatch(item) {
  if (!item) return false;
  return isActiveMhdChecklistItem(item);
}

function batchExpiryStamp(item) {
  const iso = normalizeDateInputToIso(getExplicitMhdDateValue(item));
  if (!iso) return Number.POSITIVE_INFINITY;
  const time = new Date(`${iso}T00:00:00`).getTime();
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
}

export function getBatchesForArticle(articleOrEan) {
  const query = articleLookup(articleOrEan);
  if (!query.ean && !query.name) return [];
  return (mhdState.products || [])
    .filter((item) => {
      if (!isOpenMhdBatch(item)) return false;
      const itemEan = cleanScannedBarcode(item.ean || item.barcode || item.scanBarcode);
      const itemName = normalizeArticleName(item.artikelName || item.name || item.produkt);
      const eanMatch = Boolean(query.ean && itemEan && itemEan === query.ean);
      const nameMatch = Boolean(query.name && itemName && itemName === query.name);
      return eanMatch || nameMatch;
    })
    .sort((left, right) => batchExpiryStamp(left) - batchExpiryStamp(right));
}

function formatRestlaufzeit(tage) {
  if (!Number.isFinite(tage)) return 'Datum offen';
  if (tage < 0) return `seit ${Math.abs(tage)} Tagen abgelaufen`;
  if (tage === 0) return 'heute';
  if (tage === 1) return 'morgen';
  return `in ${tage} Tagen`;
}

function formatShelfDiscount(prod) {
  const discount = calculateDiscount(
    readOriginalPrice(prod) ?? 0,
    getMhdResttage(prod),
    getProductCategory(prod),
    getGlobalTenantId(),
    articleLabel(prod),
  );
  return discount.hasDiscount ? `-${discount.discountPercent} %` : '—';
}

function parseStichprobeDate(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 6) {
    return normalizeDateInputToIso(`${digits.slice(0, 2)}.${digits.slice(2, 4)}.20${digits.slice(4, 6)}`);
  }
  if (digits.length === 8) {
    return normalizeDateInputToIso(`${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4, 8)}`);
  }
  return normalizeDateInputToIso(raw);
}

function rememberLocalMhdBatch(payload) {
  const local = {
    ...payload,
    id: payload.id,
    name: payload.name,
    qty: payload.qty,
    menge: payload.menge,
    tage: payload.tage,
    soldOut: false,
  };
  const existing = mhdState.products.findIndex((entry) => entry.id === payload.id);
  if (existing >= 0) mhdState.products[existing] = { ...mhdState.products[existing], ...local };
  else mhdState.products.push(local);

  if (!Array.isArray(mhdState.inStockProducts)) mhdState.inStockProducts = [];
  const stockIdx = mhdState.inStockProducts.findIndex((entry) => entry.id === payload.id);
  if (mhdItemQuantity(local) > 0) {
    if (stockIdx >= 0) mhdState.inStockProducts[stockIdx] = { ...mhdState.inStockProducts[stockIdx], ...local };
    else mhdState.inStockProducts.push(local);
  } else if (stockIdx >= 0) {
    mhdState.inStockProducts.splice(stockIdx, 1);
  }
}

async function saveStichprobeBatch(source, rawDate, rawQty) {
  const iso = parseStichprobeDate(rawDate);
  const qty = Math.round(Number(rawQty));
  if (!iso) {
    mhdState.showHUD('MHD fehlt', 'Bitte das Datum als TTMMJJ eingeben.', '!');
    return false;
  }
  if (!Number.isFinite(qty) || qty < 1) {
    mhdState.showHUD('Menge fehlt', 'Bitte mindestens 1 Stück eintragen.', '!');
    return false;
  }
  const name = mhdProductName(source) || 'Artikel';
  const ean = cleanScannedBarcode(source.ean || source.barcode || source.scanBarcode);
  const kategorie = getProductCategory(source);
  const allowed = await ensureMhdDatePlausible(iso, { barcode: ean, kategorie });
  if (!allowed) return false;
  const tage = computeResttageFromMhd(iso);
  const actionKey = Number.isFinite(tage) ? resolveMhdActionKey(kategorie, tage, source) : 'ok';
  const postenId = createReceivingPostenId(ean || source.id || 'stichprobe', iso);
  const payload = {
    id: postenId,
    postenId,
    produkt: name,
    name,
    marke: source.marke || source.brand || '',
    brand: source.brand || source.marke || '',
    mhd: iso,
    mhdDate: iso,
    mhdText: Number.isFinite(tage) ? `${tage} Resttage` : 'Stichprobe',
    date: mhdDateToDisplay(iso),
    tage,
    resttage: tage,
    status: mapMhdActionKeyToStatus(actionKey),
    qty,
    menge: qty,
    eingangMenge: qty,
    einheit: 'Stk',
    mengeEinheit: 'Stk',
    kategorie,
    warenKategorie: source.warenKategorie || kategorie,
    soldOut: false,
    source: 'mhd-stichprobe',
    postentyp: 'stichprobe',
    erfassungsDatum: new Date().toISOString().slice(0, 10),
    wareneingangAt: new Date().toISOString(),
    tenantId: mhdState.tenantId,
  };
  if (ean) {
    payload.ean = ean;
    payload.barcode = ean;
    payload.scanBarcode = ean;
  }
  const audited = withSanitizedMhdAudit(payload, { ...payload, updatedAt: new Date().toISOString() });
  await mhdState.writeOrQueueFirestore({
    collectionPath: mhdCollectionPath(),
    docId: postenId,
    op: 'set',
    onlineData: audited.onlineData,
    queueData: audited.queueData,
    offlineMessage: 'Neues MHD aus der Stichprobe wird nachträglich synchronisiert.',
  });
  rememberLocalMhdBatch(payload);
  renderMhdList();
  mhdState.showHUD('MHD erfasst', `${name} · ${formatIsoToGermanDate(iso) || iso} · ${qty} Stück`);
  return true;
}

function buildStichprobeBatchRow(entry, expandedId = null) {
  const id = String(entry.id || '');
  const expanded = Boolean(id && expandedId === id);
  const dateLabel = formatMhdDateForCardMeta(entry) || 'ohne Datum';
  const qty = mhdItemQuantity(entry);
  const qtyLabel = Number.isInteger(qty) ? String(qty) : String(qty);
  return `
    <div class="utility-row stichprobe-batch-row${expanded ? ' is-expanded' : ''}" data-stichprobe-batch="${escapeHtml(id)}">
      <button
        type="button"
        class="stichprobe-batch-header"
        data-stichprobe-expand="${escapeHtml(id)}"
        aria-expanded="${expanded ? 'true' : 'false'}"
        aria-controls="stichprobe-controls-${escapeHtml(id)}"
      >
        <div class="utility-row-title">${escapeHtml(dateLabel)}</div>
        <div class="utility-row-meta">${escapeHtml(formatRestlaufzeit(getMhdResttage(entry)))} · ${escapeHtml(qtyLabel)} Stück · Rabatt ${escapeHtml(formatShelfDiscount(entry))}</div>
      </button>
      <div
        class="stichprobe-batch-controls"
        id="stichprobe-controls-${escapeHtml(id)}"
        data-stichprobe-controls="${escapeHtml(id)}"
        ${expanded ? '' : 'hidden'}
      >
        <div class="qty-stepper stichprobe-qty-stepper">
          <button type="button" class="btn-stepper" data-stichprobe-cmd="adjust" data-mhd-id="${escapeHtml(id)}" data-mhd-change="-1" aria-label="Menge verringern">−</button>
          <div class="qty-value-container">
            <span class="stichprobe-qty-value" data-stichprobe-qty="${escapeHtml(id)}">${escapeHtml(qtyLabel)}</span>
          </div>
          <button type="button" class="btn-stepper" data-stichprobe-cmd="adjust" data-mhd-id="${escapeHtml(id)}" data-mhd-change="1" aria-label="Menge erhöhen">+</button>
        </div>
        <div class="stichprobe-batch-actions">
          <button type="button" class="btn-mhd-action btn-mhd-action--primary" data-stichprobe-cmd="ok" data-mhd-id="${escapeHtml(id)}">✓ OK</button>
          <button type="button" class="btn-mhd-action" data-stichprobe-cmd="raus" data-mhd-id="${escapeHtml(id)}">Raus</button>
          <button type="button" class="btn btn-soldout stichprobe-soldout-btn" data-stichprobe-cmd="soldout" data-mhd-id="${escapeHtml(id)}">Ausverkauft</button>
        </div>
      </div>
    </div>
  `;
}

function bindStichprobeBatchInteractions(prod) {
  const root = learnModeOverlay;
  if (!root) return;

  root.querySelectorAll('[data-stichprobe-expand]').forEach((button) => {
    button.addEventListener('click', () => {
      const batchId = String(button.getAttribute('data-stichprobe-expand') || '');
      mhdState.expandedStichprobeBatchId = mhdState.expandedStichprobeBatchId === batchId
        ? null
        : batchId;
      openStichprobeModal(prod);
    });
  });

  root.querySelectorAll('[data-stichprobe-cmd]').forEach((button) => {
    button.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const cmd = String(button.getAttribute('data-stichprobe-cmd') || '');
      const id = String(button.getAttribute('data-mhd-id') || '');
      if (!id) return;
      button.disabled = true;
      try {
        if (cmd === 'adjust') {
          await adjustQty(id, Number(button.getAttribute('data-mhd-change') || 0));
        } else if (cmd === 'ok') {
          await markMhdAction(id, 'geprueft');
        } else if (cmd === 'raus') {
          await markMhdAction(id, 'rausgenommen');
        } else if (cmd === 'soldout') {
          await setSoldOut(id);
        }
        mhdState.expandedStichprobeBatchId = id;
        openStichprobeModal(prod);
      } catch (err) {
        if (maybeResetOnFirestorePermissionError(err, `stichprobe:${cmd}`)) return;
        console.error('[CharcuLogic MHD] Stichprobe-Aktion fehlgeschlagen:', err);
        mhdState.showHUD('Fehler', 'Aktion für diesen MHD-Posten fehlgeschlagen.', '!');
      } finally {
        button.disabled = false;
      }
    });
  });
}

function openStichprobeModal(prod) {
  const batches = getBatchesForArticle(prod);
  const name = mhdProductName(prod) || 'Artikel';
  const ean = cleanScannedBarcode(prod.ean || prod.barcode || prod.scanBarcode) || '–';
  const category = getCategoryBadgeLabel(prod);
  const expandedId = mhdState.expandedStichprobeBatchId;
  const rows = batches.length
    ? batches.map((entry) => buildStichprobeBatchRow(entry, expandedId)).join('')
    : '<div class="utility-row"><div class="utility-row-meta">Keine offenen MHDs im System.</div></div>';

  showUtilityDialog('Stichprobe / Regal-Abgleich', `
    <p class="learn-mode-desc">${escapeHtml(name)} · EAN ${escapeHtml(ean)} · ${escapeHtml(category)}</p>
    <div class="utility-list stichprobe-batch-list">${rows}</div>
    <div id="stichprobe-capture" hidden style="margin-top:12px;">
      <label class="learn-mode-label">Neues MHD
        <input type="text" id="stichprobe-date" class="input-text-touch" inputmode="numeric" autocomplete="off" placeholder="TTMMJJ (z.B. 101026)">
      </label>
      <label class="learn-mode-label">Menge
        <input type="number" id="stichprobe-qty" class="input-text-touch" min="1" step="1" value="1" inputmode="numeric">
      </label>
      <button type="button" class="btn btn-primary" id="stichprobe-save" style="width:100%;min-height:52px;">In die MHD-Liste schreiben</button>
    </div>
    <button type="button" class="btn btn-primary" id="stichprobe-add" style="width:100%;min-height:52px;margin-top:12px;">➕ Weiteres MHD im Regal gefunden</button>
  `);

  bindStichprobeBatchInteractions(prod);

  document.getElementById('stichprobe-add')?.addEventListener('click', () => {
    const capture = document.getElementById('stichprobe-capture');
    if (capture) capture.hidden = false;
    document.getElementById('stichprobe-date')?.focus();
  });
  document.getElementById('stichprobe-save')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    if (button) button.disabled = true;
    try {
      const saved = await saveStichprobeBatch(
        prod,
        document.getElementById('stichprobe-date')?.value,
        document.getElementById('stichprobe-qty')?.value,
      );
      if (saved) openStichprobeModal(prod);
    } catch (err) {
      if (maybeResetOnFirestorePermissionError(err, 'saveStichprobeBatch')) return;
      console.error('[CharcuLogic MHD] Stichproben-MHD speichern fehlgeschlagen:', err);
      mhdState.showHUD('Fehler', 'Das zusätzliche MHD konnte nicht gespeichert werden.', '!');
    } finally {
      if (button) button.disabled = false;
    }
  });
}

function openMhdBatchInspection(articleOrEan) {
  const batches = getBatchesForArticle(articleOrEan);
  if (!batches.length) return false;
  openStichprobeModal(batches[0]);
  return true;
}

if (typeof window !== 'undefined') {
  window.openMhdBatchInspection = openMhdBatchInspection;
}

function buildMhdCardHtml(prod = {}) {
  const action = getMhdCardAction(prod);
  const resttage = getMhdResttage(prod);
  const isZeroDay = resttage === 0;
  const isOverdue = resttage < 0;
  const qty = mhdItemQuantity(prod);
  const isZeroQty = qty <= 0;
  const productMetaHtml = buildMhdProductMetaHtml(prod);
  const categoryLine = escapeHtml(buildMhdCardCategoryLine(prod));
  const ampelHtml = buildMhdAmpelBadgeHtml(resttage, prod);
  const mhdDateEditButton = formatMhdDateForCardMeta(prod)
    ? `<button type="button" class="mhd-card-more-item" data-mhd-command="mhd-date" data-mhd-id="${prod.id}">MHD ändern</button>`
    : '';
  const stammdatenEditButton = `<button type="button" class="mhd-card-more-item" data-mhd-command="stammdaten" data-mhd-id="${prod.id}">Bearbeiten</button>`;
  const productBarcode = cleanScannedBarcode(prod.ean || prod.barcode || prod.scanBarcode);
  const eanCopyButton = productBarcode
    ? `<button type="button" class="mhd-card-more-item" data-mhd-command="copy-ean" data-mhd-id="${prod.id}">EAN kopieren</button>`
    : '';
  const displayParts = resolveMhdProductDisplayParts(prod);
  const displayName = escapeHtml(displayParts.title);
  const grammageBadge = displayParts.grammageBadge
    ? `<span class="mhd-product-grammage-badge">${escapeHtml(displayParts.grammageBadge)}</span>`
    : '';
  const duplicateCount = Number(prod._duplicateCount || 1);
  const duplicateBadge = duplicateCount > 1
    ? `<div class="mhd-duplicate-row">
        <span class="mhd-duplicate-badge">⚠️ Duplikat (${duplicateCount}x)</span>
        <button type="button" class="btn btn-secondary mhd-duplicate-merge-btn" data-mhd-command="merge-duplicates" data-mhd-id="${prod.id}">Zusammenführen</button>
      </div>`
    : '';
  const cardUi = resolveMhdCardUiSettings();
  const kitchenMoreItem = cardUi.mhd_show_kitchen
    ? `<button type="button" class="mhd-card-more-item" data-mhd-command="action" data-mhd-id="${prod.id}" data-mhd-action-status="kueche">🥣 Küche</button>`
    : '';
  const retterBoxMoreItem = cardUi.mhd_show_box
    ? `<button type="button" class="mhd-card-more-item" data-mhd-command="retterbox" data-mhd-id="${prod.id}">Box</button>`
    : '';
  const batchCount = getBatchesForArticle(prod).length;
  const laterBadgeHtml = isZeroQty ? '' : buildLaterMhdBadgeHtml(prod);
  const laterAccordionHtml = isZeroQty ? '' : buildLaterMhdAccordionHtml(prod);
  const zeroRestoreHtml = isZeroQty
    ? `<button type="button" class="btn btn-secondary mhd-restore-zero-btn" data-mhd-command="restore-zero" data-mhd-id="${escapeHtml(prod.id)}">↩️ Wiederherstellen / +</button>`
    : '';
  const showPercentBadge = action.showPercentBadge === true;
  const stickerPercent = Number(action.discount?.discountPercent) || 0;
  // Dezentes %-Chip in der Kopfzeile — keine eigene Banner-Zeile mehr.
  const stickerChipHtml = showPercentBadge
    ? `<span class="mhd-sticker-chip mhd-sticker-${stickerPercent}">-${stickerPercent}%</span>`
    : '';
  const stichprobeLink = batchCount >= 2
    ? `<button type="button" class="mhd-card-more-item" data-mhd-command="stichprobe" data-mhd-id="${escapeHtml(prod.id)}">Alle MHDs (${batchCount})</button>`
    : '';
  const qtyLabel = formatMhdQtyBadgeValue(qty);
  return `
    <div class="mhd-card status-${prod.status || 'ok'}${isZeroDay || isOverdue ? ' mhd-critical' : ''} ${prod.soldOut ? 'sold-out' : ''}${isZeroQty ? ' mhd-zero-qty' : ''}" id="mhd-card-${prod.id}">
      <div class="mhd-card-top">
        <div class="mhd-card-category">${categoryLine}${stickerChipHtml ? ` ${stickerChipHtml}` : ''}</div>
        ${ampelHtml}
      </div>
      <div class="mhd-card-body">
        <div class="mhd-card-body-main">
          <div class="mhd-product-name">${displayName}${grammageBadge}</div>
          <div class="mhd-product-meta mhd-product-meta-line">${productMetaHtml}</div>
          ${duplicateBadge}
        </div>
        <details class="mhd-card-more">
          <summary class="mhd-card-more-trigger" aria-label="Weitere Aktionen">⋯</summary>
          <div class="mhd-card-more-panel">
            <button type="button" class="mhd-card-more-item mhd-card-more-item--danger" data-mhd-command="abschreiben" data-mhd-id="${prod.id}">Abschreiben</button>
            <button type="button" class="mhd-card-more-item" data-mhd-command="soldout" data-mhd-id="${prod.id}">Ausverkauft</button>
            ${mhdDateEditButton}
            ${stammdatenEditButton}
            ${eanCopyButton}
            ${kitchenMoreItem}
            ${retterBoxMoreItem}
            ${stichprobeLink}
          </div>
        </details>
      </div>
      ${zeroRestoreHtml}
      <div class="mhd-touch-action-row mhd-action-row">
        <button
          type="button"
          class="mhd-qty-badge"
          data-mhd-command="qty-edit"
          data-mhd-id="${prod.id}"
          aria-label="Menge ${escapeHtml(qtyLabel)}, tippen zum Ändern"
          ${prod.soldOut || isZeroQty ? 'disabled' : ''}
        >
          <span class="mhd-qty-badge-label">Menge</span>
          <span class="mhd-qty-badge-value" data-mhd-qty-id="${prod.id}">${escapeHtml(qtyLabel)}</span>
        </button>
        <button type="button" class="btn-mhd-action btn-mhd-action--primary" data-mhd-command="action" data-mhd-id="${prod.id}" data-mhd-action-status="geprueft">✓ OK</button>
        <button type="button" class="btn-mhd-action btn-mhd-action--rabatt" data-mhd-command="rabatt" data-mhd-id="${prod.id}">🏷️ Rabatt</button>
        <button type="button" class="btn-mhd-action btn-mhd-action--raus" data-mhd-command="action" data-mhd-id="${prod.id}" data-mhd-action-status="rausgenommen">📦 Raus</button>
        ${prod.soldOut || isZeroQty ? '' : `
        <button
          type="button"
          class="btn-mhd-action btn-mhd-soldout"
          data-action="sold-out"
          data-mhd-id="${prod.id}"
          aria-label="Als ausverkauft buchen"
        >
          <span class="btn-mhd-soldout-label btn-mhd-soldout-label--short" aria-hidden="true">🗑️ Ausv.</span>
          <span class="btn-mhd-soldout-label btn-mhd-soldout-label--long">🗑️ Ausverkauft</span>
        </button>`}
      </div>
      ${laterBadgeHtml ? `<div class="mhd-multi-batch-wrap">${laterBadgeHtml}${laterAccordionHtml}</div>` : ''}
    </div>
  `;
}


function renderMhdList() {
  const container = document.getElementById('mhd-items-container');
  if (!container) return;
  bindMhdLoadRetryOnce();
  refreshMhdSlaIndicators();
  updateMhdServerSyncHint();

  if (shouldShowMhdCloudLoadingState()) {
    updateMhdToolbarLimitHint(0);
    if (container.dataset.mhdRenderMode !== 'loading') {
      container.dataset.mhdRenderMode = 'loading';
      container.dataset.mhdRenderKey = '';
      container.innerHTML = buildMhdLoadingHtml();
    }
    return;
  }
  updateZeroQtyToggleUi();

  // Timeout/Fehler ohne Cache: klarer Fehler + Retry statt Dauer-Skeleton oder Fake-Leer.
  if (mhdState.cloudSyncStatus === 'error' && !hasMhdCachedProducts()) {
    updateMhdToolbarLimitHint(0);
    if (container.dataset.mhdRenderMode !== 'error') {
      container.dataset.mhdRenderMode = 'error';
      container.dataset.mhdRenderKey = 'cloud-error';
      container.innerHTML = buildMhdLoadErrorHtml();
    }
    return;
  }

  // Leermeldung nur nach abgeschlossenem Ladevorgang — nie während idle/loading.
  if (!mhdState.products.length) {
    updateMhdToolbarLimitHint(0);
    if (!isMhdCloudLoadSettled()) {
      if (container.dataset.mhdRenderMode !== 'loading') {
        container.dataset.mhdRenderMode = 'loading';
        container.dataset.mhdRenderKey = '';
        container.innerHTML = buildMhdLoadingHtml();
      }
      return;
    }
    const emptyKey = `empty-cloud:${isFirebaseReady() ? '1' : '0'}`;
    if (container.dataset.mhdRenderMode === 'empty' && container.dataset.mhdRenderKey === emptyKey) {
      return;
    }
    container.dataset.mhdRenderMode = 'empty';
    container.dataset.mhdRenderKey = emptyKey;
    container.innerHTML = `
      <div class="mhd-empty-hint" style="text-align:center;padding:32px 16px;color:#666;">
        ${isFirebaseReady()
          ? 'Keine MHD-Artikel in der Cloud. Scanne einen Barcode zum Einlernen.'
          : (window.isFirebaseConfigGraceOpen?.()
            ? 'Betriebsdaten werden geladen…'
            : 'Firebase nicht konfiguriert – MHD-Daten können nicht geladen werden.')}
      </div>`;
    return;
  }

  const sortedProducts = sortMhdProductsForMonitor(mhdState.products);
  const visibleProducts = filterMhdProducts(sortedProducts);
  const groupedProducts = sortMhdProductsForMonitor(groupMhdDuplicateBatches(visibleProducts));
  const renderedProducts = groupedProducts.slice(0, MHD_RENDER_LIMIT);
  updateMhdToolbarLimitHint(visibleProducts.length);

  if (!visibleProducts.length) {
    // Gefilterte Leermeldung erst wenn Hydration abgeschlossen ist.
    if (!isMhdCloudLoadSettled()) {
      if (container.dataset.mhdRenderMode !== 'loading') {
        container.dataset.mhdRenderMode = 'loading';
        container.dataset.mhdRenderKey = '';
        container.innerHTML = buildMhdLoadingHtml();
      }
      return;
    }
    const filter = resolveMhdCategoryFilter(mhdState.categoryFilter);
    const categoryLabel = filter === 'alle'
      ? 'allen Warengruppen'
      : getMhdCategoryFilterLabel(filter);
    const completionHint = mhdState.completionFilter === 'erledigt'
      ? 'Heute erledigte Artikel'
      : 'Offene Prüfungen';
    const zeroHint = !mhdState.showZeroQty && countZeroQtyInHorizon() > 0
      ? ' 0er-Bestände sind ausgeblendet.'
      : '';
    const emptyKey = `empty-filter:${filter}:${mhdState.completionFilter}:${mhdState.searchQuery}:${zeroHint ? '1' : '0'}`;
    if (container.dataset.mhdRenderMode === 'empty' && container.dataset.mhdRenderKey === emptyKey) {
      updateMhdCompletionToggle();
      return;
    }
    container.dataset.mhdRenderMode = 'empty';
    container.dataset.mhdRenderKey = emptyKey;
    container.innerHTML = `
      <div class="mhd-empty-hint" style="text-align:center;padding:32px 16px;color:#666;">
        Keine ${escapeHtml(completionHint)} mit MHD ${getMhdMonitorEmptyHorizonText()} in ${escapeHtml(categoryLabel)}${mhdState.searchQuery ? ' für deine Suche' : ''}.${zeroHint}
      </div>`;
    updateMhdCompletionToggle();
    return;
  }

  const renderKey = buildMhdListRenderKey(renderedProducts);
  // Hintergrund-Sync: Liste nicht sprunghaft neu zusammensetzen, wenn Inhalt unverändert.
  if (container.dataset.mhdRenderMode === 'list' && container.dataset.mhdRenderKey === renderKey) {
    updateMhdStickySaveBar();
    updateMhdCompletionToggle();
    return;
  }
  container.dataset.mhdRenderMode = 'list';
  container.dataset.mhdRenderKey = renderKey;
  const showUrgencyHeaders = resolveMhdCategoryFilter(mhdState.categoryFilter) === 'alle';
  let lastUrgencyBucket = '';
  container.innerHTML = renderedProducts
    .map((prod) => {
      const cardHtml = buildMhdCardHtml(prod).replace(
        'class="mhd-card ',
        'class="mhd-card mhd-card--enter ',
      );
      if (!showUrgencyHeaders) return cardHtml;
      const urgencyId = getMhdUrgencyBucketId(getMhdResttage(prod));
      if (urgencyId === lastUrgencyBucket) return cardHtml;
      lastUrgencyBucket = urgencyId;
      const headerLabel = getMhdUrgencyBucketLabel(getMhdResttage(prod));
      return `<div class="mhd-monitor-group-header" role="presentation">${escapeHtml(headerLabel)}</div>${cardHtml}`;
    })
    .join('');

  initMhdSwipeGestures();
  updateMhdStickySaveBar();
  updateMhdCompletionToggle();
}

function updateZeroQtyToggleUi() {
  const btn = document.getElementById('mhd-zero-qty-toggle');
  if (!btn) return;
  const count = countZeroQtyInHorizon();
  btn.hidden = count === 0 && !mhdState.showZeroQty && !(Number(mhdState.zeroQtyCount) > 0);
  btn.setAttribute('aria-pressed', mhdState.showZeroQty ? 'true' : 'false');
  btn.classList.toggle('is-active', mhdState.showZeroQty);
  if (mhdState.showZeroQty) {
    btn.innerHTML = `👁️ 0er-Bestände ausblenden (${count})`;
  } else if (count > 0) {
    btn.innerHTML = `👁️ 0er-Bestände anzeigen (${count})`;
  } else {
    btn.innerHTML = '👁️ 0er-Bestände anzeigen';
  }
}

function dismissMhdUndoToast() {
  if (mhdState.undoToastTimer) {
    window.clearTimeout(mhdState.undoToastTimer);
    mhdState.undoToastTimer = null;
  }
  mhdState.pendingUndo = null;
  const toast = document.getElementById('mhd-undo-toast');
  if (toast) toast.hidden = true;
}

function showMhdUndoToast(pending) {
  dismissMhdUndoToast();
  mhdState.pendingUndo = pending;
  let toast = document.getElementById('mhd-undo-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'mhd-undo-toast';
    toast.className = 'mhd-undo-toast';
    toast.setAttribute('role', 'status');
    toast.innerHTML = `
      <span class="mhd-undo-toast-text">Artikel als ausverkauft gebucht</span>
      <button type="button" class="mhd-undo-toast-btn" data-mhd-undo-btn>RÜCKGÄNGIG</button>
    `;
    document.body.appendChild(toast);
    toast.querySelector('[data-mhd-undo-btn]')?.addEventListener('click', () => {
      void undoMhdZeroAction();
    });
  }
  const name = String(pending?.productName || 'Artikel').trim() || 'Artikel';
  const textEl = toast.querySelector('.mhd-undo-toast-text');
  if (textEl) textEl.textContent = `${name} als ausverkauft gebucht`;
  const undoBtn = toast.querySelector('[data-mhd-undo-btn]');
  if (undoBtn) undoBtn.textContent = 'RÜCKGÄNGIG';
  toast.hidden = false;
  mhdState.undoToastTimer = window.setTimeout(() => {
    dismissMhdUndoToast();
  }, 4000);
}

async function undoMhdZeroAction() {
  const pending = mhdState.pendingUndo;
  if (!pending?.itemId) return;
  const qty = Math.max(1, Number(pending.previousQuantity) || 1);
  dismissMhdUndoToast();
  await restoreMhdQuantity(pending.itemId, qty, {
    soldOut: false,
    clearSoldOutStatus: true,
  });
  mhdState.showHUD?.('Rückgängig', `Menge wieder auf ${qty} gesetzt.`);
}

async function restoreMhdQuantity(id, quantity, options = {}) {
  const prod = mhdState.products.find((p) => p.id === id);
  if (!prod) return;
  const previousQuantity = mhdItemQuantity(prod);
  const actor = getAuditActorName();
  const updates = {
    qty: quantity,
    menge: quantity,
    soldOut: options.soldOut === true ? true : false,
    ...buildMhdQtyCorrectionFields({ previousQuantity, actor }),
  };
  if (options.clearSoldOutStatus) {
    Object.assign(updates, buildMhdActiveRestoreFields({ actor, useServerTimestamp: false }));
    updates.mhdActionStatus = 'geprueft';
    updates.soldOut = false;
  } else if (quantity <= 0) {
    Object.assign(updates, buildMhdZeroStockContract('ausverkauft', { actor }).queued);
  }
  const audited = withHiddenAudit(updates);
  try {
    await mhdState.writeOrQueueFirestore({
      collectionPath: mhdCollectionPath(),
      docId: id,
      onlineData: audited.onlineData,
      queueData: audited.queueData,
      offlineMessage: 'Mengenänderung wird nachträglich synchronisiert.',
    });
    const idx = mhdState.products.findIndex((p) => p.id === id);
    if (idx >= 0) {
      mhdState.products[idx] = {
        ...mhdState.products[idx],
        ...updates,
        qty: quantity,
        menge: quantity,
        soldOut: options.clearSoldOutStatus ? false : (quantity <= 0 || options.soldOut === true),
        previousQuantity,
        lastModifiedBy: actor || 'unbekannt',
      };
      renderMhdList();
    }
  } catch (err) {
    if (maybeResetOnFirestorePermissionError(err, 'restoreMhdQuantity')) return;
    console.error('[CharcuLogic Firebase] restoreMhdQuantity fehlgeschlagen:', err);
    mhdState.showHUD('Fehler', 'Menge konnte nicht wiederhergestellt werden.', '!');
  }
}

function armZeroQtyUndo(prod, previousQuantity) {
  if (!(previousQuantity > 0)) return;
  const productName = resolveMhdProductDisplayName(prod)
    || prod?.name
    || prod?.produkt
    || 'Artikel';
  showMhdUndoToast({
    itemId: prod.id,
    previousQuantity,
    productName,
    timestamp: Date.now(),
  });
}

// MHD-Karten bleiben fest. Status nur über OK, Raus, Bearbeiten, Ausverkauft.
function initMhdSwipeGestures() {
  const container = document.getElementById('mhd-items-container');
  if (!container) return;
  container.dataset.swipeBound = 'disabled';
}

window.addEventListener('charculogic:firebase-boot-settled', () => {
  if (document.getElementById('mhd-items-container')) renderMhdList();
});

async function saveMhdCardQty(id, newQty) {
  const prod = mhdState.products.find((p) => p.id === id);
  if (!prod || prod.soldOut) return;
  const previousQuantity = mhdItemQuantity(prod);
  if (newQty === previousQuantity) return;

  const actor = getAuditActorName();
  const baseUpdates = {
    qty: newQty,
    menge: newQty,
    ...buildMhdQtyCorrectionFields({ previousQuantity, actor }),
  };
  if (newQty === 0) {
    Object.assign(baseUpdates, buildMhdZeroStockContract('ausverkauft', { actor }).queued);
  } else if (previousQuantity <= 0 || isInactiveMhdChecklistDoc(prod)) {
    Object.assign(baseUpdates, buildMhdActiveRestoreFields({ actor, useServerTimestamp: false }));
    baseUpdates.mhdActionStatus = 'geprueft';
  }
  const audited = withHiddenAudit(baseUpdates);

  try {
    await mhdState.writeOrQueueFirestore({
      collectionPath: mhdCollectionPath(),
      docId: id,
      onlineData: audited.onlineData,
      queueData: audited.queueData,
      offlineMessage: 'Mengenänderung wird nachträglich synchronisiert.',
    });
    const idx = mhdState.products.findIndex((p) => p.id === id);
    if (idx >= 0) {
      mhdState.products[idx] = {
        ...mhdState.products[idx],
        ...baseUpdates,
        qty: newQty,
        menge: newQty,
      };
    }
    if (newQty === 0 && previousQuantity > 0) {
      armZeroQtyUndo(prod, previousQuantity);
      renderMhdList();
    } else if (previousQuantity === 0 && newQty > 0) {
      renderMhdList();
    }
  } catch (err) {
    if (maybeResetOnFirestorePermissionError(err, 'saveMhdCardQty')) return;
    console.error('[CharcuLogic Firebase] saveMhdCardQty() Update fehlgeschlagen:', err);
    mhdState.showHUD('Fehler', 'Menge konnte nicht gespeichert werden.', '!');
  }
}

const MHD_QTY_NUMPAD_MAX_DIGITS = 4;

/** @type {{ id: string, currentQty: number, draft: string, productName: string } | null} */
let mhdQtyNumpadState = null;

/**
 * Sofortige lokale Mengenanpassung (z. B. Stichprobe +/-).
 * @returns {boolean} true wenn die Menge geändert wurde
 */
function adjustQty(id, change, options = {}) {
  const prod = mhdState.products.find((p) => p.id === id);
  if (!prod || prod.soldOut) return false;

  const currentQty = mhdItemQuantity(prod);
  const newQty = Math.max(0, currentQty + change);
  if (newQty === currentQty) return false;
  if (!options.fromRepeat) {
    mhdState.playClickSound(change > 0 ? 1400 : 1100, 0.03, 0.12);
  }
  const actor = getAuditActorName();
  if (newQty === 0) {
    const zeroStock = buildMhdZeroStockContract('ausverkauft', { actor });
    stageMhdChange(id, {
      ...zeroStock.queued,
      ...buildMhdQtyCorrectionFields({ previousQuantity: currentQty, actor }),
    });
    if (currentQty > 0) armZeroQtyUndo(prod, currentQty);
    return true;
  }
  stageMhdChange(id, {
    qty: newQty,
    menge: newQty,
    ...buildMhdQtyCorrectionFields({ previousQuantity: currentQty, actor }),
  }, { localQtyPatch: true });
  return true;
}

let mhdQtyNumpadKeyHandler = null;

function closeMhdQtyNumpad() {
  if (mhdQtyNumpadKeyHandler) {
    document.removeEventListener('keydown', mhdQtyNumpadKeyHandler);
    mhdQtyNumpadKeyHandler = null;
  }
  document.getElementById('mhd-qty-numpad-overlay')?.remove();
  mhdQtyNumpadState = null;
  document.documentElement.classList.remove('mhd-qty-numpad-open');
}

function syncMhdQtyNumpadDisplay() {
  if (!mhdQtyNumpadState) return;
  const draftEl = document.getElementById('mhd-qty-numpad-draft');
  const currentEl = document.getElementById('mhd-qty-numpad-current');
  if (currentEl) {
    currentEl.textContent = formatMhdQtyBadgeValue(mhdQtyNumpadState.currentQty);
  }
  if (draftEl) {
    const draft = mhdQtyNumpadState.draft;
    draftEl.textContent = draft === '' ? '—' : draft;
    draftEl.classList.toggle('is-empty', draft === '');
  }
}

function applyMhdQtyNumpadKey(key) {
  if (!mhdQtyNumpadState) return;
  const state = mhdQtyNumpadState;
  mhdState.playClickSound?.(1200, 0.02, 0.08);

  if (key === 'clear') {
    state.draft = '';
    syncMhdQtyNumpadDisplay();
    return;
  }
  if (key === 'backspace') {
    state.draft = state.draft.slice(0, -1);
    syncMhdQtyNumpadDisplay();
    return;
  }
  if (key === 'soldout') {
    state.draft = '0';
    syncMhdQtyNumpadDisplay();
    return;
  }
  if (key === 'plus1' || key === 'plus5') {
    const add = key === 'plus5' ? 5 : 1;
    const base = state.draft === ''
      ? state.currentQty
      : Number.parseInt(state.draft, 10);
    const next = Math.max(0, (Number.isFinite(base) ? base : 0) + add);
    state.draft = String(Math.min(9999, next));
    syncMhdQtyNumpadDisplay();
    return;
  }
  if (/^\d$/.test(key)) {
    if (state.draft.length >= MHD_QTY_NUMPAD_MAX_DIGITS) return;
    // Führende Nullen nur als echte „0“ erlauben.
    if (state.draft === '0') {
      state.draft = key;
    } else {
      state.draft += key;
    }
    syncMhdQtyNumpadDisplay();
  }
}

function commitMhdQtyFromNumpad() {
  if (!mhdQtyNumpadState) return;
  const { id, currentQty, draft } = mhdQtyNumpadState;
  if (draft === '') {
    closeMhdQtyNumpad();
    return;
  }
  const newQty = parseMhdCardQty(draft);
  if (Number.isNaN(newQty)) {
    mhdState.showHUD('Ungültige Menge', 'Bitte eine gültige Stückzahl eingeben.', '!');
    return;
  }
  const prod = mhdState.products.find((entry) => entry.id === id);
  if (!prod || prod.soldOut) {
    closeMhdQtyNumpad();
    return;
  }
  closeMhdQtyNumpad();
  if (newQty === currentQty) return;

  mhdState.playClickSound?.(900, 0.06, 0.14);
  const actor = getAuditActorName();
  if (newQty === 0) {
    const zeroStock = buildMhdZeroStockContract('ausverkauft', { actor });
    stageMhdChange(id, {
      ...zeroStock.queued,
      ...buildMhdQtyCorrectionFields({ previousQuantity: currentQty, actor }),
    });
    if (currentQty > 0) armZeroQtyUndo(prod, currentQty);
    return;
  }
  stageMhdChange(id, {
    qty: newQty,
    menge: newQty,
    ...buildMhdQtyCorrectionFields({ previousQuantity: currentQty, actor }),
  }, { localQtyPatch: true });
}

function openMhdQtyNumpad(id) {
  const prod = mhdState.products.find((entry) => entry.id === id);
  if (!prod || prod.soldOut) return;

  const currentQty = mhdItemQuantity(prod);
  if (currentQty <= 0) return;

  const displayParts = resolveMhdProductDisplayParts(prod);
  const baseName = displayParts.title || prod.name || prod.produkt || 'Artikel';
  const mhdDateLabel = formatMhdBadgeDate(prod);
  const productName = mhdDateLabel && mhdDateLabel !== '–'
    ? `${baseName} · MHD ${mhdDateLabel}`
    : baseName;

  closeMhdQtyNumpad();
  mhdQtyNumpadState = {
    id,
    currentQty,
    draft: '',
    productName,
  };

  const overlay = document.createElement('div');
  overlay.id = 'mhd-qty-numpad-overlay';
  overlay.className = 'mhd-qty-numpad-overlay';
  overlay.setAttribute('role', 'presentation');
  overlay.innerHTML = `
    <button type="button" class="mhd-qty-numpad-backdrop" data-mhd-numpad-cmd="close" aria-label="Schließen"></button>
    <div class="mhd-qty-numpad-sheet bottom-sheet" role="dialog" aria-modal="true" aria-labelledby="mhd-qty-numpad-title">
      <div class="sheet-handle" aria-hidden="true"></div>
      <header class="mhd-qty-numpad-header">
        <div class="mhd-qty-numpad-title" id="mhd-qty-numpad-title">${escapeHtml(productName)}</div>
        <div class="mhd-qty-numpad-meta">
          <span>Bisher <strong id="mhd-qty-numpad-current">${escapeHtml(formatMhdQtyBadgeValue(currentQty))}</strong></span>
          <span class="mhd-qty-numpad-arrow" aria-hidden="true">→</span>
          <span>Neu <strong id="mhd-qty-numpad-draft" class="mhd-qty-numpad-draft is-empty">—</strong></span>
        </div>
      </header>
      <div class="mhd-qty-numpad-quick" role="group" aria-label="Schnelltasten">
        <button type="button" class="mhd-qty-numpad-quick-btn mhd-qty-numpad-quick-soldout" data-mhd-numpad-key="soldout">0 · Ausverkauft</button>
        <button type="button" class="mhd-qty-numpad-quick-btn" data-mhd-numpad-key="plus1">+1</button>
        <button type="button" class="mhd-qty-numpad-quick-btn" data-mhd-numpad-key="plus5">+5</button>
      </div>
      <div class="mhd-qty-numpad-grid" role="group" aria-label="Zahlenblock">
        ${['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'backspace'].map((key) => {
          if (key === 'clear') {
            return '<button type="button" class="mhd-qty-numpad-key mhd-qty-numpad-key--action" data-mhd-numpad-key="clear" aria-label="Löschen">C</button>';
          }
          if (key === 'backspace') {
            return '<button type="button" class="mhd-qty-numpad-key mhd-qty-numpad-key--action" data-mhd-numpad-key="backspace" aria-label="Zurück">⌫</button>';
          }
          return `<button type="button" class="mhd-qty-numpad-key" data-mhd-numpad-key="${key}">${key}</button>`;
        }).join('')}
      </div>
      <div class="mhd-qty-numpad-actions">
        <button type="button" class="btn btn-secondary mhd-qty-numpad-cancel" data-mhd-numpad-cmd="close">Abbrechen</button>
        <button type="button" class="btn btn-primary mhd-qty-numpad-confirm" data-mhd-numpad-cmd="confirm">Übernehmen</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  document.documentElement.classList.add('mhd-qty-numpad-open');

  // Kein natives iOS-Keyboard: nur Buttons, kein Input-Fokus.
  overlay.addEventListener('touchstart', (event) => {
    if (event.target.closest('button')) return;
    event.preventDefault();
  }, { passive: false });

  overlay.addEventListener('click', (event) => {
    const cmdBtn = event.target.closest('[data-mhd-numpad-cmd]');
    if (cmdBtn) {
      const cmd = cmdBtn.dataset.mhdNumpadCmd;
      if (cmd === 'close') closeMhdQtyNumpad();
      if (cmd === 'confirm') commitMhdQtyFromNumpad();
      return;
    }
    const keyBtn = event.target.closest('[data-mhd-numpad-key]');
    if (!keyBtn) return;
    applyMhdQtyNumpadKey(keyBtn.dataset.mhdNumpadKey);
  });

  mhdQtyNumpadKeyHandler = (event) => {
    if (!mhdQtyNumpadState) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMhdQtyNumpad();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      commitMhdQtyFromNumpad();
      return;
    }
    if (event.key === 'Backspace') {
      event.preventDefault();
      applyMhdQtyNumpadKey('backspace');
      return;
    }
    if (/^\d$/.test(event.key)) {
      event.preventDefault();
      applyMhdQtyNumpadKey(event.key);
    }
  };
  document.addEventListener('keydown', mhdQtyNumpadKeyHandler);
}

async function setSoldOut(id) {
  const prod = mhdState.products.find(p => p.id === id);
  if (!prod) return;

  const previousQuantity = mhdItemQuantity(prod);
  const currentlyInactive = isInactiveMhdChecklistDoc(prod) || prod.soldOut === true;
  const newSoldOut = !currentlyInactive;
  const actor = getAuditActorName();
  let updates;
  if (newSoldOut) {
    const zeroStock = buildMhdZeroStockContract('ausverkauft', { actor });
    updates = {
      ...zeroStock.queued,
      previousQuantity,
      lastModifiedBy: actor || 'unbekannt',
    };
  } else {
    updates = {
      ...buildMhdActiveRestoreFields({ actor, useServerTimestamp: false }),
      qty: Math.max(1, previousQuantity || 1),
      menge: Math.max(1, previousQuantity || 1),
      previousQuantity,
      lastModifiedBy: actor || 'unbekannt',
      mhdActionStatus: 'geprueft',
    };
  }
  mhdState.playClickSound(400, 0.08, 0.2);
  stageMhdChange(id, updates);
  if (newSoldOut && previousQuantity > 0) armZeroQtyUndo(prod, previousQuantity);
}

/** 1-Tap Ausverkauft von der MHD-Karte (ohne Bestätigungsdialog, mit Undo-Toast). */
async function bookMhdSoldOutDirect(id) {
  const prod = mhdState.products.find((entry) => entry.id === id);
  if (!prod) return;
  if (isInactiveMhdChecklistDoc(prod) || prod.soldOut === true) return;
  const previousQuantity = mhdItemQuantity(prod);
  if (!(previousQuantity > 0)) return;
  const actor = getAuditActorName();
  const zeroStock = buildMhdZeroStockContract('ausverkauft', { actor });
  const updates = {
    ...zeroStock.queued,
    previousQuantity,
    lastModifiedBy: actor || 'unbekannt',
  };
  mhdState.playClickSound(400, 0.08, 0.2);
  stageMhdChange(id, updates);
  armZeroQtyUndo(prod, previousQuantity);
}

function buildMhdAbschreibenContract(options = {}) {
  const base = buildMhdZeroStockContract('ausverkauft', options);
  return {
    ...base,
    status: 'abgeschrieben',
    online: {
      ...base.online,
      status: 'abgeschrieben',
      mhdActionStatus: 'abgeschrieben',
    },
    queued: {
      ...base.queued,
      status: 'abgeschrieben',
      mhdActionStatus: 'abgeschrieben',
    },
  };
}

async function setAbgeschrieben(id) {
  const prod = mhdState.products.find((entry) => entry.id === id);
  if (!prod) return;
  const previousQuantity = mhdItemQuantity(prod);
  const actor = getAuditActorName();
  const zeroStock = buildMhdAbschreibenContract({ actor });
  const updates = {
    ...zeroStock.queued,
    previousQuantity,
    lastModifiedBy: actor || 'unbekannt',
  };
  mhdState.playClickSound(360, 0.08, 0.2);
  stageMhdChange(id, updates);
  if (previousQuantity > 0) armZeroQtyUndo(prod, previousQuantity);
  window.showToast?.('Posten abgeschrieben.', 'success');
}

function confirmMhdSpecialAction(id, kind) {
  const prod = mhdState.products.find((entry) => entry.id === id);
  if (!prod) return;
  const name = resolveMhdProductDisplayName(prod) || 'Artikel';
  const isWriteOff = kind === 'abschreiben';
  const title = isWriteOff ? 'Wirklich abschreiben?' : 'Wirklich ausverkauft?';
  const desc = isWriteOff
    ? 'Wir nehmen den Posten als abgeschrieben aus dem Bestand.'
    : 'Wir markieren den Posten als ausverkauft (Menge 0).';
  const confirmLabel = isWriteOff ? 'Ja, abschreiben' : 'Ja, ausverkauft';
  showUtilityDialog(title, `
    <p class="learn-mode-desc">${escapeHtml(name)}</p>
    <p class="learn-mode-desc">${escapeHtml(desc)}</p>
    <div class="learn-mode-actions" style="display:flex;flex-direction:column;gap:10px;margin-top:12px;">
      <button type="button" class="btn btn-primary" id="mhd-special-confirm" style="width:100%;min-height:52px;">${escapeHtml(confirmLabel)}</button>
      <button type="button" class="btn btn-secondary" id="mhd-special-cancel" style="width:100%;min-height:52px;">Abbrechen</button>
    </div>
  `);
  document.getElementById('mhd-special-confirm')?.addEventListener('click', () => {
    resetScanState({ keepLearnOverlay: false });
    if (isWriteOff) void setAbgeschrieben(id);
    else void setSoldOut(id);
  });
  document.getElementById('mhd-special-cancel')?.addEventListener('click', () => {
    resetScanState({ keepLearnOverlay: false });
  });
}

function openMhdRabattStickerDialog(id) {
  const prod = mhdState.products.find((entry) => entry.id === id);
  if (!prod) return;
  const action = getMhdCardAction(prod);
  const name = resolveMhdProductDisplayName(prod) || 'Artikel';
  const percent = Number(action.discount?.discountPercent) || 0;
  const price = action.price;
  const discounted = action.discount?.discountedPrice;
  const stickerLabel = percent > 0
    ? `🏷️ -${percent} % Aufkleber`
    : 'Kein Rabatt-Aufkleber nötig';
  const priceMeta = price
    ? `<div class="utility-row-meta">${escapeHtml(formatEuro(price))}${
      percent && Number.isFinite(discounted) ? ` → ${escapeHtml(formatEuro(discounted))}` : ''
    }</div>`
    : '';
  showUtilityDialog('Rabatt-Aufkleber', `
    <p class="learn-mode-desc">${escapeHtml(name)}</p>
    <div class="utility-list">
      <div class="utility-row">
        <div class="utility-row-title">${escapeHtml(stickerLabel)}</div>
        ${priceMeta}
      </div>
    </div>
    <div class="learn-mode-actions" style="display:flex;flex-direction:column;gap:10px;margin-top:12px;">
      <button type="button" class="btn btn-primary" id="mhd-rabatt-confirm" style="width:100%;min-height:52px;" ${percent > 0 ? '' : 'disabled'}>
        Als reduziert markieren
      </button>
      <button type="button" class="btn btn-secondary" id="mhd-rabatt-cancel" style="width:100%;min-height:52px;">Abbrechen</button>
    </div>
  `);
  document.getElementById('mhd-rabatt-confirm')?.addEventListener('click', () => {
    resetScanState({ keepLearnOverlay: false });
    void markMhdAction(id, 'reduziert');
    window.showToast?.('Als reduziert markiert. Aufkleber bitte kleben.', 'success');
  });
  document.getElementById('mhd-rabatt-cancel')?.addEventListener('click', () => {
    resetScanState({ keepLearnOverlay: false });
  });
}

function openMhdCategoryEditor(id) {
  const prod = mhdState.products.find((entry) => entry.id === id);
  if (!prod) return;
  const barcode = getProductBarcode(prod);
  const matchingProducts = barcode ? findProductsByBarcode(barcode) : [prod];
  const currentCategory = prod.warenKategorie || prod.kategorie || getProductCategory(prod);
  showUtilityDialog('Kategorie ändern', `
    <p class="learn-mode-desc">${escapeHtml(prod.name || prod.produkt || 'Produkt')}${barcode ? ` · EAN ${escapeHtml(barcode)}` : ''}</p>
    <label class="form-label" for="mhd-card-category-select">Kategorie</label>
    <select class="input-text-touch" id="mhd-card-category-select">
      ${renderReceivingCategoryOptions(currentCategory)}
    </select>
    <p class="learn-mode-desc">Wir bereiten die Änderung für ${matchingProducts.length} vorhandene MHD-Einträge mit gleicher EAN vor.</p>
    <button type="button" class="btn btn-primary" id="mhd-card-category-save" style="width:100%;min-height:52px;margin-top:12px;">Änderung prüfen</button>
  `);
  document.getElementById('mhd-card-category-save')?.addEventListener('click', () => confirmMhdCategoryChange(id));
}

function getMhdCategoryChangeDraft(id) {
  const prod = mhdState.products.find((entry) => entry.id === id);
  const select = document.getElementById('mhd-card-category-select');
  const warenKategorie = String(select?.value || '').trim();
  if (!prod || !warenKategorie) return null;
  const barcode = getProductBarcode(prod);
  const matchingProducts = barcode ? findProductsByBarcode(barcode) : [prod];
  const kategorie = mapWarenKategorieToMhdKategorie(warenKategorie);
  return { prod, barcode, matchingProducts, warenKategorie, kategorie };
}

function confirmMhdCategoryChange(id) {
  const draft = getMhdCategoryChangeDraft(id);
  if (!draft) {
    mhdState.showHUD('Kategorie fehlt', 'Bitte eine Kategorie auswählen.', '!');
    return;
  }
  const { prod, barcode, matchingProducts, kategorie } = draft;
  showUtilityDialog('Wirklich ändern?', `
    <p class="learn-mode-desc">${escapeHtml(prod.name || prod.produkt || 'Produkt')}${barcode ? ` · EAN ${escapeHtml(barcode)}` : ''}</p>
    <div class="utility-list">
      <div class="utility-row">
        <div class="utility-row-title">Neue Kategorie</div>
        <div class="utility-row-meta">${escapeHtml(kategorie)}</div>
      </div>
      <div class="utility-row">
        <div class="utility-row-title">Wird angepasst</div>
        <div class="utility-row-meta">${matchingProducts.length} vorhandene MHD-Einträge mit gleicher EAN und die künftige Kategorie beim nächsten Scan.</div>
      </div>
    </div>
    <div class="learn-mode-actions" style="display:flex;flex-direction:column;gap:10px;margin-top:12px;">
      <button type="button" class="btn btn-primary" id="mhd-card-category-confirm" style="width:100%;min-height:52px;">Ja, Kategorie ändern</button>
      <button type="button" class="btn btn-secondary" id="mhd-card-category-cancel" style="width:100%;min-height:52px;">Abbrechen</button>
    </div>
  `);
  document.getElementById('mhd-card-category-confirm')?.addEventListener('click', () => saveMhdCategoryForBarcode(id, draft));
  document.getElementById('mhd-card-category-cancel')?.addEventListener('click', () => resetScanState({ keepLearnOverlay: false }));
}

async function saveMhdCategoryForBarcode(id, preparedDraft = null) {
  const draft = preparedDraft || getMhdCategoryChangeDraft(id);
  if (!draft) {
    mhdState.showHUD('Kategorie fehlt', 'Bitte eine Kategorie auswählen.', '!');
    return;
  }
  const { prod, barcode, matchingProducts, warenKategorie, kategorie } = draft;
  const updatedAtIso = new Date().toISOString();
  const onlineData = {
    warenKategorie,
    kategorie,
    category: kategorie,
    updatedAt: serverTimestampFallback(),
  };
  const queueData = {
    warenKategorie,
    kategorie,
    category: kategorie,
    updatedAt: updatedAtIso,
  };
  const audited = withHiddenAudit(onlineData, queueData);

  try {
    rememberCategoryForBarcode(prod, barcode, kategorie);
    await Promise.all(matchingProducts.map((entry) =>
      mhdState.writeOrQueueFirestore({
        collectionPath: mhdCollectionPath(),
        docId: entry.id,
        onlineData: audited.onlineData,
        queueData: audited.queueData,
        offlineMessage: 'Kategorie-Korrektur wird nachträglich synchronisiert.',
      })
    ));
    matchingProducts.forEach((entry) => {
      entry.warenKategorie = warenKategorie;
      entry.kategorie = kategorie;
      entry.category = kategorie;
      entry.updatedAt = updatedAtIso;
    });
    resetScanState({ keepLearnOverlay: false });
    renderMhdList();
    mhdState.showHUD('Kategorie gespeichert', `Kategorie für ${matchingProducts.length} MHD-Einträge aktualisiert.`);
  } catch (err) {
    if (maybeResetOnFirestorePermissionError(err, 'saveMhdCategoryByEan')) return;
    console.error('[CharcuLogic Firebase] EAN-Kategorie speichern fehlgeschlagen:', err);
    mhdState.showHUD('Fehler', 'Kategorie konnte nicht gespeichert werden.', '!');
  }
}

function openMhdDateEditor(id) {
  const prod = mhdState.products.find((entry) => entry.id === id);
  if (!prod) return;
  const currentIso = normalizeDateInputToIso(getExplicitMhdDateValue(prod));
  showUtilityDialog('MHD korrigieren', `
    <p class="learn-mode-desc">${escapeHtml(prod.name || prod.produkt || 'Produkt')}</p>
    <label class="form-label" for="mhd-card-date-input">Korrigiertes MHD</label>
    <input type="text" id="mhd-card-date-input" class="input-text-touch input-date-de" placeholder="TT.MM.JJJJ" inputmode="numeric" autocomplete="off" maxlength="10">
    <p class="learn-mode-desc">Wir ändern nur diesen MHD-Eintrag. Für neue Ware mit gleicher EAN wird kein MHD gemerkt.</p>
    <button type="button" class="btn btn-primary" id="mhd-card-date-check" style="width:100%;min-height:52px;margin-top:12px;">Änderung prüfen</button>
  `);
  const input = document.getElementById('mhd-card-date-input');
  if (currentIso) setGermanDateField(input, currentIso);
  initGermanDateInputs(learnModeOverlay || document);
  document.getElementById('mhd-card-date-check')?.addEventListener('click', () => confirmMhdDateChange(id));
}

function getMhdDateChangeDraft(id) {
  const prod = mhdState.products.find((entry) => entry.id === id);
  const input = document.getElementById('mhd-card-date-input');
  const newIso = readGermanDateField(input);
  if (!prod || !newIso) return null;
  const oldIso = normalizeDateInputToIso(getExplicitMhdDateValue(prod));
  return {
    prod,
    oldIso,
    newIso,
    oldLabel: oldIso ? formatIsoToGerman(oldIso) : formatMhdDateForCardMeta(prod) || '-',
    newLabel: formatIsoToGerman(newIso),
  };
}

async function confirmMhdDateChange(id) {
  const draft = getMhdDateChangeDraft(id);
  if (!draft) {
    mhdState.showHUD('MHD fehlt', 'Bitte ein gültiges MHD eingeben.', '!');
    return;
  }
  if (draft.oldIso && draft.oldIso === draft.newIso) {
    mhdState.showHUD('Keine Änderung', 'Das MHD ist bereits so eingetragen.');
    return;
  }

  const allowed = await ensureMhdDatePlausible(draft.newIso, {
    barcode: getProductBarcode(draft.prod),
    kategorie: getProductCategory(draft.prod),
  });
  if (!allowed) return;

  const newDays = computeResttageFromMhd(draft.newIso);
  showUtilityDialog('Wirklich MHD ändern?', `
    <p class="learn-mode-desc">${escapeHtml(draft.prod.name || draft.prod.produkt || 'Produkt')}</p>
    <div class="utility-list">
      <div class="utility-row">
        <div class="utility-row-title">Bisheriges MHD</div>
        <div class="utility-row-meta">${escapeHtml(draft.oldLabel)}</div>
      </div>
      <div class="utility-row">
        <div class="utility-row-title">Neues MHD</div>
        <div class="utility-row-meta">${escapeHtml(draft.newLabel)} · ${escapeHtml(Number.isFinite(newDays) ? `${newDays} Resttage` : 'Resttage offen')}</div>
      </div>
    </div>
    <p class="learn-mode-desc">Wir ändern nur diesen MHD-Eintrag.</p>
    <div class="learn-mode-actions" style="display:flex;flex-direction:column;gap:10px;margin-top:12px;">
      <button type="button" class="btn btn-primary" id="mhd-card-date-confirm" style="width:100%;min-height:52px;">Ja, MHD ändern</button>
      <button type="button" class="btn btn-secondary" id="mhd-card-date-cancel" style="width:100%;min-height:52px;">Abbrechen</button>
    </div>
  `);
  document.getElementById('mhd-card-date-confirm')?.addEventListener('click', () => saveMhdDateForPosten(id, draft));
  document.getElementById('mhd-card-date-cancel')?.addEventListener('click', () => resetScanState({ keepLearnOverlay: false }));
}

function resolveStammdatenKategorie(prod, stammdatenGroup) {
  const currentBucket = getMhdStammdatenBucket(getMhdMonitorGroup(prod));
  if (stammdatenGroup === currentBucket) {
    return getProductCategory(prod) || (stammdatenGroup === 'mopro'
      ? MHD_CANONICAL_CATEGORIES.mopro
      : MHD_CANONICAL_CATEGORIES.trockenware);
  }
  return stammdatenGroup === 'mopro'
    ? MHD_CANONICAL_CATEGORIES.mopro
    : MHD_CANONICAL_CATEGORIES.trockenware;
}

function getMhdStammdatenModal() {
  return document.getElementById('mhd-stammdaten-modal');
}

function closeMhdStammdatenEditor() {
  const modal = getMhdStammdatenModal();
  if (modal) {
    modal.hidden = true;
    modal.classList.remove('is-open');
  }
  mhdStammdatenEditId = null;
}

function setMhdStammdatenGroupSelection(group) {
  const resolved = getMhdStammdatenBucket(group);
  document.querySelectorAll('[data-mhd-stammdaten-group]').forEach((button) => {
    const isActive = button.dataset.mhdStammdatenGroup === resolved;
    button.classList.toggle('is-active', isActive);
    button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
}

function getSelectedMhdStammdatenGroup() {
  const active = document.querySelector('[data-mhd-stammdaten-group].is-active');
  return active?.dataset.mhdStammdatenGroup === 'trockenware' ? 'trockenware' : 'mopro';
}

function openMhdStammdatenEditor(id) {
  const prod = mhdState.products.find((entry) => entry.id === id);
  const modal = getMhdStammdatenModal();
  if (!prod || !modal) return;

  mhdStammdatenEditId = id;
  const nameInput = document.getElementById('mhd-stammdaten-name');
  const brandInput = document.getElementById('mhd-stammdaten-brand');
  const eanInput = document.getElementById('mhd-stammdaten-ean');
  if (nameInput) nameInput.value = sanitizeProductName(prod.name || prod.produkt || '');
  if (brandInput) brandInput.value = sanitizeProductName(prod.brand || prod.marke || '');
  if (eanInput) eanInput.value = cleanScannedBarcode(prod.ean || prod.barcode || prod.scanBarcode || '');
  setMhdStammdatenGroupSelection(getMhdMonitorGroup(prod));

  modal.hidden = false;
  modal.classList.add('is-open');
  requestAnimationFrame(() => nameInput?.focus());
}

function bindMhdStammdatenModal() {
  const modal = getMhdStammdatenModal();
  if (!modal || modal.dataset.mhdBound === '1') return;
  modal.dataset.mhdBound = '1';

  modal.addEventListener('click', (event) => {
    if (event.target === modal) closeMhdStammdatenEditor();
  });
  document.getElementById('mhd-stammdaten-cancel')?.addEventListener('click', () => {
    closeMhdStammdatenEditor();
  });
  document.getElementById('mhd-stammdaten-save')?.addEventListener('click', () => {
    saveMhdStammdatenCorrection(mhdStammdatenEditId);
  });
  modal.querySelectorAll('[data-mhd-stammdaten-group]').forEach((button) => {
    button.addEventListener('click', () => {
      setMhdStammdatenGroupSelection(button.dataset.mhdStammdatenGroup);
    });
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (modal.hidden) return;
    closeMhdStammdatenEditor();
  });
}

async function saveMhdStammdatenCorrection(id) {
  const prod = mhdState.products.find((entry) => entry.id === id);
  if (!prod) {
    closeMhdStammdatenEditor();
    return;
  }

  const name = sanitizeProductName(document.getElementById('mhd-stammdaten-name')?.value || '');
  const brand = sanitizeProductName(document.getElementById('mhd-stammdaten-brand')?.value || '');
  const ean = cleanScannedBarcode(document.getElementById('mhd-stammdaten-ean')?.value || '');
  const monitorGroup = getSelectedMhdStammdatenGroup();
  const kategorie = resolveStammdatenKategorie(prod, monitorGroup);
  const previousGroup = getMhdMonitorGroup(prod);

  if (!name) {
    mhdState.showHUD('Name fehlt', 'Bitte eine Produktbezeichnung eintragen.', '!');
    window.showToast?.('Bitte eine Produktbezeichnung eintragen.', 'warning');
    document.getElementById('mhd-stammdaten-name')?.focus();
    return;
  }

  const saveBtn = document.getElementById('mhd-stammdaten-save');
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Speichern…';
  }

  const updatedAtIso = new Date().toISOString();
  const onlineData = {
    name,
    produkt: name,
    brand,
    marke: brand,
    kategorie,
    warenKategorie: kategorie,
    category: kategorie,
    ean,
    barcode: ean,
    updatedAt: serverTimestampFallback(),
  };
  const queueData = {
    ...onlineData,
    updatedAt: updatedAtIso,
  };
  const audited = withSanitizedMhdAudit(onlineData, queueData);
  const previousBarcode = getProductBarcode(prod);
  const matchingProducts = (ean && ean === previousBarcode)
    ? findProductsByBarcode(ean)
    : [prod];
  const uniqueTargets = matchingProducts.filter((entry, index, list) => (
    entry?.id && list.findIndex((item) => item.id === entry.id) === index
  ));
  if (!uniqueTargets.some((entry) => entry.id === id)) uniqueTargets.unshift(prod);

  try {
    await Promise.all(uniqueTargets.map((entry) =>
      mhdState.writeOrQueueFirestore({
        collectionPath: mhdCollectionPath(),
        docId: entry.id,
        onlineData: audited.onlineData,
        queueData: audited.queueData,
        offlineMessage: 'Artikel-Korrektur wird nachträglich synchronisiert.',
      })
    ));

    uniqueTargets.forEach((entry) => {
      Object.assign(entry, {
        name,
        produkt: name,
        brand,
        marke: brand,
        kategorie,
        warenKategorie: kategorie,
        category: kategorie,
        updatedAt: updatedAtIso,
      });
      if (entry.id === id) {
        entry.ean = ean;
        entry.barcode = ean;
      }
    });

    saveProductMaster({
      barcode: ean || previousBarcode,
      ean: ean || previousBarcode,
      name,
      brand,
      kategorie,
      category: kategorie,
    });
    if (ean || previousBarcode) {
      rememberCategoryForBarcode({ name, brand, produkt: name }, ean || previousBarcode, kategorie);
    }

    closeMhdStammdatenEditor();
    const nextGroup = getMhdMonitorGroup({ ...prod, kategorie });
    const previousBucket = getMhdStammdatenBucket(previousGroup);
    if (monitorGroup !== previousBucket || nextGroup !== previousGroup) {
      setMhdCategoryFilter(nextGroup);
    }
    renderMhdList();
    const groupLabel = getMhdCategoryFilterLabel(nextGroup);
    mhdState.showHUD('Artikel gespeichert', `Wir zeigen den Artikel jetzt unter ${groupLabel}.`);
    window.showToast?.('Artikel gespeichert.', 'success');
  } catch (err) {
    if (maybeResetOnFirestorePermissionError(err, 'saveMhdStammdatenCorrection')) return;
    console.error('[CharcuLogic Firebase] Stammdaten-Korrektur fehlgeschlagen:', err);
    mhdState.showHUD('Fehler', 'Artikel konnte nicht gespeichert werden.', '!');
    window.showToast?.(logAndMapOperatorError(err, 'mhd'), 'error');
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Speichern';
    }
  }
}

async function saveMhdDateForPosten(id, preparedDraft = null) {
  const draft = preparedDraft || getMhdDateChangeDraft(id);
  if (!draft) {
    mhdState.showHUD('MHD fehlt', 'Bitte ein gültiges MHD eingeben.', '!');
    return;
  }
  const tage = computeResttageFromMhd(draft.newIso);
  const category = getProductCategory(draft.prod);
  const actionKey = Number.isFinite(tage) ? resolveMhdActionKey(category, tage, draft.prod) : 'ok';
  const status = mapMhdActionKeyToStatus(actionKey);
  const updatedAtIso = new Date().toISOString();
  const dailyStamp = buildMhdDailyCheckStamp();
  const onlineData = {
    mhd: draft.newIso,
    mhdDate: draft.newIso,
    date: mhdDateToDisplay(draft.newIso),
    tage,
    resttage: tage,
    mhdText: Number.isFinite(tage) ? `${tage} Resttage` : 'MHD korrigiert',
    status,
    ...dailyStamp,
    updatedAt: serverTimestampFallback(),
  };
  const queueData = {
    ...onlineData,
    updatedAt: updatedAtIso,
  };
  const audited = withHiddenAudit(onlineData, queueData);

  try {
    await mhdState.writeOrQueueFirestore({
      collectionPath: mhdCollectionPath(),
      docId: id,
      onlineData: audited.onlineData,
      queueData: audited.queueData,
      offlineMessage: 'MHD-Korrektur wird nachträglich synchronisiert.',
    });
    Object.assign(draft.prod, audited.queueData);
    resetScanState({ keepLearnOverlay: false });
    if (mhdState.completionFilter === 'offen') {
      await animateMhdCardExit(id);
    }
    renderMhdList();
    mhdState.showHUD('MHD gespeichert', `Neues MHD: ${draft.newLabel}.`);
  } catch (err) {
    if (maybeResetOnFirestorePermissionError(err, 'saveMhdDateCorrection')) return;
    console.error('[CharcuLogic Firebase] MHD-Korrektur speichern fehlgeschlagen:', err);
    mhdState.showHUD('Fehler', 'MHD konnte nicht gespeichert werden.', '!');
  }
}

async function markMhdAction(id, actionStatus) {
  const audited = buildMhdActionUpdates(actionStatus);
  const localUpdates = { ...audited.queueData };
  mhdState.playClickSound(700, 0.04, 0.12);
  stageMhdChange(id, localUpdates);
};

async function addMhdItemToRetterBox(id) {
  const product = mhdState.products.find((entry) => entry.id === id);
  if (!product) return;
  const added = await (mhdState.addRetterBoxCandidate?.(product)
    || window.CharcuLogicRetterBox?.addCandidate?.(product));
  if (added !== false) {
    await markMhdAction(id, 'retterbox');
  }
}

async function deleteMhdPosten(id) {
  try {
    await mhdState.writeOrQueueFirestore({
      collectionPath: mhdCollectionPath(),
      docId: id,
      op: 'delete',
      onlineData: {},
      queueData: {},
      offlineMessage: "Löschung wird nachträglich synchronisiert.",
    });
    mhdState.showHUD("Gelöscht", "Der Posten wurde entfernt oder zur Löschung vorgemerkt.");
    resetScanState({ keepLearnOverlay: false });
  } catch (err) {
    if (maybeResetOnFirestorePermissionError(err, 'deleteMhdPosten')) return;
    console.error('[CharcuLogic Firebase] Posten löschen fehlgeschlagen:', err);
    mhdState.showHUD("Fehler", "Posten konnte nicht gelöscht werden.", "!");
  }
};

function requireOfficeAccess(featureLabel = 'Diese Funktion') {
  if (isOfficeUser()) return true;
  mhdState.showHUD('Nur Büro', `${featureLabel} ist für Admin-Konten im Büro reserviert.`, '!');
  window.showToast?.('Nur für Büro-Admins verfügbar.', 'warning');
  return false;
}

function showRecentReceipts() {
  recentReceiptCategoryDrafts.clear();
  const receipts = mhdState.products
    .filter((entry) => entry.source === 'wareneingang-app' || entry.postentyp === 'wareneingang')
    .sort((a, b) => String(b.wareneingangAt || b.createdAt || '').localeCompare(String(a.wareneingangAt || a.createdAt || '')))
    .slice(0, 12);
  showUtilityDialog('Letzte Eingänge', `
    <p class="learn-mode-desc">Kategorien anpassen und alle Änderungen mit einem Tippen speichern.</p>
    <div class="utility-list recent-receipts-list">
      ${receipts.length ? receipts.map((entry) => {
        const originalCategory = normalizeMhdCategory(entry.warenKategorie || entry.kategorie || '')
          || String(entry.warenKategorie || entry.kategorie || '').trim();
        return `
        <div class="utility-row recent-receipt-row" data-recent-receipt-id="${escapeHtml(entry.id)}" data-original-category="${escapeHtml(originalCategory)}">
          <div class="utility-row-title">${escapeHtml(entry.name || entry.produkt || 'Posten')}</div>
          <div class="utility-row-meta">Barcode: ${escapeHtml(entry.ean || entry.barcode || '-')} · MHD: ${escapeHtml(entry.mhd || entry.mhdDate || '-')} · Menge: ${escapeHtml(entry.qty ?? entry.menge ?? '-')}</div>
          <label class="utility-row-meta" for="recent-receipt-category-${escapeHtml(entry.id)}">
            Kategorie
            <span class="recent-receipt-dirty-pill" hidden>geändert</span>
          </label>
          <select class="input-text-touch recent-receipt-category-select" id="recent-receipt-category-${escapeHtml(entry.id)}" data-mhd-receipt-category="${escapeHtml(entry.id)}" data-original-category="${escapeHtml(originalCategory)}">
            ${renderReceivingCategoryOptions(originalCategory)}
          </select>
          <div class="utility-row-actions recent-receipt-actions">
            <button class="btn-danger-small recent-receipt-action" data-mhd-utility-command="delete" data-mhd-id="${entry.id}">Löschen</button>
            <button class="btn-danger-small recent-receipt-action" data-mhd-utility-command="history" data-mhd-id="${entry.id}">Posten ansehen</button>
          </div>
        </div>`;
      }).join('') : '<div class="utility-row"><div class="utility-row-title">Keine Wareneingänge gefunden</div></div>'}
    </div>
  `, {
    wide: true,
    footerHtml: `
      <div class="recent-receipts-batch-bar" id="recent-receipts-batch-bar" hidden>
        <button type="button" class="btn btn-primary recent-receipts-batch-save" id="recent-receipts-batch-save" data-mhd-utility-command="category-batch-save">
          💾 <span id="recent-receipts-batch-count">0</span> Änderungen speichern
        </button>
      </div>
    `,
  });
  bindRecentReceiptCategoryDrafts();
  updateRecentReceiptsBatchBar();
}

function bindRecentReceiptCategoryDrafts() {
  const overlay = learnModeOverlay;
  if (!overlay) return;
  overlay.querySelectorAll('[data-mhd-receipt-category]').forEach((select) => {
    select.addEventListener('change', () => {
      const id = select.dataset.mhdReceiptCategory;
      const original = String(select.dataset.originalCategory || '').trim();
      const current = String(select.value || '').trim();
      const row = select.closest('.recent-receipt-row');
      if (!id) return;
      if (current && current !== original) {
        recentReceiptCategoryDrafts.set(id, { original, current });
        row?.classList.add('utility-row--category-dirty');
        const pill = row?.querySelector('.recent-receipt-dirty-pill');
        if (pill) pill.hidden = false;
      } else {
        recentReceiptCategoryDrafts.delete(id);
        row?.classList.remove('utility-row--category-dirty');
        const pill = row?.querySelector('.recent-receipt-dirty-pill');
        if (pill) pill.hidden = true;
      }
      updateRecentReceiptsBatchBar();
    });
  });
}

function updateRecentReceiptsBatchBar() {
  const bar = document.getElementById('recent-receipts-batch-bar');
  const countEl = document.getElementById('recent-receipts-batch-count');
  const count = recentReceiptCategoryDrafts.size;
  if (countEl) countEl.textContent = String(count);
  if (!bar) return;
  bar.hidden = count === 0;
  bar.classList.toggle('is-visible', count > 0);
  const saveBtn = document.getElementById('recent-receipts-batch-save');
  if (saveBtn) {
    saveBtn.disabled = count === 0;
    saveBtn.setAttribute('aria-disabled', count === 0 ? 'true' : 'false');
  }
}

function renderReceivingCategoryOptions(selectedCategory = '') {
  const normalizedSelected = normalizeMhdCategory(selectedCategory);
  return getReceivingCategoriesForTenant()
    .map((category) => {
      const selected = normalizeMhdCategory(category.value) === normalizedSelected ? ' selected' : '';
      return `<option value="${escapeHtml(category.value)}"${selected}>${escapeHtml(category.label)}</option>`;
    })
    .join('');
}

async function saveRecentReceiptCategoryDraftsBatch() {
  const drafts = Array.from(recentReceiptCategoryDrafts.entries());
  if (!drafts.length) {
    mhdState.showHUD('Nichts geändert', 'Bitte zuerst eine Kategorie anpassen.', '!');
    return;
  }

  const saveBtn = document.getElementById('recent-receipts-batch-save');
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Speichern…';
  }

  const updatedAtIso = new Date().toISOString();
  let savedCount = 0;

  try {
    await Promise.all(drafts.map(async ([id, draft]) => {
      const warenKategorie = String(draft.current || '').trim();
      if (!warenKategorie) return;
      const kategorie = mapWarenKategorieToMhdKategorie(warenKategorie);
      const localEntry = mhdState.products.find((entry) => entry.id === id);
      const audited = withHiddenAudit(
        {
          warenKategorie,
          kategorie,
          category: kategorie,
          updatedAt: serverTimestampFallback(),
        },
        {
          warenKategorie,
          kategorie,
          category: kategorie,
          updatedAt: updatedAtIso,
        },
      );

      await mhdState.writeOrQueueFirestore({
        collectionPath: mhdCollectionPath(),
        docId: id,
        onlineData: audited.onlineData,
        queueData: audited.queueData,
        offlineMessage: 'Kategorie-Korrektur wird nachträglich synchronisiert.',
      });

      if (localEntry) {
        localEntry.warenKategorie = warenKategorie;
        localEntry.kategorie = kategorie;
        localEntry.category = kategorie;
        localEntry.updatedAt = updatedAtIso;
        const barcode = getProductBarcode(localEntry);
        rememberCategoryForBarcode(localEntry, barcode, kategorie);
        if (barcode) {
          saveProductMaster({
            barcode,
            ean: barcode,
            name: localEntry.name || localEntry.produkt || '',
            brand: localEntry.brand || localEntry.marke || '',
            kategorie,
            category: kategorie,
          });
        }
      }
      savedCount += 1;
    }));

    recentReceiptCategoryDrafts.clear();
    mhdState.showHUD(
      'Kategorien gespeichert',
      savedCount === 1
        ? '1 Kategorie gespeichert – beim nächsten Scan kennen wir den Artikel.'
        : `${savedCount} Kategorien gespeichert – beim nächsten Scan kennen wir die Artikel.`,
    );
    window.showToast?.(
      savedCount === 1
        ? '1 Kategorie gespeichert.'
        : `${savedCount} Kategorien gespeichert.`,
      'success',
    );
    showRecentReceipts();
  } catch (err) {
    if (maybeResetOnFirestorePermissionError(err, 'saveMhdCategoryBatchCorrection')) return;
    console.error('[CharcuLogic Firebase] Kategorie-Batch speichern fehlgeschlagen:', err);
    mhdState.showHUD('Fehler', 'Kategorien konnten nicht gespeichert werden.', '!');
    updateRecentReceiptsBatchBar();
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerHTML = `💾 <span id="recent-receipts-batch-count">${recentReceiptCategoryDrafts.size}</span> Änderungen speichern`;
    }
  }
}

/** @deprecated Einzel-Save entfernt – Batch über saveRecentReceiptCategoryDraftsBatch. */
async function updateRecentReceiptCategory(id) {
  const select = document.querySelector(`[data-mhd-receipt-category="${CSS.escape(id)}"]`);
  const warenKategorie = String(select?.value || '').trim();
  if (!warenKategorie) {
    mhdState.showHUD('Kategorie fehlt', 'Bitte eine Kategorie auswählen.', '!');
    return;
  }
  recentReceiptCategoryDrafts.set(id, {
    original: String(select?.dataset.originalCategory || '').trim(),
    current: warenKategorie,
  });
  await saveRecentReceiptCategoryDraftsBatch();
}

async function collectStammdatenEntries() {
  // product_master (lokal + Cloud) ist die Quelle für gelernte EANs aus dem Wareneingang.
  await refreshSharedProductMaster();
  const local = readLocalMaster(productMasterStorageKey());
  const byId = new Map();
  Object.entries(local).forEach(([id, entry]) => {
    const name = String(entry?.name || entry?.articleName || '').trim();
    if (!name) return;
    const ean = String(entry?.barcode || entry?.ean || id || '').replace(/\D/g, '');
    byId.set(ean || id, {
      id: ean || id,
      name,
      ean,
    });
  });
  try {
    const snap = await getTenantCollection('stammdaten').limit(250).get();
    snap.forEach((doc) => {
      const data = doc.data() || {};
      const name = String(data.name || data.artikel || '').trim();
      if (!name) return;
      const ean = String(data.ean || data.barcode || '').replace(/\D/g, '');
      const key = ean || doc.id;
      const existing = byId.get(key);
      byId.set(key, {
        id: key,
        name: existing?.name || name,
        ean: ean || existing?.ean || '',
      });
    });
  } catch (err) {
    console.warn('[HofSync] Stammdaten konnten nicht geladen werden:', err);
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

function renderStammdatenRow(entry) {
  return `
    <div class="utility-row stammdaten-edit-row" data-stammdaten-row data-stammdaten-id="${escapeHtml(entry.id)}" data-stammdaten-label="${escapeHtml(entry.name.toLowerCase())}">
      <input type="text" class="input-text-touch stammdaten-edit-name" value="${escapeHtml(entry.name)}" aria-label="Name für ${escapeHtml(entry.name)}" autocomplete="off">
      <div class="utility-row-meta">EAN ${escapeHtml(entry.ean || '–')}</div>
      <button type="button" class="btn btn-primary stammdaten-rename-btn" data-stammdaten-save="${escapeHtml(entry.id)}">Umbenennen</button>
    </div>
  `;
}

async function renameStammdatenEntry(entry, nextName) {
  const name = sanitizeProductName(nextName);
  if (!name) {
    window.showToast?.('Bitte einen Namen eintragen.', 'warning');
    return;
  }
  const local = readLocalMaster(productMasterStorageKey());
  if (local[entry.id]) {
    local[entry.id] = { ...local[entry.id], name, articleName: name };
    writeLocalMaster(productMasterStorageKey(), local);
  }
  if (entry.ean) {
    writeLocalProductMasterEntry({ ean: entry.ean, barcode: entry.ean, name });
  }
  const firebaseApi = mhdState.getFirebase?.() || (typeof globalThis.firebase !== 'undefined' ? globalThis.firebase : null);
  const user = await ensureDeliveryNoteAuth(firebaseApi);
  if (!user) return;
  const callable = createHttpsCallable('saveReconciledItems', { timeout: 60000 }, firebaseApi);
  await callable({
    items: [{
      renameMaster: true,
      masterData: { id: entry.id, name, ean: entry.ean || '' },
    }],
  });
  entry.name = name;
  window.showToast?.('Stammdatenname gespeichert.', 'success');
}

async function showMasterData() {
  if (!requireOfficeAccess('Stammdaten')) return;
  const entries = await collectStammdatenEntries();
  const vpeMaster = readLocalMaster(VPE_MASTER_STORAGE_KEY);
  showUtilityDialog('Stammdaten', `
    <p class="learn-mode-desc">${entries.length} Artikel · ${Object.keys(vpeMaster).length} VPEs. Namen wie „Direkterfassung (Schicht)“ hier suchen und umbenennen.</p>
    <label class="form-label" for="stammdaten-search">Suchen</label>
    <input id="stammdaten-search" class="input-text-touch" type="search" placeholder="Name oder EAN" autocomplete="off">
    <div class="utility-list stammdaten-edit-list" id="stammdaten-list">
      ${entries.map(renderStammdatenRow).join('') || '<p class="learn-mode-desc">Keine Stammdaten vorhanden.</p>'}
    </div>
  `);
  const list = document.getElementById('stammdaten-list');
  document.getElementById('stammdaten-search')?.addEventListener('input', (event) => {
    const query = String(event.target.value || '').trim().toLowerCase();
    list?.querySelectorAll('[data-stammdaten-row]').forEach((row) => {
      const label = `${row.dataset.stammdatenLabel || ''} ${row.dataset.stammdatenId || ''}`;
      row.hidden = Boolean(query) && !label.includes(query);
    });
  });
  list?.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-stammdaten-save]');
    if (!button) return;
    const row = button.closest('[data-stammdaten-row]');
    const entry = entries.find((item) => item.id === button.dataset.stammdatenSave);
    if (!entry || !row) return;
    button.disabled = true;
    try {
      await renameStammdatenEntry(entry, row.querySelector('.stammdaten-edit-name')?.value || '');
      row.dataset.stammdatenLabel = entry.name.toLowerCase();
    } catch (err) {
      console.error('[HofSync] Stammdaten-Umbenennung fehlgeschlagen:', err);
      window.showToast?.(err?.message || 'Name konnte nicht gespeichert werden.', 'error');
    } finally {
      button.disabled = false;
    }
  });
}

// "Änderungen speichern" Button — gebunden in bindMhdToolbar()

function toggleMhdDaysBadge(badge) {
  if (!badge) return;
  const daysLabel = badge.dataset.mhdDaysLabel || '';
  const dateLabel = badge.dataset.mhdDateLabel || '';
  const showingDate = badge.dataset.mhdBadgeMode === 'date';
  if (showingDate) {
    badge.textContent = daysLabel;
    badge.dataset.mhdBadgeMode = 'days';
    badge.setAttribute('aria-label', 'MHD-Datum anzeigen');
    badge.title = 'Tippen für MHD-Datum';
    badge.classList.remove('mhd-days-badge--date');
    return;
  }
  badge.textContent = dateLabel;
  badge.dataset.mhdBadgeMode = 'date';
  badge.setAttribute('aria-label', 'Resttage anzeigen');
  badge.title = 'Tippen für Resttage';
  badge.classList.add('mhd-days-badge--date');
}

async function mergeMhdDuplicateBatch(primaryId) {
  const primary = mhdState.products.find((entry) => entry.id === primaryId);
  if (!primary) return;

  const batchKey = resolveMhdBatchKey(primary);
  const items = mhdState.products.filter((entry) => (
    !entry.soldOut && resolveMhdBatchKey(entry) === batchKey
  ));
  if (items.length < 2) return;

  const others = items.filter((entry) => entry.id !== primary.id);
  const totalQty = items.reduce((sum, entry) => sum + Number(entry.qty ?? entry.menge ?? 0), 0);
  const audited = withSanitizedMhdAudit({ qty: totalQty, menge: totalQty });

  try {
    await mhdState.writeOrQueueFirestore({
      collectionPath: mhdCollectionPath(),
      docId: primary.id,
      op: 'update',
      onlineData: audited.onlineData,
      queueData: audited.queueData,
      offlineMessage: 'Zusammenführung wird nachträglich synchronisiert.',
    });

    await Promise.all(others.map((entry) => mhdState.writeOrQueueFirestore({
      collectionPath: mhdCollectionPath(),
      docId: entry.id,
      op: 'delete',
      onlineData: {},
      queueData: {},
      offlineMessage: 'Duplikat wird nachträglich entfernt.',
    })));

    window.showToast?.('Duplikate zusammengeführt.', 'success');
  } catch (err) {
    if (maybeResetOnFirestorePermissionError(err, 'mergeMhdDuplicateBatch')) return;
    console.error('[CharcuLogic MHD] Duplikat-Zusammenführung fehlgeschlagen:', err);
    window.showToast?.('Zusammenführen hat nicht geklappt. Bitte erneut versuchen.', 'error');
  }
}

function bindMhdCardActions() {
  const page = document.getElementById('page-mhd');
  if (!page || page.dataset.mhdActionBound === '1') return;
  page.dataset.mhdActionBound = '1';

  const isMhdListTarget = (target) => Boolean(
    target?.closest?.('#mhd-items-container, #mhd-admin-search-results, .mhd-list, .mhd-list-container'),
  );

  // iOS Safari: pointerdown + click, damit Tipps auf dem Multi-MHD-Badge sicher ankommen.
  page.addEventListener('pointerdown', (event) => {
    if (!isMhdListTarget(event.target)) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (!isMhdAccordionToggleTarget(event.target)) return;
    handleMultiMhdAccordionToggleEvent(event, { fromPointer: true });
  }, { passive: false });

  // Document-Delegation (iOS Safari robust): Akkordeon über Listen-Container.
  if (document.documentElement.dataset.mhdAccordionDelegated !== '1') {
    document.documentElement.dataset.mhdAccordionDelegated = '1';
    document.addEventListener('click', (event) => {
      if (!isMhdListTarget(event.target)) return;
      const btn = event.target.closest?.(
        '[data-action="toggle-mhd-accordion"], .mhd-multi-batch-badge, [data-mhd-command="toggle-multi-batch"]',
      );
      if (!btn) return;
      handleMultiMhdAccordionToggleEvent(event, { fromPointer: false });
    }, { capture: true });
  }

  page.addEventListener('click', (event) => {
    if (!isMhdListTarget(event.target)) return;
    if (isMhdAccordionToggleTarget(event.target)) {
      // Document-Capture-Handler übernimmt den Toggle; hier nur Doppel-Arbeit vermeiden.
      return;
    }
    const daysBadge = event.target.closest('[data-mhd-days-badge]');
    if (daysBadge) {
      event.preventDefault();
      event.stopPropagation();
      toggleMhdDaysBadge(daysBadge);
      return;
    }
    const eanToggle = event.target.closest('[data-mhd-ean-toggle]');
    if (eanToggle) {
      event.preventDefault();
      event.stopPropagation();
      toggleMhdEanReveal(eanToggle);
      return;
    }
    const moreTrigger = event.target.closest('.mhd-card-more-trigger');
    if (moreTrigger) {
      // Native <details> öffnen – keine StopPropagation nötig.
      return;
    }
    const soldOutDirect = event.target.closest('[data-action="sold-out"]');
    if (soldOutDirect) {
      event.preventDefault();
      void bookMhdSoldOutDirect(soldOutDirect.dataset.mhdId);
      return;
    }
    const button = event.target.closest('[data-mhd-command]');
    if (!button) return;
    const id = button.dataset.mhdId;
    const command = button.dataset.mhdCommand;
    if (command === 'qty-edit') {
      event.preventDefault();
      openMhdQtyNumpad(id);
      return;
    }
    if (command === 'soldout') {
      event.preventDefault();
      confirmMhdSpecialAction(id, 'soldout');
      return;
    }
    if (command === 'abschreiben') {
      event.preventDefault();
      confirmMhdSpecialAction(id, 'abschreiben');
      return;
    }
    if (command === 'rabatt') {
      event.preventDefault();
      openMhdRabattStickerDialog(id);
      return;
    }
    if (command === 'restore-zero') {
      void restoreMhdQuantity(id, 1, { soldOut: false, clearSoldOutStatus: true });
      return;
    }
    if (command === 'action') {
      const actionStatus = button.dataset.mhdActionStatus;
      if (actionStatus === 'retterbox') return;
      if (actionStatus === 'kueche') {
        void markMhdAction(id, 'kueche');
        return;
      }
      markMhdAction(id, actionStatus);
      return;
    }
    if (command === 'retterbox') {
      void addMhdItemToRetterBox(id);
      return;
    }
    if (command === 'category') openMhdCategoryEditor(id);
    if (command === 'mhd-date') openMhdDateEditor(id);
    if (command === 'stammdaten') openMhdStammdatenEditor(id);
    if (command === 'copy-ean') {
      event.preventDefault();
      void copyMhdProductEan(id);
      return;
    }
    if (command === 'merge-duplicates') mergeMhdDuplicateBatch(id);
    if (command === 'stichprobe') {
      const prod = mhdState.products.find((entry) => entry.id === id);
      if (prod) openStichprobeModal(prod);
    }
  });
}
function bindUtilityDialogActions() {
  if (document.documentElement.dataset.mhdUtilityBound === '1') return;
  document.documentElement.dataset.mhdUtilityBound = '1';
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-mhd-utility-command]');
    if (!button) return;
    const id = button.dataset.mhdId;
    if (button.dataset.mhdUtilityCommand === 'delete') deleteMhdPosten(id);
    if (button.dataset.mhdUtilityCommand === 'history') openPostenHistory(id);
    if (button.dataset.mhdUtilityCommand === 'category-save') updateRecentReceiptCategory(id);
    if (button.dataset.mhdUtilityCommand === 'category-batch-save') {
      event.preventDefault();
      void saveRecentReceiptCategoryDraftsBatch();
    }
  });
}

function isCameraBlockedForPwa() {
  return window.isCameraAvailable === false
    || typeof navigator === 'undefined'
    || !navigator.mediaDevices
    || typeof navigator.mediaDevices.getUserMedia !== 'function';
}

function ensureManualBarcodeFallback() {
  if (document.getElementById('we-ean')) return;
  const scanButton = document.getElementById('btn-receiving-scan') || document.getElementById('btn-open-scanner');
  if (!scanButton || document.getElementById('mhd-manual-barcode-fallback')) return;

  const panel = document.createElement('div');
  panel.id = 'mhd-manual-barcode-fallback';
  panel.className = 'manual-barcode-fallback';
  panel.innerHTML = `
    <div class="manual-barcode-title">🔍 Manuelle Suche / EAN</div>
    <div class="manual-barcode-row">
      <input type="text" id="manual-barcode-input" class="manual-barcode-input" placeholder="EAN oder Name (z.B. Schedel)" autocomplete="off">
      <button type="button" id="btn-manual-barcode-fallback-submit" class="btn btn-primary manual-barcode-submit">OK</button>
    </div>
    <div id="manual-barcode-search-hits" class="manual-barcode-hits" hidden></div>
  `;
  scanButton.insertAdjacentElement('afterend', panel);
  updateManualBarcodeFallback();
}

function updateManualBarcodeFallback() {
  const panel = document.getElementById('mhd-manual-barcode-fallback');
  if (!panel) return;
  // Immer erreichbar: Textsuche für barcodefreie Ware + Kamera-Fallback
  panel.style.display = 'block';
}

function renderManualArticleSearchHits(container, hits, onPick) {
  if (!container) return;
  if (!hits.length) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  container.hidden = false;
  container.innerHTML = hits.map((hit, index) => {
    const label = escapeHtml(hit.name || 'Artikel');
    const meta = escapeHtml([
      hit.category || '',
      hit.barcode || hit.ean || '',
      hit.vpeLabel || (hit.packageSize > 1 ? `${hit.packageSize} Stk` : ''),
    ].filter(Boolean).join(' · '));
    return `<button type="button" class="manual-barcode-hit" data-hit-index="${index}">${label}<span>${meta}</span></button>`;
  }).join('');
  container.querySelectorAll('[data-hit-index]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const hit = hits[Number(btn.dataset.hitIndex)];
      if (hit) onPick(hit);
    });
  });
}

function applyReceivingArticleHit(hit) {
  const code = cleanScannedBarcode(hit.barcode || hit.ean || hit.scanBarcode || '');
  if (code) {
    applyBarcodeToDeliveryItemDraft(code);
    return;
  }
  const productNameEl = document.getElementById('we-product-name');
  if (hit.name && productNameEl) {
    productNameEl.value = hit.name;
    currentDeliveryItemProduct = hit.name;
  }
  if (hit.category) {
    const mappedCategory = mapMhdCategoryToHeadCategory(hit.category);
    const categorySelect = document.getElementById('we-category-quick');
    if (mappedCategory && categorySelect) {
      const hasOption = Array.from(categorySelect.options || []).some((option) => option.value === mappedCategory);
      if (hasOption) {
        categorySelect.value = mappedCategory;
        rememberReceivingHeadCategory(mappedCategory);
        updateReceivingQtyFieldUi();
      }
    }
  }
  updateDeliveryItemProductUi();
  setReceivingMode('schnell');
  const eanEl = document.getElementById('we-ean');
  const manualSearch = document.getElementById('manual-barcode-input');
  if (manualSearch) manualSearch.value = '';
  if (eanEl) eanEl.value = '';
  (eanEl || document.getElementById('we-mhd'))?.focus();
}

function submitManualBarcodeFrom(inputEl) {
  const raw = String(inputEl?.value || '').trim();
  if (!raw) {
    setScannerStatus('Kein Barcode oder Name eingegeben.');
    inputEl?.focus();
    return;
  }
  const digits = raw.replace(/\D/g, '');
  if (/^\d{4,}$/.test(digits) && digits.length === raw.replace(/\s/g, '').length) {
    const code = cleanScannedBarcode(digits);
    renderReceivingStatus({ lastScan: code, status: 'Manuelle Eingabe' });
    processScannedBarcode(code, 'manual');
    return;
  }
  const hits = searchReceivingArticlesByName(raw);
  const hitsEl = document.getElementById('manual-barcode-search-hits')
    || document.getElementById('scanner-manual-search-hits');
  if (hits.length === 1) {
    applyReceivingArticleHit(hits[0]);
    mhdState.closeScanner?.({ preserveScanState: true });
    return;
  }
  if (hits.length > 1) {
    renderManualArticleSearchHits(hitsEl, hits, (hit) => {
      applyReceivingArticleHit(hit);
      mhdState.closeScanner?.({ preserveScanState: true });
    });
    setScannerStatus(`${hits.length} Treffer – bitte auswählen.`);
    return;
  }
  setScannerStatus('Kein Artikel gefunden. Anderen Namen oder EAN versuchen.');
  window.showToast?.('Kein Treffer für die Suche.', 'warning');
}

function mapWarenKategorieToMhdKategorie(warenKategorie) {
  const normalized = String(warenKategorie || '').trim().toLowerCase();
  if (/kaese_theke|käse-theke|käsetheke/.test(normalized)) return MHD_CANONICAL_CATEGORIES.kuehlware;
  if (/aufschnitt|🥓/.test(normalized)) return MHD_CANONICAL_CATEGORIES.aufschnitt;
  if (/gewürze|gewuerze|🌿/.test(normalized)) return MHD_CANONICAL_CATEGORIES.gewuerze;
  if (/getränke|getraenke|🍺/.test(normalized)) return MHD_CANONICAL_CATEGORIES.getraenke;
  if (/trockenware/.test(normalized)) return MHD_CANONICAL_CATEGORIES.trockenware;
  if (/frische/.test(normalized)) return MHD_CANONICAL_CATEGORIES.frische;
  if (/mopro/.test(normalized)) return MHD_CANONICAL_CATEGORIES.mopro;
  if (/\btk\b/.test(normalized)) return MHD_CANONICAL_CATEGORIES.tk;
  if (/kühlware|kuehlware|fremdfleisch|geflügel|gefluegel|wurst zukauf|frischfleisch/.test(normalized)) {
    return MHD_CANONICAL_CATEGORIES.kuehlware;
  }
  switch (normalized) {
    case 'frische':
      return MHD_CANONICAL_CATEGORIES.frische;
    case 'mopro':
      return MHD_CANONICAL_CATEGORIES.mopro;
    case 'kühlware':
    case 'kuehlware':
    case 'fremdfleisch':
    case 'geflügel zukauf':
    case 'gefluegel zukauf':
    case 'wurst zukauf':
      return MHD_CANONICAL_CATEGORIES.kuehlware;
    case 'tk':
      return MHD_CANONICAL_CATEGORIES.tk;
    case 'frischfleisch':
    case 'geflügel':
    case 'gefluegel':
      return MHD_CANONICAL_CATEGORIES.kuehlware;
    case 'brühwurst':
    case 'bruehwurst':
    case 'kochwurst':
      return MHD_CANONICAL_CATEGORIES.mopro;
    case 'trockenware':
      return MHD_CANONICAL_CATEGORIES.trockenware;
  }
  return MHD_CANONICAL_CATEGORIES.trockenware;
}

function mapMhdCategoryToHeadCategory(mhdCategory = '') {
  return normalizeMhdCategory(mhdCategory);
}

function deliveryCollectionPath() {
  return buildTenantScopedCollectionPath('wareneingang_lieferungen');
}

function createDeliveryId() {
  const randomPart = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `lieferung_${Date.now().toString(36)}_${randomPart}`;
}

function syncSupplierCustomFieldVisibility() {
  const selectEl = document.getElementById('we-supplier');
  const wrap = document.getElementById('we-supplier-custom-wrap');
  if (!wrap) return;
  const showCustom = selectEl?.value === SUPPLIER_SELECT_SONSTIGE;
  wrap.classList.toggle('hidden', !showCustom);
}

function applySupplierToForm(supplierName = '') {
  const selectEl = document.getElementById('we-supplier');
  const customEl = document.getElementById('we-supplier-custom');
  const name = String(supplierName || '').trim();
  if (!selectEl) return;

  if (!name) {
    selectEl.value = '';
    if (customEl) customEl.value = '';
    syncSupplierCustomFieldVisibility();
    return;
  }

  if (currentSupplierOptions().includes(name)) {
    selectEl.value = name;
    if (customEl) customEl.value = '';
  } else {
    selectEl.value = SUPPLIER_SELECT_SONSTIGE;
    if (customEl) customEl.value = name;
  }
  syncSupplierCustomFieldVisibility();
}

function readActiveEmployeeNameForSupplier() {
  try {
    return readScopedLocalStorageValue(ACTIVE_EMPLOYEE_STORAGE_KEY, resolveMhdTenantId()) || 'Team';
  } catch {
    return 'Team';
  }
}

/**
 * Neuen Lieferanten für den aktuellen Bereich speichern und Dropdown aktualisieren.
 * Bekannte Namen (Defaults / Firestore) werden nur lokal übernommen.
 */
async function persistSupplierName(name, { toastOnCreate = false } = {}) {
  const cleaned = String(name || '').trim();
  if (!cleaned || /^sonstig/i.test(cleaned)) {
    return { ok: false, reason: 'invalid' };
  }
  const area = currentDeliveryArea();
  const addFn = typeof window.addTenantSupplierName === 'function'
    ? window.addTenantSupplierName
    : null;
  let result = { ok: true, name: cleaned, alreadyExisted: true };
  if (addFn) {
    result = await addFn(area, cleaned, {
      db: mhdState.db,
      tenantId: resolveMhdTenantId(),
      actor: readActiveEmployeeNameForSupplier(),
    });
  }
  renderSupplierControls();
  applySupplierToForm(cleaned);
  updateReceivingSaveButtonState();
  if (toastOnCreate && result?.ok && result.persisted && !result.alreadyExisted) {
    window.showToast?.('Lieferant übernommen – bleibt für den nächsten Eingang gespeichert.', 'success');
  } else if (toastOnCreate && result?.ok && result.offline) {
    window.showToast?.('Lieferant übernommen. Speichern folgt, sobald WLAN da ist.', 'info');
  }
  return result;
}

async function confirmCustomSupplierFromInput({ toastOnCreate = true } = {}) {
  const customEl = document.getElementById('we-supplier-custom');
  const name = String(customEl?.value || '').trim();
  if (!name) {
    window.showToast?.('Bitte den Namen des Lieferanten eintippen.', 'warning');
    customEl?.focus();
    return '';
  }
  await persistSupplierName(name, { toastOnCreate });
  persistDeliveryDraftToIndexedDB();
  return name;
}

function readDeliveryHeadValues() {
  const selectValue = document.getElementById('we-supplier')?.value.trim() || '';
  let supplier = '';
  if (selectValue === SUPPLIER_SELECT_SONSTIGE) {
    supplier = document.getElementById('we-supplier-custom')?.value.trim() || '';
  } else {
    supplier = selectValue;
  }
  const receivingMode = getReceivingMode();
  const warenKategorie = document.getElementById('we-category-quick')?.value || lastReceivingHeadCategory || '';
  // Im Laden-Modus keine Phantom-Metzgerei-Kategorie mitschreiben (Default wäre sonst Lohnschlachtung Rind).
  const warenKategorieMetzgerei = receivingMode === 'metzgerei'
    ? normalizeMetzReceivingCategory(
      document.getElementById('we-category')?.value || METZ_DEFAULT_CATEGORY,
    )
    : '';
  const temperatur = getReceivingTemperatureValue();
  const isRind = isLohnschlachtungRindCategory(warenKategorieMetzgerei);
  const isPoultry = isLohnschlachtungGefluegelCategory(warenKategorieMetzgerei);
  const isPork = isBioSchweinZukaufCategory(warenKategorieMetzgerei);
  const ohrmarke = String(document.getElementById('we-ohrmarke')?.value || '').trim();
  const klassifizierung = String(document.getElementById('we-klassifizierung')?.value || '').trim();
  const schlachtDatum = isRind
    ? String(document.getElementById('we-schlachtdatum-rind')?.value || '').trim()
    : isPoultry
      ? String(document.getElementById('we-schlachtdatum-poultry')?.value || '').trim()
      : '';
  const schlachtgewichtRaw = String(document.getElementById('we-schlachtgewicht')?.value || '').trim();
  const schlachtgewichtParsed = schlachtgewichtRaw
    ? Number.parseFloat(schlachtgewichtRaw.replace(',', '.'))
    : null;
  const schlachtgewichtKg = Number.isFinite(schlachtgewichtParsed) ? schlachtgewichtParsed : null;
  const stueckKisten = String(document.getElementById('we-stueck-kisten')?.value || '').trim();
  const lieferscheinNr = String(document.getElementById('we-lieferschein-nr')?.value || '').trim();
  const lieferungsArt = isPork
    ? (document.querySelector('input[name="we-pork-delivery-type"]:checked')?.value || '')
    : '';
  const gesamtgewichtRaw = String(document.getElementById('we-gesamtgewicht')?.value || '').trim();
  const gesamtgewichtParsed = gesamtgewichtRaw
    ? Number.parseFloat(gesamtgewichtRaw.replace(',', '.'))
    : null;
  const gesamtgewichtKg = Number.isFinite(gesamtgewichtParsed) ? gesamtgewichtParsed : null;
  const lot = resolveMetzTraceLot({
    category: warenKategorieMetzgerei,
    ohrmarke,
    klassifizierung,
    schlachtDatumIso: schlachtDatum,
  });
  return {
    supplier,
    warenKategorie,
    warenKategorieMetzgerei,
    temperatur,
    receivingMode,
    ohrmarke,
    klassifizierung,
    schlachtDatum,
    schlachtgewichtKg,
    stueckKisten,
    lieferscheinNr,
    lieferungsArt,
    gesamtgewichtKg,
    lot,
  };
}

function showSupplierPickModal({ purpose = 'finalize' } = {}) {
  return new Promise((resolve) => {
    const modal = document.getElementById('supplier-pick-modal');
    const desc = document.getElementById('supplier-pick-desc');
    const grid = document.getElementById('supplier-pick-grid');
    const customWrap = document.getElementById('supplier-pick-custom-wrap');
    const customInput = document.getElementById('supplier-pick-custom');
    const confirmBtn = document.getElementById('supplier-pick-confirm');
    const cancelBtn = document.getElementById('supplier-pick-cancel');
    if (!modal || !grid) {
      resolve('');
      return;
    }

    let selected = '';
    if (desc) {
      desc.textContent = purpose === 'draft'
        ? 'Für den Entwurf brauchen wir einen Lieferanten.'
        : 'Ohne Lieferant können wir die Lieferung nicht abschließen.';
    }
    if (customInput) customInput.value = '';
    customWrap?.classList.add('hidden');
    if (confirmBtn) confirmBtn.hidden = true;

    const close = (value) => {
      grid.removeEventListener('click', onGridClick);
      cancelBtn?.removeEventListener('click', onCancel);
      confirmBtn?.removeEventListener('click', onConfirm);
      modal.classList.remove('is-open');
      modal.hidden = true;
      resolve(String(value || '').trim());
    };

    const onCancel = () => close('');
    const onConfirm = () => {
      const customName = customInput?.value.trim() || '';
      if (!customName) {
        window.showToast?.('Bitte den Lieferanten bei Sonstige eintippen.', 'warning');
        customInput?.focus();
        return;
      }
      close(customName);
    };
    const onGridClick = (event) => {
      const pick = event.target.closest('[data-supplier-pick]')?.dataset.supplierPick;
      if (!pick) return;
      selected = pick;
      if (pick === SUPPLIER_SELECT_SONSTIGE) {
        customWrap?.classList.remove('hidden');
        if (confirmBtn) confirmBtn.hidden = false;
        customInput?.focus();
        return;
      }
      close(pick);
    };

    modal.hidden = false;
    modal.classList.add('is-open');
    grid.addEventListener('click', onGridClick);
    cancelBtn?.addEventListener('click', onCancel);
    confirmBtn?.addEventListener('click', onConfirm);
  });
}

async function ensureDeliverySupplierSelected({ purpose = 'finalize' } = {}) {
  const current = readDeliveryHeadValues().supplier;
  if (current) return current;

  document.getElementById('we-supplier')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  const picked = await showSupplierPickModal({ purpose });
  if (!picked) {
    window.showToast?.(
      purpose === 'draft'
        ? 'Bitte Lieferant wählen, dann Entwurf speichern.'
        : 'Bitte Lieferant wählen, dann Lieferung abschließen.',
      'warning',
    );
    document.getElementById('we-supplier')?.focus();
    return '';
  }
  await persistSupplierName(picked, { toastOnCreate: false });
  updateReceivingSaveButtonState();
  return picked;
}

/**
 * Prüffrage vor dem Buchen: Liste ansehen oder direkt abschließen.
 * @returns {Promise<'proceed'|'review'|'cancel'>}
 */
function showDeliveryReviewPrompt() {
  return new Promise((resolve) => {
    const modal = document.getElementById('delivery-review-modal');
    const desc = document.getElementById('delivery-review-desc');
    const listEl = document.getElementById('delivery-review-list');
    const proceedBtn = document.getElementById('delivery-review-proceed');
    const reviewBtn = document.getElementById('delivery-review-check');
    const cancelBtn = document.getElementById('delivery-review-cancel');
    if (!modal || !proceedBtn || !reviewBtn) {
      resolve(shouldBlockDeliveryFinalizeForMissingMhd(currentDeliveryItems) ? 'review' : 'proceed');
      return;
    }

    const count = currentDeliveryItems.length;
    const supplier = readDeliveryHeadValues().supplier || 'ohne Lieferant';
    const missingMhd = shouldBlockDeliveryFinalizeForMissingMhd(currentDeliveryItems);
    const missingCopy = missingMhd ? buildMissingMhdFinalizeMessage(currentDeliveryItems) : null;
    if (desc) {
      desc.textContent = missingCopy
        ? missingCopy.message
        : (count === 1
          ? `1 Posten von ${supplier} – nochmals prüfen oder direkt abschließen?`
          : `${count} Posten von ${supplier} – nochmals prüfen oder direkt abschließen?`);
    }
    if (listEl) {
      listEl.innerHTML = buildDeliveryReviewListHtml(currentDeliveryItems);
    }
    proceedBtn.disabled = missingMhd;
    proceedBtn.setAttribute('aria-disabled', missingMhd ? 'true' : 'false');
    if (missingMhd) {
      proceedBtn.title = 'Bitte zuerst alle MHD von der Verpackung eintragen.';
    } else {
      proceedBtn.removeAttribute('title');
    }

    const close = (value) => {
      proceedBtn.removeEventListener('click', onProceed);
      reviewBtn.removeEventListener('click', onReview);
      cancelBtn?.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      proceedBtn.disabled = false;
      proceedBtn.setAttribute('aria-disabled', 'false');
      proceedBtn.removeAttribute('title');
      modal.classList.remove('is-open');
      modal.hidden = true;
      resolve(value);
    };

    const onProceed = () => {
      if (shouldBlockDeliveryFinalizeForMissingMhd(currentDeliveryItems)) {
        window.showToast?.(buildMissingMhdFinalizeMessage(currentDeliveryItems).message, 'warning');
        return;
      }
      close('proceed');
    };
    const onReview = () => close('review');
    const onCancel = () => close('cancel');
    const onBackdrop = (event) => {
      if (event.target === modal) close('cancel');
    };

    modal.hidden = false;
    modal.classList.add('is-open');
    proceedBtn.addEventListener('click', onProceed);
    reviewBtn.addEventListener('click', onReview);
    cancelBtn?.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
    (missingMhd ? reviewBtn : proceedBtn).focus();
  });
}

function blockFinalizeWhenMhdMissing() {
  if (!shouldBlockDeliveryFinalizeForMissingMhd(currentDeliveryItems)) return false;
  const { title, message } = buildMissingMhdFinalizeMessage(currentDeliveryItems);
  setReceivingMode('schnell');
  notifyReceivingValidation(title, message);
  document.querySelector('.we-item-card--mhd-missing, .we-item-mhd-date--missing')
    ?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  return true;
}

function getReceivingQtyUnitFromCategory(warenKategorie = '') {
  if (isAdvancedKaeseUpgradeEnabled() && isKaeseThekeCategory(warenKategorie)) {
    return kaeseThekeQtyMode === 'gewicht' ? 'kg' : 'Stk';
  }
  const normalized = String(warenKategorie).trim().toLowerCase();
  if (
    normalized.includes('trocken')
    || normalized.includes('mopro')
    || normalized.includes('frische')
    || normalized.includes('kühl')
    || normalized.includes('kuehl')
    || normalized.includes('tk')
    || normalized.includes('gewürze')
    || normalized.includes('gewuerze')
    || normalized.includes('getränke')
    || normalized.includes('getraenke')
    || normalized.includes('wurst zukauf')
    || normalized.includes('aufschnitt')
  ) {
    return 'Stk';
  }
  return 'kg';
}

function isIsoDateLike(value = '') {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value).trim());
}

function isDottedDateLike(value = '') {
  return /^\d{2}\.\d{2}\.\d{4}$/.test(String(value).trim());
}

function isValidDateParts(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() + 1 === month && parsed.getUTCDate() === day;
}

function dottedDateToIso(value = '') {
  const raw = String(value).trim();
  if (!isDottedDateLike(raw)) return '';
  const [dayStr, monthStr, yearStr] = raw.split('.');
  const day = Number.parseInt(dayStr, 10);
  const month = Number.parseInt(monthStr, 10);
  const year = Number.parseInt(yearStr, 10);
  if (!isValidDateParts(year, month, day)) return '';
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function isoDateToDotted(value = '') {
  const raw = String(value).trim();
  if (!isIsoDateLike(raw)) return '';
  const [yearStr, monthStr, dayStr] = raw.split('-');
  const year = Number.parseInt(yearStr, 10);
  const month = Number.parseInt(monthStr, 10);
  const day = Number.parseInt(dayStr, 10);
  if (!isValidDateParts(year, month, day)) return '';
  return `${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}.${String(year).padStart(4, '0')}`;
}

function normalizeDateInputToIso(value = '') {
  return parseGermanDateToIso(value) || '';
}

function normalizeDateInputToDotted(value = '') {
  const raw = String(value).trim();
  if (!raw) return '';
  if (isDottedDateLike(raw)) return dottedDateToIso(raw) ? raw : '';
  if (isIsoDateLike(raw)) return isoDateToDotted(raw);
  return '';
}

function getReceivingTemperatureInputs() {
  return {
    head: document.getElementById('we-temperature-head'),
    quick: document.getElementById('we-temperature'),
    metz: document.getElementById('we-temperature-metz'),
  };
}

function readTemperatureFromInput(inputEl) {
  if (!inputEl) return null;
  const raw = String(inputEl.value ?? '').trim();
  if (!raw) return null;
  const parsed = parseFloat(raw.replace(',', '.'));
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

function getReceivingTemperatureValue() {
  const { head, quick, metz } = getReceivingTemperatureInputs();
  const headValue = readTemperatureFromInput(head);
  if (headValue !== null) return headValue;
  const quickValue = readTemperatureFromInput(quick);
  if (quickValue !== null) return quickValue;
  return readTemperatureFromInput(metz);
}

function setReceivingTemperatureValue(value) {
  const { head, quick, metz } = getReceivingTemperatureInputs();
  const next = value == null || Number.isNaN(value) ? '' : String(value);
  if (head) head.value = next;
  if (quick) quick.value = next;
  if (metz) metz.value = next;
}

function syncReceivingTemperatureInputs(sourceEl) {
  const { head, quick, metz } = getReceivingTemperatureInputs();
  const next = sourceEl ? String(sourceEl.value ?? '') : '';
  [head, quick, metz].forEach((el) => {
    if (el && el !== sourceEl && el.value !== next) el.value = next;
  });
}

function updateReceivingTemperatureFieldUi() {
  try {
    const wrap = document.getElementById('we-temperature-quick-wrap');
    const { quick, metz, head } = getReceivingTemperatureInputs();
    // Legacy-Schnellfeld bleibt versteckt — optionale Temperatur sitzt im Lieferanten-Kopf.
    if (wrap) {
      wrap.classList.add('hidden');
      wrap.hidden = true;
    }
    if (quick) {
      quick.required = false;
      quick.setAttribute('aria-required', 'false');
    }
    if (head) {
      head.required = false;
      head.setAttribute('aria-required', 'false');
    }
    if (metz) {
      const metzCategory = document.getElementById('we-category')?.value || '';
      const metzRequires = getReceivingMode() === 'metzgerei'
        && isMetzMeatTemperatureCategory(metzCategory);
      metz.required = metzRequires;
      metz.setAttribute('aria-required', metzRequires ? 'true' : 'false');
    }
    updateMetzTemperatureWarnUi();
  } catch (err) {
    console.warn('[CharcuLogic MHD] Temperaturfeld konnte nicht aktualisiert werden:', err);
  }
}

function defaultSchlachtDatumIso() {
  // Lieferung oft am Tag der Schlachtung oder am Folgetag — Default: heute.
  return new Date().toISOString().slice(0, 10);
}

function ensureSchlachtDatumDefaults() {
  const today = defaultSchlachtDatumIso();
  const rindDate = document.getElementById('we-schlachtdatum-rind');
  const poultryDate = document.getElementById('we-schlachtdatum-poultry');
  if (rindDate && !rindDate.value) rindDate.value = today;
  if (poultryDate && !poultryDate.value) poultryDate.value = today;
}

function updateMetzLotPreviewUi() {
  const preview = document.getElementById('we-lot-preview');
  if (!preview) return;
  const category = document.getElementById('we-category')?.value || '';
  if (!isLohnschlachtungRindCategory(category)) {
    preview.hidden = true;
    preview.textContent = '';
    return;
  }
  const ohrmarke = String(document.getElementById('we-ohrmarke')?.value || '').trim();
  const klassifizierung = String(document.getElementById('we-klassifizierung')?.value || '').trim();
  const schlachtDatum = String(document.getElementById('we-schlachtdatum-rind')?.value || '').trim();
  const lot = resolveMetzTraceLot({
    category,
    ohrmarke,
    klassifizierung,
    schlachtDatumIso: schlachtDatum || defaultSchlachtDatumIso(),
  });
  if (!lot) {
    preview.hidden = true;
    preview.textContent = '';
    return;
  }
  preview.hidden = false;
  preview.textContent = ohrmarke
    ? `LOT / Charge: ${lot} (Ohrmarke)`
    : `LOT / Charge (automatisch): ${lot}`;
}

function clearPorkDeliveryTypeSelection() {
  document.querySelectorAll('input[name="we-pork-delivery-type"]').forEach((input) => {
    input.checked = false;
  });
}

function setPorkDeliveryTypeSelection(value = '') {
  clearPorkDeliveryTypeSelection();
  const matched = document.querySelector(
    `input[name="we-pork-delivery-type"][value="${CSS.escape(String(value || ''))}"]`,
  );
  if (matched) matched.checked = true;
}

function updateMetzSlaughterExtraFieldsUi() {
  try {
    const category = document.getElementById('we-category')?.value || '';
    const rindWrap = document.getElementById('we-slaughter-rind-fields');
    const poultryWrap = document.getElementById('we-slaughter-poultry-fields');
    const porkWrap = document.getElementById('we-slaughter-pork-fields');
    const showRind = isLohnschlachtungRindCategory(category);
    const showPoultry = isLohnschlachtungGefluegelCategory(category);
    const showPork = isBioSchweinZukaufCategory(category);
    if (rindWrap) rindWrap.hidden = !showRind;
    if (poultryWrap) poultryWrap.hidden = !showPoultry;
    if (porkWrap) porkWrap.hidden = !showPork;
    ensureSchlachtDatumDefaults();
    if (!showRind) {
      const klassifizierung = document.getElementById('we-klassifizierung');
      const ohrmarke = document.getElementById('we-ohrmarke');
      const weight = document.getElementById('we-schlachtgewicht');
      if (klassifizierung) klassifizierung.value = '';
      if (ohrmarke) ohrmarke.value = '';
      if (weight) weight.value = '';
    }
    if (!showPoultry) {
      const stueck = document.getElementById('we-stueck-kisten');
      if (stueck) stueck.value = '';
    }
    if (!showPork) {
      const lieferschein = document.getElementById('we-lieferschein-nr');
      const gesamtgewicht = document.getElementById('we-gesamtgewicht');
      if (lieferschein) lieferschein.value = '';
      if (gesamtgewicht) gesamtgewicht.value = '';
      clearPorkDeliveryTypeSelection();
    }
    updateMetzLotPreviewUi();
    updateMetzTemperatureLabelUi();
  } catch (err) {
    console.warn('[CharcuLogic MHD] Lohnschlachtungs-Zusatzfelder konnten nicht aktualisiert werden:', err);
  }
}

function updateMetzTemperatureLabelUi() {
  const label = document.getElementById('we-temperature-metz-label');
  if (!label) return;
  const category = document.getElementById('we-category')?.value || '';
  const limit = getHaccpTempLimitForCategory(category);
  label.textContent = `Temperatur (°C) · HACCP ≤ ${limit.toFixed(1).replace('.', ',')} °C`;
}

function updateMetzTemperatureWarnUi() {
  try {
    const { metz } = getReceivingTemperatureInputs();
    const warnEl = document.getElementById('we-temperature-metz-warn');
    if (!metz) return;
    const category = document.getElementById('we-category')?.value || '';
    updateMetzTemperatureLabelUi();
    const applies = isMetzMeatTemperatureCategory(category)
      || isLohnschlachtungRindCategory(category)
      || isLohnschlachtungGefluegelCategory(category)
      || isBioSchweinZukaufCategory(category);
    const tempValue = readTemperatureFromInput(metz);
    const warning = applies && tempValue != null && !Number.isNaN(tempValue)
      ? formatHaccpMeatTempWarning(tempValue, category)
      : '';
    metz.classList.toggle('receiving-temp-input--warn', Boolean(warning));
    if (warnEl) {
      warnEl.hidden = !warning;
      if (warning) warnEl.textContent = warning;
    }
  } catch (err) {
    console.warn('[CharcuLogic MHD] Temperatur-Warnung konnte nicht aktualisiert werden:', err);
  }
}

function updateReceivingQtyFieldUi() {
  try {
    const qtyInput = document.getElementById('we-qty');
    const qtyLabel = document.getElementById('we-qty-label');
    const categoryQuickSelect = document.getElementById('we-category-quick');
    const category = categoryQuickSelect?.value || lastReceivingHeadCategory || '';
    updateKaeseThekeQtyModeVisibility(category);
    const unit = getReceivingQtyUnitFromCategory(category);
    if (!qtyInput) return;

    if (qtyLabel) qtyLabel.textContent = `Menge (${unit})`;
    qtyInput.placeholder = unit === 'kg' ? '0,00' : '1';
    if (unit === 'Stk') {
      qtyInput.min = '1';
      qtyInput.step = '1';
      qtyInput.inputMode = 'numeric';
      return;
    }

    qtyInput.min = '0.01';
    qtyInput.step = '0.01';
    qtyInput.inputMode = 'decimal';
  } catch (err) {
    console.warn('[CharcuLogic MHD] Mengenfeld konnte nicht aktualisiert werden:', err);
  }
}

function normalizeDeliveryHeadForFinalize(head) {
  if (head?.supplier) return head;
  return { ...head, supplier: '' };
}

function readDeliveryItemDraftValues() {
  const barcode = cleanScannedBarcode(document.getElementById('we-ean')?.value || currentDeliveryItemBarcode);
  const manualName = document.getElementById('we-product-manual')?.value.trim() || '';
  const product = document.getElementById('we-product-name')?.value.trim()
    || currentDeliveryItemProduct
    || manualName;
  const herstellerZusatz = document.getElementById('we-hersteller-zusatz')?.value.trim() || '';
  const category = document.getElementById('we-category-quick')?.value || lastReceivingHeadCategory || '';
  const qtyUnit = getReceivingQtyUnitFromCategory(category);
  const qtyValue = parseReceivingQty(document.getElementById('we-qty')?.value, qtyUnit);
  const mhdDate = readGermanDateField(document.getElementById('we-mhd')) || '';
  return { product, barcode, qtyValue, qtyUnit, mhdDate, category, herstellerZusatz };
}

function openDeliveryDraftDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      resolve(null);
      return;
    }
    const request = indexedDB.open(DELIVERY_DRAFT_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DELIVERY_DRAFT_STORE)) {
        db.createObjectStore(DELIVERY_DRAFT_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const PENDING_DELIVERIES_STORAGE_KEY = 'charculogic_pending_deliveries';

async function persistPendingDeliveryFallback({
  head = null,
  items = [],
  photos = [],
  deliveryId = '',
  tenantId = '',
  errorMessage = '',
} = {}) {
  const entry = {
    id: deliveryId || `local_${Date.now().toString(36)}`,
    tenantId: canonicalTenantId(tenantId || resolveMhdTenantId() || ''),
    head: head || readDeliveryHeadValues(),
    items: Array.isArray(items) ? items : [],
    photoCount: Array.isArray(photos) ? photos.length : 0,
    savedAt: new Date().toISOString(),
    errorMessage: String(errorMessage || '').slice(0, 240),
  };
  try {
    const raw = localStorage.getItem(PENDING_DELIVERIES_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    const next = Array.isArray(list) ? list.filter((row) => row?.id !== entry.id) : [];
    next.unshift(entry);
    localStorage.setItem(PENDING_DELIVERIES_STORAGE_KEY, JSON.stringify(next.slice(0, 20)));
  } catch (err) {
    console.warn('[CharcuLogic MHD] pending_deliveries localStorage fehlgeschlagen:', err);
  }
  // Zusätzlich IndexedDB-Entwurf (enthält Fotos) — Rampe verliert keinen Scan.
  await persistDeliveryDraftToIndexedDB();
  return entry;
}

async function persistDeliveryDraftToIndexedDB() {
  try {
    const db = await openDeliveryDraftDb();
    if (!db) return;
    const head = readDeliveryHeadValues();
    const payload = {
      head,
      items: currentDeliveryItems,
      photos: currentDeliveryPhotos,
      deliveryId: activeFinalizeDeliveryId || activeEditingDraftId || '',
      savedAt: new Date().toISOString(),
    };
    await new Promise((resolve, reject) => {
      const tx = db.transaction(DELIVERY_DRAFT_STORE, 'readwrite');
      tx.objectStore(DELIVERY_DRAFT_STORE).put(payload, DELIVERY_DRAFT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    console.info(
      `[CharcuLogic MHD] ${currentDeliveryItems.length} Lieferposten lokal in IndexedDB ${DELIVERY_DRAFT_DB_NAME}/${DELIVERY_DRAFT_STORE}/${DELIVERY_DRAFT_KEY}`,
    );
    db.close();
  } catch (err) {
    console.warn('[CharcuLogic MHD] Lieferungs-Entwurf konnte nicht in IndexedDB gespeichert werden:', err);
  }
}

async function loadDeliveryDraftFromIndexedDB() {
  try {
    const db = await openDeliveryDraftDb();
    if (!db) return;
    const payload = await new Promise((resolve, reject) => {
      const tx = db.transaction(DELIVERY_DRAFT_STORE, 'readonly');
      const req = tx.objectStore(DELIVERY_DRAFT_STORE).get(DELIVERY_DRAFT_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!payload) return;
    const restoredCount = Array.isArray(payload.items) ? payload.items.length : 0;
    if (Array.isArray(payload.items)) currentDeliveryItems = payload.items;
    if (Array.isArray(payload.photos)) currentDeliveryPhotos = payload.photos;
    if (!activeEditingDraftId && payload.deliveryId) {
      activeFinalizeDeliveryId = String(payload.deliveryId || '').trim() || null;
    }
    if (payload.head) {
      const categoryEl = document.getElementById('we-category');
      const categoryQuickEl = document.getElementById('we-category-quick');
      if (payload.head.supplier) applySupplierToForm(payload.head.supplier);
      if (categoryEl && payload.head.warenKategorieMetzgerei) {
        categoryEl.value = normalizeMetzReceivingCategory(payload.head.warenKategorieMetzgerei);
      }
      if (categoryQuickEl && payload.head.warenKategorie) categoryQuickEl.value = payload.head.warenKategorie;
      const ohrmarkeRestore = document.getElementById('we-ohrmarke');
      const weightRestore = document.getElementById('we-schlachtgewicht');
      const klassifizierungRestore = document.getElementById('we-klassifizierung');
      const rindDateRestore = document.getElementById('we-schlachtdatum-rind');
      const poultryDateRestore = document.getElementById('we-schlachtdatum-poultry');
      const stueckRestore = document.getElementById('we-stueck-kisten');
      if (klassifizierungRestore && payload.head.klassifizierung != null) {
        klassifizierungRestore.value = String(payload.head.klassifizierung || '');
      }
      if (ohrmarkeRestore && payload.head.ohrmarke != null) {
        ohrmarkeRestore.value = String(payload.head.ohrmarke || '');
      }
      if (weightRestore && payload.head.schlachtgewichtKg != null) {
        weightRestore.value = String(payload.head.schlachtgewichtKg);
      }
      if (payload.head.schlachtDatum) {
        if (rindDateRestore) rindDateRestore.value = String(payload.head.schlachtDatum);
        if (poultryDateRestore) poultryDateRestore.value = String(payload.head.schlachtDatum);
      }
      if (stueckRestore && payload.head.stueckKisten != null) {
        stueckRestore.value = String(payload.head.stueckKisten || '');
      }
      const lieferscheinRestore = document.getElementById('we-lieferschein-nr');
      const gesamtgewichtRestore = document.getElementById('we-gesamtgewicht');
      if (lieferscheinRestore && payload.head.lieferscheinNr != null) {
        lieferscheinRestore.value = String(payload.head.lieferscheinNr || '');
      }
      if (gesamtgewichtRestore && payload.head.gesamtgewichtKg != null) {
        gesamtgewichtRestore.value = String(payload.head.gesamtgewichtKg);
      }
      if (payload.head.lieferungsArt) {
        setPorkDeliveryTypeSelection(payload.head.lieferungsArt);
      }
      updateMetzSlaughterExtraFieldsUi();
      updateMetzTemperatureWarnUi();
      if (payload.head.temperatur != null && !Number.isNaN(payload.head.temperatur)) {
        setReceivingTemperatureValue(payload.head.temperatur);
      } else {
        setReceivingTemperatureValue('');
      }
      updateReceivingTemperatureFieldUi();
    }
    renderDeliveryPhotoPreviews();
    renderDeliveryItemsTable();
    if (restoredCount > 0) {
      releaseReceivingActionButtons();
      console.info(
        `[CharcuLogic MHD] ${restoredCount} Lieferposten aus IndexedDB ${DELIVERY_DRAFT_DB_NAME}/${DELIVERY_DRAFT_STORE}/${DELIVERY_DRAFT_KEY} wiederhergestellt`,
      );
      window.showToast?.(`${restoredCount} Posten aus lokalem Entwurf wiederhergestellt.`, 'info');
    } else {
      updateReceivingSaveButtonState();
    }
  } catch (err) {
    console.warn('[CharcuLogic MHD] Lieferungs-Entwurf konnte nicht aus IndexedDB geladen werden:', err);
  }
}

async function clearDeliveryDraftFromIndexedDB() {
  try {
    const db = await openDeliveryDraftDb();
    if (!db) return;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(DELIVERY_DRAFT_STORE, 'readwrite');
      tx.objectStore(DELIVERY_DRAFT_STORE).delete(DELIVERY_DRAFT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[CharcuLogic MHD] Lieferungs-Entwurf konnte nicht aus IndexedDB gelöscht werden:', err);
  }
}

async function compressImageFileToDataUrl(file, maxWidth = 1200, quality = 0.72) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return dataUrl;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxWidth / (img.width || maxWidth));
      const width = Math.max(1, Math.round((img.width || maxWidth) * scale));
      const height = Math.max(1, Math.round((img.height || maxWidth) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function renderDeliveryPhotoPreviews() {
  const container = document.getElementById('we-photo-previews');
  if (!container) return;
  if (!currentDeliveryPhotos.length) {
    container.innerHTML = '';
    return;
  }
  container.innerHTML = currentDeliveryPhotos.map((photo) => {
    const isPdf = isPdfMimeType(photo.mimeType) || String(photo.dataUrl || '').startsWith('data:application/pdf');
    if (isPdf) {
      return `
    <div class="we-photo-thumb we-photo-thumb--pdf" data-photo-id="${escapeHtml(photo.id)}">
      <span class="we-photo-pdf-badge">PDF</span>
      <span class="we-photo-pdf-name">${escapeHtml(photo.name || 'Lieferschein.pdf')}</span>
      <button type="button" class="we-photo-thumb-remove" data-photo-remove="${escapeHtml(photo.id)}" aria-label="Datei entfernen">×</button>
    </div>`;
    }
    return `
    <div class="we-photo-thumb" data-photo-id="${escapeHtml(photo.id)}">
      <img src="${photo.dataUrl}" alt="Lieferschein">
      <button type="button" class="we-photo-thumb-remove" data-photo-remove="${escapeHtml(photo.id)}" aria-label="Foto entfernen">×</button>
    </div>`;
  }).join('');
}

function renderDeliveryItemsTable() {
  const table = document.getElementById('we-current-items-table');
  const countEl = document.getElementById('receiving-item-count');
  if (countEl) countEl.textContent = String(currentDeliveryItems.length);
  if (!table) return;
  if (!currentDeliveryItems.length) {
    table.innerHTML = '<div class="we-items-table-empty">Noch keine Posten in dieser Lieferung.</div>';
    return;
  }
  const lifoItems = sortDeliveryItemsLifo(currentDeliveryItems);
  table.innerHTML = lifoItems.map((item) => buildReceivingItemCardHtml(item)).join('');
  const newest = table.querySelector('.we-item-card');
  if (newest) {
    newest.classList.add('we-item-card--newest');
    newest.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function formatMhdLabel(mhdDate) {
  if (!mhdDate) return '–';
  const parsed = new Date(`${mhdDate}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? mhdDate : parsed.toLocaleDateString('de-DE');
}

function clearDeliveryItemFields() {
  currentDeliveryItemBarcode = '';
  currentDeliveryItemProduct = '';
  const eanEl = document.getElementById('we-ean');
  const productNameEl = document.getElementById('we-product-name');
  const herstellerEl = document.getElementById('we-hersteller-zusatz');
  const manualEl = document.getElementById('we-product-manual');
  const qtyEl = document.getElementById('we-qty');
  const mhdEl = document.getElementById('we-mhd');
  const manualWrap = document.getElementById('we-product-manual-wrap');
  if (eanEl) eanEl.value = '';
  if (productNameEl) productNameEl.value = '';
  if (herstellerEl) herstellerEl.value = '';
  if (manualEl) manualEl.value = '';
  if (qtyEl) qtyEl.value = '';
  if (mhdEl) setGermanDateField(mhdEl, '');
  manualWrap?.classList.remove('is-manual-open');
  applyLastReceivingHeadCategory();
  updateDeliveryItemProductUi();
  eanEl?.focus();
}

function notifyReceivingValidation(title, message, { focusId = '' } = {}) {
  mhdState.showHUD(title, message, '!');
  window.showToast?.(message || title, 'warning');
  if (focusId) document.getElementById(focusId)?.focus();
}

async function ensureReceivingActorOrWarn() {
  const actor = await resolveInventoryActorForScan();
  if (actor) return actor;
  const softLockName = String(window.readActiveEmployee?.() || getActiveEmployee() || '').trim();
  if (softLockName && !isAnonymousTeamEmployeeName(softLockName)) {
    setActiveEmployee(softLockName);
    return softLockName;
  }
  if (typeof window.ensureSoftLockEmployeeSelected === 'function') {
    const picked = await window.ensureSoftLockEmployeeSelected();
    if (picked && !isAnonymousTeamEmployeeName(picked)) {
      setActiveEmployee(picked);
      return picked;
    }
  } else if (typeof window.openEmployeePickerModal === 'function') {
    const picked = await window.openEmployeePickerModal({ mandatory: true });
    if (picked && !isAnonymousTeamEmployeeName(picked)) {
      setActiveEmployee(picked);
      return picked;
    }
  }
  notifyReceivingValidation(
    'Profil fehlt',
    'Bitte zuerst unter „Wer arbeitet gerade?“ einen Namen wählen.',
  );
  return '';
}

async function addDeliveryItem() {
  const actor = await ensureReceivingActorOrWarn();
  if (!actor) return;
  recordInventoryProfileActivity();
  const { product, barcode, qtyValue, qtyUnit, mhdDate, category, herstellerZusatz } = readDeliveryItemDraftValues();
  if (!barcode) {
    notifyReceivingValidation('EAN fehlt', 'Bitte Barcode scannen oder EAN eintippen.', { focusId: 'we-ean' });
    return;
  }
  if (!category) {
    notifyReceivingValidation('Kategorie fehlt', 'Bitte zuerst eine Kategorie wählen.', { focusId: 'we-category-quick' });
    return;
  }
  rememberReceivingHeadCategory(category);
  if (!product || !mhdDate) {
    if (!product) {
      if (!document.getElementById('we-product-manual-wrap')?.classList.contains('is-manual-open')) {
        openReceivingManualCreateForm();
      }
    }
    notifyReceivingValidation(
      'Angaben fehlen',
      'Bitte Artikelname und Mindesthaltbarkeit angeben.',
      { focusId: product ? 'we-mhd' : 'we-product-name' },
    );
    if (!product) {
      document.getElementById('we-product-name')?.focus()
        || document.getElementById('we-product-manual')?.focus();
    }
    return;
  }
  if (!Number.isFinite(qtyValue) || qtyValue <= 0) {
    notifyReceivingValidation(
      'Menge ungültig',
      `Bitte eine Menge in ${qtyUnit} größer 0 eingeben.`,
      { focusId: 'we-qty' },
    );
    return;
  }

  const itemId = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `item_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  // LIFO: neuer Posten sofort an Position 1 (kein Scrollen nach unten).
  currentDeliveryItems.unshift({
    id: itemId,
    product,
    barcode,
    brand: herstellerZusatz,
    marke: herstellerZusatz,
    herstellerZusatz,
    qtyValue: qtyUnit === 'Stk' ? Math.max(1, Math.round(qtyValue)) : Math.round(qtyValue * 100) / 100,
    qtyUnit,
    // Legacy-Feld fuer bestehende Auswertungen weiter mitschreiben.
    qtyKg: qtyUnit === 'Stk' ? Math.max(1, Math.round(qtyValue)) : Math.round(qtyValue * 100) / 100,
    mhdDate,
    warenKategorie: category,
    category,
    addedAt: Date.now(),
  });

  // Sofort in Stammdaten lernen — nicht erst beim Lieferabschluss.
  // Sonst bleibt dieselbe EAN in derselben Lieferung (und auf anderen Geräten) „unbekannt“.
  saveProductMaster({
    barcode,
    ean: barcode,
    name: product,
    brand: herstellerZusatz,
    kategorie: category,
    category,
  });
  rememberCategoryForBarcode(
    { name: product, brand: herstellerZusatz, produkt: product },
    barcode,
    mapWarenKategorieToMhdKategorie(category) || category,
  );

  clearDeliveryItemFields();
  renderDeliveryItemsTable();
  updateReceivingSaveButtonState();
  persistDeliveryDraftToIndexedDB();
  mhdState.playFeedbackSound?.('success');
  mhdState.playClickSound(1200, 0.05, 0.12);
  window.showToast?.('Posten zur Lieferung hinzugefügt.', 'success');
}

function bumpCurrentDeliveryItemQuantity(itemId, delta) {
  const item = currentDeliveryItems.find((row) => row.id === itemId);
  if (!item) return false;
  const current = Number(item.qtyValue ?? item.qtyKg ?? 1);
  const step = Number(delta);
  if (!Number.isFinite(current) || !Number.isFinite(step) || step === 0) return false;
  const next = current + step;
  if (next < 1) {
    window.showToast?.('Menge bleibt mindestens 1 – Posten ggf. über ✕ entfernen.', 'warning');
    return false;
  }
  return adjustCurrentDeliveryItemQuantity(itemId, next);
}

function touchReceivingAutoScan(item, barcode = item?.barcode) {
  if (!item?.id) return;
  lastReceivingAutoScan = {
    barcode: cleanScannedBarcode(barcode || item.barcode || ''),
    itemId: item.id,
    at: Date.now(),
  };
}

function pulseReceivingScanFeedback({ vibrateMs = 50, merged = false } = {}) {
  try {
    navigator.vibrate?.(vibrateMs);
  } catch {
    /* ignore */
  }
  if (merged) {
    mhdState.playClickSound?.(1500, 0.05, 0.12);
  } else {
    mhdState.playFeedbackSound?.('success');
    mhdState.playClickSound?.(1300, 0.06, 0.14);
  }
}

function isScannerQuickAdjustOpen() {
  const bar = document.getElementById('scanner-quick-adjust');
  return Boolean(bar && !bar.hidden && bar.dataset.itemId);
}

function syncScannerQuickAdjustUi(item, { resetMhdInput = false } = {}) {
  const bar = document.getElementById('scanner-quick-adjust');
  if (!bar || !item) return;
  const productEl = document.getElementById('scanner-qa-product');
  const qtyEl = document.getElementById('scanner-qa-qty');
  const input = document.getElementById('scanner-qa-mhd-input');
  const qtyValue = item.qtyValue ?? item.qtyKg ?? 1;
  const qtyUnit = item.qtyUnit || 'Stk';
  if (productEl) productEl.textContent = String(item.product || 'Artikel');
  if (qtyEl) {
    qtyEl.textContent = qtyUnit === 'Stk'
      ? `Menge: ${qtyValue}`
      : `Menge: ${qtyValue} ${qtyUnit}`;
  }
  if (input) {
    const hasMhd = hasReceivingItemMhd(item);
    if (resetMhdInput || !hasMhd) {
      input.value = '';
      delete input.dataset.isoValue;
    } else {
      setGermanDateField(input, item.mhdDate);
    }
    input.classList.toggle('is-empty', !String(input.value || '').trim());
    input.classList.toggle('is-missing', !hasMhd);
  }
  bar.dataset.itemId = item.id;
  bar.classList.toggle('has-mhd-missing', !hasReceivingItemMhd(item));
}

function showScannerQuickAdjust(item) {
  const bar = document.getElementById('scanner-quick-adjust');
  const overlay = document.getElementById('scanner-overlay');
  if (!bar || !item?.id) return;
  if (!mhdState.isScannerOverlayOpen?.()) {
    hideScannerQuickAdjust({ resumeListening: false });
    return;
  }
  // MHD-Eingabe immer leer starten – kein Vorschlag aus Stammdaten.
  syncScannerQuickAdjustUi(item, { resetMhdInput: !hasReceivingItemMhd(item) });
  const input = document.getElementById('scanner-qa-mhd-input');
  if (!hasReceivingItemMhd(item) && input) {
    input.value = '';
    delete input.dataset.isoValue;
    input.classList.add('is-empty', 'is-missing');
  }
  bar.hidden = false;
  overlay?.classList.add('has-quick-adjust');
  bindScannerQuickAdjustOnce();
  setScannerStatus('Menge prüfen, MHD von der Verpackung eintippen, dann „Fertig“.');
  if (!hasReceivingItemMhd(item)) {
    window.setTimeout?.(() => input?.focus(), 80);
  }
}

function hideScannerQuickAdjust({ resumeListening = false } = {}) {
  const bar = document.getElementById('scanner-quick-adjust');
  const overlay = document.getElementById('scanner-overlay');
  if (bar) {
    bar.hidden = true;
    delete bar.dataset.itemId;
    bar.classList.remove('has-mhd-missing');
  }
  const input = document.getElementById('scanner-qa-mhd-input');
  if (input) {
    input.value = '';
    delete input.dataset.isoValue;
    input.classList.add('is-empty');
    input.classList.remove('is-missing');
  }
  overlay?.classList.remove('has-quick-adjust');
  if (resumeListening && mhdState.isScannerOverlayOpen?.()) {
    mhdState.resumeScannerListening?.(400);
    setScannerStatus('Bereit für den nächsten Scan.');
  }
}

function getScannerQuickAdjustItem() {
  const itemId = document.getElementById('scanner-quick-adjust')?.dataset?.itemId;
  if (!itemId) return null;
  return currentDeliveryItems.find((row) => row.id === itemId) || null;
}

function applyScannerQuickAdjustQtyDelta(delta) {
  const item = getScannerQuickAdjustItem();
  if (!item) return;
  if (!bumpCurrentDeliveryItemQuantity(item.id, delta)) return;
  const updated = currentDeliveryItems.find((row) => row.id === item.id);
  touchReceivingAutoScan(updated || item);
  syncScannerQuickAdjustUi(updated || item);
  pulseReceivingScanFeedback({ vibrateMs: 30, merged: true });
}

async function applyScannerQuickAdjustMhdInput({ silent = false } = {}) {
  const item = getScannerQuickAdjustItem();
  const input = document.getElementById('scanner-qa-mhd-input');
  if (!item || !input) return false;
  const iso = parseReceivingQuickMhdInput(input.value) || readGermanDateField(input);
  if (!iso) {
    if (!silent) {
      window.showToast?.('Bitte das MHD von der Verpackung eintippen (TT.MM.JJJJ).', 'warning');
      input.focus();
    }
    input.classList.add('is-missing', 'is-empty');
    return false;
  }
  const allowed = await ensureMhdDatePlausible(iso, {
    barcode: cleanScannedBarcode(item.ean || item.barcode || ''),
    kategorie: item.kategorie || item.category || '',
  });
  if (!allowed) {
    input.focus();
    return false;
  }
  if (!setCurrentDeliveryItemMhd(item.id, iso)) return false;
  const updated = currentDeliveryItems.find((row) => row.id === item.id);
  touchReceivingAutoScan(updated || item);
  syncScannerQuickAdjustUi(updated || item);
  mhdState.playClickSound?.(1000, 0.05, 0.12);
  if (!silent) window.showToast?.('MHD übernommen.', 'success');
  return true;
}

async function confirmScannerQuickAdjust() {
  const item = getScannerQuickAdjustItem();
  if (!item) {
    hideScannerQuickAdjust({ resumeListening: true });
    return;
  }
  // Offene Eingabe zuerst übernehmen.
  if (!hasReceivingItemMhd(item)) {
    const applied = await applyScannerQuickAdjustMhdInput({ silent: true });
    if (!applied) {
      window.showToast?.('Bitte zuerst das MHD von der Verpackung eintippen.', 'warning');
      document.getElementById('scanner-qa-mhd-input')?.focus();
      setScannerStatus('MHD fehlt – von der Verpackung eintippen, dann „Fertig“.');
      return;
    }
  }
  const fresh = currentDeliveryItems.find((row) => row.id === item.id) || item;
  if (!hasReceivingItemMhd(fresh)) {
    window.showToast?.('Bitte zuerst das MHD von der Verpackung eintippen.', 'warning');
    document.getElementById('scanner-qa-mhd-input')?.focus();
    return;
  }
  hideScannerQuickAdjust({ resumeListening: true });
  window.showToast?.(`${fresh.product} fertig – bereit für den nächsten Scan.`, 'success');
  mhdState.playClickSound?.(900, 0.05, 0.12);
}

function bindScannerQuickAdjustOnce() {
  if (scannerQuickAdjustBound) return;
  const bar = document.getElementById('scanner-quick-adjust');
  if (!bar) return;
  scannerQuickAdjustBound = true;
  bar.addEventListener('click', (event) => {
    const actionBtn = event.target.closest('[data-scanner-qa]');
    if (!actionBtn || !bar.contains(actionBtn)) return;
    const action = actionBtn.dataset.scannerQa;
    if (action === 'qty-minus') {
      applyScannerQuickAdjustQtyDelta(-1);
      return;
    }
    if (action === 'qty-plus') {
      applyScannerQuickAdjustQtyDelta(1);
      return;
    }
    if (action === 'qty-plus3') {
      applyScannerQuickAdjustQtyDelta(3);
      return;
    }
    if (action === 'qty-plus5') {
      applyScannerQuickAdjustQtyDelta(5);
      return;
    }
    if (action === 'qty-plus9') {
      applyScannerQuickAdjustQtyDelta(9);
      return;
    }
    if (action === 'done') {
      confirmScannerQuickAdjust();
    }
  });
  const input = document.getElementById('scanner-qa-mhd-input');
  input?.addEventListener('input', () => {
    input.classList.toggle('is-empty', !String(input.value || '').trim());
    input.classList.remove('is-missing');
  });
  input?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      applyScannerQuickAdjustMhdInput();
    }
  });
}

/**
 * Bekannte EAN sofort als oberste Karte einbuchen (optimistisch, lokal).
 * Gleicher Barcode innerhalb von 3s → Menge +1 (kein neuer Datensatz).
 * Unbekannte EANs / fehlende Kategorie → false (Formular-Flow).
 * Kategorie: EAN-Gedächtnis → Keyword-Heuristik → Sticky → Trockenware.
 */
function tryAutoAddScannedDeliveryItem(barcode, { fromScan = false, scanExtras = null } = {}) {
  const code = cleanScannedBarcode(barcode);
  if (!code) return false;
  const info = lookupScannedProduct(code);
  if (!info?.name) return false;
  const extras = resolveScanExtras(barcode, scanExtras);

  // Während der Bearbeitung bleibt der aktuelle Artikel aktiv, bis „Fertig“ getippt wird.
  // Gleicher Barcode darf die Menge weiter erhöhen; ein anderer Artikel erst danach.
  if (
    fromScan
    && isScannerQuickAdjustOpen()
    && lastReceivingAutoScan?.barcode
    && lastReceivingAutoScan.barcode !== code
  ) {
    window.showToast?.(
      'Bitte zuerst „Fertig“ tippen – danach den nächsten Artikel scannen.',
      'info',
    );
    setScannerStatus('Zuerst „Fertig“ tippen, dann weiter scannen.');
    return true;
  }

  if (shouldMergeDuplicateReceivingScan(lastReceivingAutoScan, code, Date.now(), RECEIVING_DUPLICATE_SCAN_MS)) {
    const existing = currentDeliveryItems.find((row) => row.id === lastReceivingAutoScan.itemId)
      || currentDeliveryItems.find((row) => cleanScannedBarcode(row.barcode) === code);
    if (existing && bumpCurrentDeliveryItemQuantity(existing.id, 1)) {
      const updated = currentDeliveryItems.find((row) => row.id === existing.id) || existing;
      touchReceivingAutoScan(updated, code);
      renderReceivingStatus({ lastScan: code, status: `Menge ${updated.qtyValue ?? updated.qtyKg}` });
      pulseReceivingScanFeedback({ vibrateMs: 50, merged: true });
      if (fromScan && mhdState.isScannerOverlayOpen?.()) {
        showScannerQuickAdjust(updated);
      }
      window.showToast?.(
        `${updated.product}: Menge jetzt ${updated.qtyValue ?? updated.qtyKg}.`,
        'success',
      );
      return true;
    }
  }

  const productName = String(info.name).trim();
  const { category: smartCategory } = resolveCategoryForReceivingScan(productName, info.category || '');
  const category = applyResolvedCategoryToReceivingForm(smartCategory) || smartCategory;
  if (!category) {
    if (fromScan) {
      window.showToast?.('Bitte zuerst eine Kategorie wählen – dann scannen wir weiter.', 'warning');
    }
    return false;
  }

  rememberReceivingHeadCategory(category);
  const qtyUnit = getReceivingQtyUnitFromCategory(category);
  const packageSize = info.isVpe && Number(info.packageSize) > 1
    ? Math.max(1, Number(info.packageSize))
    : 1;
  const qtyValue = qtyUnit === 'Stk'
    ? Math.max(1, Math.round(packageSize))
    : Math.round(packageSize * 100) / 100;
  // Kein geratenes Stammdaten-MHD. Ausnahme: MHD steckt im GS1-Kartonbarcode (AI 15/17).
  const gs1Mhd = extras?.bestBeforeIso || extras?.expiryIso || '';
  const mhdDate = gs1Mhd || RECEIVING_SCAN_MHD_EMPTY;
  const mhdQuelle = gs1Mhd ? 'gs1-barcode' : 'manual-packaging';

  const herstellerZusatz = String(info.brand || '').trim();
  const itemId = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `item_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const newItem = {
    id: itemId,
    product: productName,
    barcode: code,
    brand: herstellerZusatz,
    marke: herstellerZusatz,
    herstellerZusatz,
    qtyValue,
    qtyUnit,
    qtyKg: qtyValue,
    mhdDate,
    warenKategorie: category,
    category,
    addedAt: Date.now(),
    mhdQuelle,
    ...(extras?.lot ? { lot: extras.lot, charge: extras.lot } : {}),
  };
  currentDeliveryItems.unshift(newItem);
  touchReceivingAutoScan(newItem, code);

  currentDeliveryItemBarcode = '';
  currentDeliveryItemProduct = '';
  const eanEl = document.getElementById('we-ean');
  const productNameEl = document.getElementById('we-product-name');
  const herstellerEl = document.getElementById('we-hersteller-zusatz');
  const qtyEl = document.getElementById('we-qty');
  const mhdEl = document.getElementById('we-mhd');
  if (eanEl) eanEl.value = '';
  if (productNameEl) productNameEl.value = '';
  if (herstellerEl) herstellerEl.value = '';
  if (qtyEl) qtyEl.value = '';
  if (mhdEl) setGermanDateField(mhdEl, '');
  applyLastReceivingHeadCategory();
  updateDeliveryItemProductUi();

  renderDeliveryItemsTable();
  updateReceivingSaveButtonState();
  persistDeliveryDraftToIndexedDB();
  renderReceivingStatus({ lastScan: code, status: 'Posten erfasst' });
  pulseReceivingScanFeedback({ vibrateMs: 40, merged: false });
  if (fromScan && mhdState.isScannerOverlayOpen?.()) {
    showScannerQuickAdjust(newItem);
  }
  const qtyHint = qtyUnit === 'Stk' ? `${qtyValue} Stk` : `${qtyValue} ${qtyUnit}`;
  window.showToast?.(
    gs1Mhd
      ? `${info.name}: ${qtyHint} – MHD ${formatIsoToGerman(gs1Mhd)} aus dem Karton-Barcode.`
      : `${info.name}: ${qtyHint} – bitte MHD von der Verpackung eintippen.`,
    'success',
  );
  return true;
}

function formatReceivingMhdLabelSafe(mhdDate) {
  try {
    return formatMhdLabel(mhdDate);
  } catch {
    return String(mhdDate || '–');
  }
}

function removeDeliveryItem(itemId) {
  currentDeliveryItems = currentDeliveryItems.filter((item) => item.id !== itemId);
  renderDeliveryItemsTable();
  updateReceivingSaveButtonState();
  persistDeliveryDraftToIndexedDB();
}

function removeDeliveryPhoto(photoId) {
  currentDeliveryPhotos = currentDeliveryPhotos.filter((photo) => photo.id !== photoId);
  renderDeliveryPhotoPreviews();
  updateReceivingSaveButtonState();
  persistDeliveryDraftToIndexedDB();
}

async function handleDeliveryPhotoSelection(fileList) {
  const rawFiles = Array.from(fileList || []);
  if (!rawFiles.length) return;

  const statusEl = document.getElementById('we-photo-upload-status');
  const statusText = document.getElementById('we-photo-upload-status-text');
  const photoBtn = document.getElementById('we-photo-btn');
  const accepted = [];
  for (const file of rawFiles) {
    const check = validateDeliveryUploadFile(file);
    if (!check.ok) {
      window.showToast?.(check.message, 'warning');
      continue;
    }
    accepted.push({ file, mimeType: check.mimeType });
  }
  if (!accepted.length) return;

  statusEl?.classList.remove('hidden');
  if (statusText) statusText.textContent = 'Lieferschein wird geladen…';
  if (photoBtn) photoBtn.disabled = true;

  let added = 0;
  try {
    for (const { file, mimeType } of accepted) {
      try {
        const dataUrl = await compressImageFileToDataUrl(file);
        const photoId = typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `photo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        currentDeliveryPhotos.push({
          id: photoId,
          name: file.name || (isPdfMimeType(mimeType) ? 'lieferschein.pdf' : 'lieferschein.jpg'),
          mimeType,
          dataUrl,
        });
        added += 1;
      } catch (err) {
        console.warn('[CharcuLogic MHD] Lieferschein-Datei konnte nicht verarbeitet werden:', err);
        window.showToast?.('Eine Datei konnte nicht geladen werden. Bitte erneut versuchen.', 'error');
      }
    }
  } finally {
    statusEl?.classList.add('hidden');
    if (photoBtn) photoBtn.disabled = false;
  }

  if (!added) return;

  renderDeliveryPhotoPreviews();
  updateReceivingSaveButtonState();
  persistDeliveryDraftToIndexedDB();
  window.showToast?.(
    added === 1 ? 'Lieferschein hinzugefügt.' : `${added} Lieferscheine hinzugefügt.`,
    'success',
  );
}

function buildMhdRecordFromDeliveryItem(item, head, deliveryId, recordStatus, meisterOverrideReason) {
  const erfassungsDatum = new Date().toISOString();
  const itemWarenKategorie = String(item.warenKategorie || item.category || head.warenKategorie || '').trim();
  const mhdKategorie = mapWarenKategorieToMhdKategorie(itemWarenKategorie);
  const barcode = cleanScannedBarcode(item.barcode)
    || `delivery_${deliveryId}_${item.id}`.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 48);
  const mhdTime = new Date(`${item.mhdDate}T00:00:00`);
  const todayTime = new Date();
  todayTime.setHours(0, 0, 0, 0);
  const tage = Number.isNaN(mhdTime.getTime())
    ? null
    : Math.ceil((mhdTime.getTime() - todayTime.getTime()) / 86400000);
  const qtyUnit = item.qtyUnit || getReceivingQtyUnitFromCategory(itemWarenKategorie);
  const qtyValueRaw = Number(item.qtyValue ?? item.qtyKg ?? 0);
  const qtyValue = qtyUnit === 'Stk'
    ? Math.max(1, Math.round(qtyValueRaw))
    : Math.round(qtyValueRaw * 100) / 100;
  const qtyInt = qtyUnit === 'Stk' ? qtyValue : Math.max(1, Math.round(qtyValue));
  const postenId = buildMhdBatchDocId(barcode, item.mhdDate);
  const existingBatch = findExistingMhdBatch(barcode, item.mhdDate);
  const manufacturer = String(item.brand || item.herstellerZusatz || item.marke || '').trim();
  const merged = mergeMhdQuantityForDelivery(existingBatch, {
    qty: qtyInt,
    menge: qtyValue,
  }, deliveryId);
  const mergedQty = merged.qty;
  const mergedMenge = merged.menge;

  const record = sanitizeMhdProductRecord({
    id: postenId,
    postenId,
    ean: barcode,
    barcode,
    scanBarcode: barcode,
    produkt: item.product,
    name: item.product,
    marke: manufacturer,
    brand: manufacturer,
    lieferant: head.supplier,
    mhd: item.mhdDate,
    mhdDate: item.mhdDate,
    mhdText: Number.isFinite(tage) ? `${tage} Resttage` : 'Wareneingang',
    mhdTimestamp: Number.isNaN(mhdTime.getTime()) ? null : mhdTime,
    date: mhdDateToDisplay(item.mhdDate),
    tage,
    resttage: tage,
    status: recordStatus,
    qty: mergedQty,
    menge: mergedMenge,
    eingangMenge: mergedMenge,
    mengeEinheit: qtyUnit,
    einheit: qtyUnit,
    warenKategorie: itemWarenKategorie || head.warenKategorie,
    kategorie: mhdKategorie,
    lieferungId: deliveryId,
    soldOut: false,
    source: 'wareneingang-app',
    postentyp: 'wareneingang',
    wareneingangAt: erfassungsDatum,
    erfassungsDatum,
    scannedBy: getActiveEmployee() || getAuditActorName(),
    employeeName: getActiveEmployee() || getAuditActorName(),
    tenantId: resolveMhdTenantId() || mhdState.tenantId,
    updatedAt: serverTimestampFallback(),
    ...buildHiddenAuditFields({ isCreate: true }),
  });

  if (head.temperatur != null && !Number.isNaN(head.temperatur)) {
    record.temperatur = head.temperatur;
  }
  const headLot = String(head.lot || head.chargenNummer || '').trim();
  if (headLot) {
    record.lot = headLot;
    record.chargenNummer = headLot;
  }
  if (meisterOverrideReason) {
    record.meisterOverrideReason = meisterOverrideReason;
  }
  if (!record.tenantId) {
    delete record.tenantId;
  }
  record._mhdWriteOp = existingBatch ? 'update' : 'set';
  record._qtyFrom = existingBatch ? Number(existingBatch.qty ?? existingBatch.menge ?? 0) : 0;
  record._mhdAlreadyWrittenForDelivery = merged.alreadyWrittenForDelivery === true;
  return record;
}

function mapDeliveryDraftDoc(doc) {
  const data = doc.data() || {};
  return {
    id: doc.id,
    ...data,
  };
}

function formatDraftTimestamp(iso) {
  if (!iso) return '–';
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString('de-DE');
}

function clearActiveDraftEditing() {
  activeEditingDraftId = null;
  const banner = document.getElementById('we-editing-draft-banner');
  const saveBtn = document.getElementById('we-save-delivery-btn');
  if (banner) {
    banner.textContent = '';
    banner.classList.add('hidden');
  }
  if (saveBtn) saveBtn.textContent = DEFAULT_FINALIZE_LABEL;
}

function updateDraftEditingBanner() {
  const banner = document.getElementById('we-editing-draft-banner');
  if (!banner) return;
  if (!activeEditingDraftId) {
    banner.classList.add('hidden');
    banner.textContent = '';
    return;
  }
  const draft = pendingDeliveryDrafts.find((entry) => entry.id === activeEditingDraftId);
  banner.textContent = draft
    ? `Büro-Modus: Entwurf von ${draft.lieferant} wird nachbearbeitet.`
    : 'Büro-Modus: Entwurf wird nachbearbeitet.';
  banner.classList.remove('hidden');
}

async function applyDeliveryTemperatureGuard(head) {
  const mode = head.receivingMode || getReceivingMode();
  const categoryForTemp = head.warenKategorieMetzgerei || '';
  const requiresTemperature = isStrictHaccpTemperatureRequired({
    mode,
    warenKategorie: head.warenKategorie,
    warenKategorieMetzgerei: categoryForTemp,
  });
  if (requiresTemperature && (head.temperatur === null || Number.isNaN(head.temperatur))) {
    mhdState.showHUD(
      'Temperatur fehlt',
      'Bei Lohnschlachtung und Bio-Schwein Zukauf brauchen wir die Liefertemperatur.',
      '!',
    );
    setReceivingMode('metzgerei');
    const focusEl = document.getElementById('we-temperature-head')
      || document.getElementById('we-temperature-metz')
      || document.getElementById('we-temperature');
    focusEl?.focus();
    return null;
  }

  let mhdItemStatus = 'aktiv';
  let meisterOverrideReason = '';
  const tempLimit = getHaccpTempLimitForCategory(categoryForTemp || head.warenKategorie);

  if (requiresTemperature && head.temperatur > tempLimit) {
    const override = await showMeisterOverrideModal(head.temperatur, { limitC: tempLimit });
    if (!override.approved) return null;
    mhdItemStatus = 'APPROVED_WITH_OVERRIDE';
    meisterOverrideReason = override.reason;
  }

  return { mhdItemStatus, meisterOverrideReason };
}

function buildDeliveryBundlePayload(head, {
  deliveryId,
  erfassungsDatum,
  status,
  meisterOverrideReason = '',
  includeItems = true,
}) {
  const rawMetzCategory = String(head.warenKategorieMetzgerei || '').trim();
  const metzCategory = rawMetzCategory
    ? normalizeMetzReceivingCategory(rawMetzCategory)
    : '';
  const bundle = {
    id: deliveryId,
    lieferant: head.supplier,
    warenKategorie: head.warenKategorie || metzCategory,
    warenKategorieMetzgerei: metzCategory,
    temperatur: head.temperatur,
    erfassungsDatum,
    status,
    fotos: currentDeliveryPhotos.map((photo) => photo.dataUrl),
    items: includeItems
      ? currentDeliveryItems.map((item) => ({
        id: item.id,
        product: item.product,
        brand: item.brand || item.herstellerZusatz || item.marke || '',
        marke: item.marke || item.brand || item.herstellerZusatz || '',
        herstellerZusatz: item.herstellerZusatz || item.brand || item.marke || '',
        qtyValue: item.qtyValue ?? item.qtyKg,
        qtyUnit: item.qtyUnit || getReceivingQtyUnitFromCategory(head.warenKategorie),
        qtyKg: item.qtyKg,
        mhdDate: item.mhdDate,
      }))
      : [],
    itemCount: includeItems ? currentDeliveryItems.length : 0,
    source: 'wareneingang-lieferung',
    scannedBy: getActiveEmployee() || getAuditActorName(),
    employeeName: getActiveEmployee() || getAuditActorName(),
    tenantId: resolveMhdTenantId() || mhdState.tenantId,
    updatedAt: serverTimestampFallback(),
    ...buildHiddenAuditFields({ isCreate: true }),
  };

  if (meisterOverrideReason) {
    bundle.meisterOverrideReason = meisterOverrideReason;
  }
  if (head.temperatur === null || Number.isNaN(head.temperatur)) {
    delete bundle.temperatur;
  }
  if (isLohnschlachtungRindCategory(metzCategory)) {
    if (head.klassifizierung) bundle.klassifizierung = head.klassifizierung;
    if (head.schlachtDatum) bundle.schlachtDatum = head.schlachtDatum;
    if (head.ohrmarke) bundle.ohrmarke = head.ohrmarke;
    if (head.schlachtgewichtKg != null && Number.isFinite(head.schlachtgewichtKg)) {
      bundle.schlachtgewichtKg = head.schlachtgewichtKg;
    }
  }
  // LOT/Charge: immer mitschreiben, wenn Kopf oder Fallback einen Wert liefert.
  if (!bundle.lot) {
    const lot = head.lot || resolveMetzTraceLot({
      category: metzCategory,
      ohrmarke: head.ohrmarke,
      klassifizierung: head.klassifizierung,
      schlachtDatumIso: head.schlachtDatum,
    });
    if (lot) {
      bundle.lot = lot;
      bundle.chargenNummer = lot;
    }
  }
  if (isLohnschlachtungGefluegelCategory(metzCategory)) {
    if (head.schlachtDatum) bundle.schlachtDatum = head.schlachtDatum;
    if (head.stueckKisten) bundle.stueckKisten = head.stueckKisten;
  }
  if (isBioSchweinZukaufCategory(metzCategory)) {
    if (head.lieferscheinNr) bundle.lieferscheinNr = head.lieferscheinNr;
    if (head.lieferungsArt) bundle.lieferungsArt = head.lieferungsArt;
    if (head.gesamtgewichtKg != null && Number.isFinite(head.gesamtgewichtKg)) {
      bundle.gesamtgewichtKg = head.gesamtgewichtKg;
    }
  }
  if (!bundle.tenantId) {
    delete bundle.tenantId;
  }
  return bundle;
}

function renderOpenDraftsSection() {
  const list = document.getElementById('open-drafts-list');
  if (!list) return;

  if (!pendingDeliveryDrafts.length) {
    list.innerHTML = '<div class="open-drafts-empty">Keine offenen Entwürfe – alles nachgetragen.</div>';
    return;
  }

  list.innerHTML = pendingDeliveryDrafts.map((draft) => {
    const photoCount = Array.isArray(draft.fotos) ? draft.fotos.length : 0;
    return `
      <button type="button" class="open-draft-card" data-draft-id="${escapeHtml(draft.id)}">
        <div class="open-draft-card-title">${escapeHtml(draft.lieferant || 'Unbekannter Lieferant')}</div>
        <div class="open-draft-card-meta">
          ${escapeHtml(draft.warenKategorie || '–')} · ${photoCount} Foto(s) · ${formatDraftTimestamp(draft.erfassungsDatum)}
        </div>
      </button>
    `;
  }).join('');
}

function subscribeToPendingDeliveryDrafts() {
  if (!canStartMhdFirestoreLiveSync()) return;
  if (!mhdState.db || !deliveryCollectionPath()) return;
  if (deliveryDraftsUnsubscribe) {
    deliveryDraftsUnsubscribe();
    deliveryDraftsUnsubscribe = null;
  }

  deliveryDraftsUnsubscribe = mhdState.db
    .collection(deliveryCollectionPath())
    .where('status', '==', DELIVERY_STATUS_DRAFT)
    .onSnapshot(
      (snapshot) => {
        pendingDeliveryDrafts = snapshot.docs
          .map(mapDeliveryDraftDoc)
          .sort((a, b) => String(b.erfassungsDatum || '').localeCompare(String(a.erfassungsDatum || '')));
        renderOpenDraftsSection();
        updateDraftEditingBanner();
      },
      (err) => {
        if (maybeResetOnFirestorePermissionError(err, 'subscribeToPendingDeliveryDrafts')) return;
        console.error('[CharcuLogic MHD] Offene Lieferungs-Entwürfe konnten nicht geladen werden:', err);
      }
    );
}

function loadDraftPhotosFromBundle(fotos = []) {
  currentDeliveryPhotos = (Array.isArray(fotos) ? fotos : []).map((dataUrl, index) => {
    const isPdf = String(dataUrl || '').startsWith('data:application/pdf');
    return {
      id: `draft_photo_${index}_${Date.now().toString(36)}`,
      name: isPdf ? `lieferschein-${index + 1}.pdf` : `lieferschein-${index + 1}.jpg`,
      mimeType: isPdf ? 'application/pdf' : 'image/jpeg',
      dataUrl,
    };
  });
  renderDeliveryPhotoPreviews();
}

function openDraftForEditing(draft) {
  if (!draft?.id) return;

  activeEditingDraftId = draft.id;
  currentDeliveryItems = [];

  const categoryEl = document.getElementById('we-category');
  const categoryQuickEl = document.getElementById('we-category-quick');
  applySupplierToForm(draft.lieferant || '');
  if (categoryEl) {
    categoryEl.value = normalizeMetzReceivingCategory(
      draft.warenKategorieMetzgerei || draft.warenKategorie || METZ_DEFAULT_CATEGORY,
    );
  }
  if (categoryQuickEl) categoryQuickEl.value = draft.warenKategorie || MHD_CANONICAL_CATEGORIES.trockenware;
  const klassifizierungEl = document.getElementById('we-klassifizierung');
  const ohrmarkeEl = document.getElementById('we-ohrmarke');
  const weightEl = document.getElementById('we-schlachtgewicht');
  const rindDateEl = document.getElementById('we-schlachtdatum-rind');
  const poultryDateEl = document.getElementById('we-schlachtdatum-poultry');
  const stueckEl = document.getElementById('we-stueck-kisten');
  if (klassifizierungEl) klassifizierungEl.value = draft.klassifizierung || '';
  if (ohrmarkeEl) ohrmarkeEl.value = draft.ohrmarke || '';
  if (weightEl) {
    weightEl.value = draft.schlachtgewichtKg != null && Number.isFinite(Number(draft.schlachtgewichtKg))
      ? String(draft.schlachtgewichtKg)
      : '';
  }
  if (rindDateEl) {
    rindDateEl.value = draft.schlachtDatum || defaultSchlachtDatumIso();
  }
  if (poultryDateEl) {
    poultryDateEl.value = draft.schlachtDatum || defaultSchlachtDatumIso();
  }
  if (stueckEl) stueckEl.value = draft.stueckKisten || '';
  const lieferscheinEl = document.getElementById('we-lieferschein-nr');
  const gesamtgewichtEl = document.getElementById('we-gesamtgewicht');
  if (lieferscheinEl) lieferscheinEl.value = draft.lieferscheinNr || '';
  if (gesamtgewichtEl) {
    gesamtgewichtEl.value = draft.gesamtgewichtKg != null && Number.isFinite(Number(draft.gesamtgewichtKg))
      ? String(draft.gesamtgewichtKg)
      : '';
  }
  setPorkDeliveryTypeSelection(draft.lieferungsArt || '');
  updateMetzSlaughterExtraFieldsUi();
  if (draft.temperatur != null && !Number.isNaN(draft.temperatur)) {
    setReceivingTemperatureValue(draft.temperatur);
  } else {
    setReceivingTemperatureValue('');
  }
  updateMetzTemperatureWarnUi();
  updateReceivingTemperatureFieldUi();

  loadDraftPhotosFromBundle(draft.fotos);
  renderDeliveryItemsTable();
  updateReceivingSaveButtonState();
  updateDraftEditingBanner();

  const saveBtn = document.getElementById('we-save-delivery-btn');
  if (saveBtn) saveBtn.textContent = DRAFT_FINALIZE_LABEL;

  setReceivingMode('schnell');
  document.getElementById('page-receiving')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  document.querySelector('.receiving-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  window.showToast?.('Entwurf geladen – Posten jetzt anhand der Fotos erfassen.', 'success');
}

function isReceivingMetzgereiEnabled() {
  return window.BRANDING?.modules?.wareneingangMetzgerei !== false;
}

export function applyReceivingMetzgereiVisibility(branding = window.BRANDING || {}) {
  try {
    const enabled = branding?.modules?.wareneingangMetzgerei !== false;
    const switcher = document.querySelector('.receiving-mode-switch');
    const metzTab = document.getElementById('receiving-mode-metzgerei');
    const metzPanel = document.getElementById('receiving-panel-metzgerei');
    const draftBtn = document.getElementById('we-save-draft-btn');
    const openDrafts = document.getElementById('open-drafts-section');
    const desc = document.querySelector('#page-receiving .receiving-card > .learn-mode-desc');

    if (switcher) switcher.hidden = !enabled;
    if (metzTab) {
      metzTab.hidden = !enabled;
      metzTab.style.display = enabled ? '' : 'none';
    }
    if (metzPanel) {
      metzPanel.hidden = true;
      metzPanel.classList.add('hidden');
    }
    if (draftBtn) draftBtn.hidden = !enabled;
    if (openDrafts) openDrafts.hidden = false;
    const photoDrafts = document.getElementById('open-drafts-list');
    if (photoDrafts) photoDrafts.hidden = !enabled;

    if (desc) {
      desc.textContent = enabled
        ? 'Schnellerfassung für Posten im Alltag. Lieferant oben wählen; Metzgerei für Temperatur und Lieferschein-Fotos (morgens als Entwurf, nachmittags Posten nachtragen).'
        : 'Schnellerfassung für Posten: Lieferant wählen, dann Kategorie, Barcode oder EAN, Menge und MHD.';
    }

    setReceivingMode('schnell');
    refreshReceivingTabUiSafe();
  } catch (err) {
    console.warn('[CharcuLogic MHD] Wareneingang-Layout konnte nicht aktualisiert werden:', err);
  }
}

async function saveDeliveryDraft() {
  if (!isReceivingMetzgereiEnabled()) return;

  const draftBtn = document.getElementById('we-save-draft-btn');

  if (activeEditingDraftId) {
    window.showToast?.('Entwurf wird bereits bearbeitet. Bitte zuerst abschließen oder abbrechen.', 'warning');
    return;
  }

  const actor = await ensureReceivingActorOrWarn();
  if (!actor) return;

  if (!currentDeliveryItems.length && !currentDeliveryPhotos.length) {
    notifyReceivingValidation(
      'Nichts zu speichern',
      'Bitte zuerst Posten hinzufügen oder ein Lieferschein-Foto aufnehmen – nichts wurde gespeichert.',
    );
    return;
  }

  const supplier = await ensureDeliverySupplierSelected({ purpose: 'draft' });
  if (!supplier) return;
  await persistSupplierName(supplier, { toastOnCreate: false });

  const head = readDeliveryHeadValues();
  if (!currentDeliveryPhotos.length) {
    await persistDeliveryDraftToIndexedDB();
    if (currentDeliveryItems.length) {
      window.showToast?.(`${currentDeliveryItems.length} Posten bleiben auf diesem Gerät im lokalen Entwurf.`, 'warning');
      mhdState.showHUD('Lokal gesichert', 'Die gescannten Posten liegen auf diesem iPhone, bis die Lieferung abgeschlossen wird.');
      return;
    }
    setReceivingMode('metzgerei');
    notifyReceivingValidation(
      'Foto fehlt',
      'Mindestens ein Lieferschein-Foto ist für den Entwurf Pflicht.',
      { focusId: 'we-photo-btn' },
    );
    return;
  }

  const tempGuard = await applyDeliveryTemperatureGuard(head);
  if (!tempGuard) return;

  const erfassungsDatum = new Date().toISOString();
  const deliveryId = createDeliveryId();
  const deliveryBundle = buildDeliveryBundlePayload(head, {
    deliveryId,
    erfassungsDatum,
    status: DELIVERY_STATUS_DRAFT,
    meisterOverrideReason: tempGuard.meisterOverrideReason,
    includeItems: false,
  });

  const auditedBundle = withSanitizedDeliveryAudit(deliveryBundle, {
    ...deliveryBundle,
    updatedAt: erfassungsDatum,
  });

  try {
    if (draftBtn) {
      draftBtn.disabled = true;
      draftBtn.textContent = 'Speichere Entwurf...';
    }

    const saveResult = await mhdState.writeOrQueueFirestore({
      collectionPath: deliveryCollectionPath(),
      docId: deliveryId,
      op: 'set',
      onlineData: auditedBundle.onlineData,
      queueData: auditedBundle.queueData,
      offlineMessage: 'Lieferungs-Entwurf wird nachträglich synchronisiert.',
    });

    mhdState.playClickSound(1100, 0.06, 0.14);
    resetReceivingForm();
    if (saveResult === 'queued') {
      renderReceivingStatus({ status: 'Entwurf lokal vorgemerkt' });
      window.showToast?.('Entwurf wird automatisch synchronisiert, sobald WLAN verfügbar ist.', 'warning');
      return;
    }
    renderReceivingStatus({ status: 'Entwurf für Büro gesichert' });
    window.showToast?.('Entwurf erfolgreich für das Büro gesichert!', 'success');
  } catch (err) {
    if (maybeResetOnFirestorePermissionError(err, 'saveDeliveryDraft')) return;
    console.error('[CharcuLogic MHD] Lieferungs-Entwurf speichern fehlgeschlagen:', err);
    mhdState.showHUD('Fehler', 'Entwurf konnte nicht gespeichert werden.', '!');
    window.showToast?.('Entwurf konnte nicht gespeichert werden.', 'error');
  } finally {
    releaseReceivingActionButtons();
  }
}

function resetReceivingForm() {
  currentDeliveryItems = [];
  currentDeliveryPhotos = [];
  activeFinalizeDeliveryId = null;
  clearActiveDraftEditing();

  const defaults = {
    'we-ean': '',
    'we-product-name': '',
    'we-hersteller-zusatz': '',
    'we-product-manual': '',
    'we-qty': '',
    'we-mhd': '',
    'we-supplier': '',
    'we-supplier-custom': '',
    'we-category': METZ_DEFAULT_CATEGORY,
    'we-category-quick': lastReceivingHeadCategory,
    'we-temperature-head': '',
    'we-temperature': '',
    'we-temperature-metz': '',
    'we-klassifizierung': '',
    'we-ohrmarke': '',
    'we-schlachtgewicht': '',
    'we-stueck-kisten': '',
    'we-lieferschein-nr': '',
    'we-gesamtgewicht': '',
    'we-schlachtdatum-rind': defaultSchlachtDatumIso(),
    'we-schlachtdatum-poultry': defaultSchlachtDatumIso(),
  };
  Object.entries(defaults).forEach(([id, value]) => {
    const el = document.getElementById(id);
    if (el) el.value = value;
  });
  clearPorkDeliveryTypeSelection();
  syncSupplierCustomFieldVisibility();
  setReceivingTemperatureValue('');
  applyLastReceivingHeadCategory();
  updateMetzSlaughterExtraFieldsUi();
  updateReceivingTemperatureFieldUi();
  updateMetzTemperatureWarnUi();

  const photoInput = document.getElementById('we-photo-input');
  if (photoInput) photoInput.value = '';

  clearDeliveryItemFields();
  renderDeliveryPhotoPreviews();
  renderDeliveryItemsTable();
  updateReceivingSaveButtonState();
  clearDeliveryDraftFromIndexedDB();
  mhdState.onFormSaved?.(RECEIVING_FORM_IDS);
}

function showMeisterOverrideModal(temperature, options = {}) {
  return new Promise((resolve) => {
    const modal = document.getElementById('meister-override-modal');
    const desc = document.getElementById('meister-override-desc');
    const reasonInput = document.getElementById('meister-override-reason');
    const dotsContainer = document.getElementById('meister-override-pin-dots');
    const numpad = document.getElementById('meister-override-numpad');
    if (!modal) {
      resolve({ approved: false });
      return;
    }

    let enteredPin = '';
    const dots = dotsContainer ? Array.from(dotsContainer.querySelectorAll('.pin-dot')) : [];
    const updateDots = () => {
      dots.forEach((dot, index) => dot.classList.toggle('filled', index < enteredPin.length));
    };

    const limitC = Number.isFinite(Number(options.limitC))
      ? Number(options.limitC)
      : HACCP_TEMP_LIMIT_C;
    if (desc) {
      desc.textContent = `Gemessene Temperatur: ${temperature} °C liegt über ${limitC} °C. Meister-Freigabe mit PIN und Begründung erforderlich.`;
    }
    if (reasonInput) reasonInput.value = '';

    const close = (result) => {
      numpad?.removeEventListener('click', onNumpadClick);
      modal.classList.remove('is-open');
      modal.hidden = true;
      enteredPin = '';
      updateDots();
      resolve(result);
    };

    const onNumpadClick = (event) => {
      const key = event.target.closest('[data-meister-pin]')?.dataset.meisterPin;
      if (!key) return;
      if (key === 'cancel') {
        close({ approved: false });
        return;
      }
      if (key === 'delete') {
        enteredPin = enteredPin.slice(0, -1);
        updateDots();
        return;
      }
      if (!/^\d$/.test(key) || enteredPin.length >= 4) return;
      enteredPin += key;
      updateDots();
      if (enteredPin.length !== 4) return;

      void (async () => {
        const meisterName = await verifyMeisterPin(enteredPin);
        if (!meisterName) {
          window.showToast?.('Falsche Meister-PIN. Bitte erneut versuchen.', 'error');
          enteredPin = '';
          updateDots();
          dotsContainer?.classList.add('shake');
          setTimeout(() => dotsContainer?.classList.remove('shake'), 260);
          return;
        }

        const reason = reasonInput?.value.trim() || '';
        if (!reason) {
          window.showToast?.('Bitte eine Begründung für die Freigabe eingeben.', 'warning');
          reasonInput?.focus();
          enteredPin = '';
          updateDots();
          return;
        }

        close({ approved: true, reason, meisterName });
      })();
    };

    modal.hidden = false;
    modal.classList.add('is-open');
    updateDots();
    reasonInput?.focus();
    numpad?.addEventListener('click', onNumpadClick);
  });
}

function inferAnimalTypeFromMetzCategory(category = '') {
  const value = String(category || '').toLowerCase();
  if (value.includes('schwein')) return 'schwein';
  if (value.includes('geflügel') || value.includes('gefluegel') || value.includes('hähn') || value.includes('huhn')) {
    return 'gefluegel';
  }
  if (value.includes('schaf')) return 'schaf';
  if (value.includes('ziege')) return 'ziege';
  if (value.includes('rind') || value.includes('kalb')) return 'rind';
  return 'rind';
}

function showLmivHerkunftBridgePrompt({ lotNumber = '', supplier = '' } = {}) {
  return new Promise((resolve) => {
    const existing = document.getElementById('lmiv-bridge-overlay');
    existing?.remove();

    const overlay = document.createElement('div');
    overlay.id = 'lmiv-bridge-overlay';
    overlay.className = 'learn-mode-overlay';
    overlay.innerHTML = `
      <div class="learn-mode-card" role="dialog" aria-modal="true" aria-labelledby="lmiv-bridge-title">
        <div class="learn-mode-title" id="lmiv-bridge-title">LMIV-Herkunft erfassen?</div>
        <p class="learn-mode-desc">
          Metzgerei-Lieferung${supplier ? ` von <strong>${escapeHtml(supplier)}</strong>` : ''} ist gebucht.
          ${lotNumber ? `Charge <strong>${escapeHtml(lotNumber)}</strong> können wir direkt ins Thekenbuch übernehmen.` : 'Als Nächstes die Herkunft fürs Thekenbuch nachziehen.'}
        </p>
        <div class="learn-mode-actions" style="display:flex;flex-direction:column;gap:8px;">
          <button type="button" class="btn btn-primary" id="lmiv-bridge-go" style="width:100%;min-height:52px;">
            Herkunft jetzt erfassen
          </button>
          <button type="button" class="btn" id="lmiv-bridge-later" style="width:100%;min-height:48px;background:#E5E5EA;color:#1C1C1E;">
            Später
          </button>
        </div>
      </div>
    `;
    document.querySelector('.app-container')?.appendChild(overlay);

    const close = (value) => {
      overlay.remove();
      resolve(value);
    };
    overlay.querySelector('#lmiv-bridge-go')?.addEventListener('click', () => close('go'));
    overlay.querySelector('#lmiv-bridge-later')?.addEventListener('click', () => close('later'));
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) close('later');
    });
    overlay.querySelector('#lmiv-bridge-go')?.focus();
  });
}

async function bridgeMetzgereiDeliveryToDocs({
  deliveryBundle,
  head,
  meisterOverrideReason = '',
} = {}) {
  const mode = head?.receivingMode || getReceivingMode();
  if (mode !== 'metzgerei') return;

  const temp = Number(deliveryBundle?.temperatur ?? head?.temperatur);
  if (Number.isFinite(temp)) {
    const category = deliveryBundle?.warenKategorieMetzgerei
      || head?.warenKategorieMetzgerei
      || '';
    try {
      await logReceivingTemperatureCheck({
        temperature: temp,
        supplier: deliveryBundle?.lieferant || head?.supplier || '',
        category,
        deliveryId: deliveryBundle?.id || '',
        employee: deliveryBundle?.scannedBy || getActiveEmployee() || '',
        limitC: getHaccpTempLimitForCategory(category),
        overrideReason: meisterOverrideReason || deliveryBundle?.meisterOverrideReason || '',
      });
    } catch (err) {
      console.warn('[CharcuLogic Wareneingang] HACCP-Temperatur-Brücke fehlgeschlagen:', err);
    }
  }

  const lotNumber = String(
    deliveryBundle?.lot
    || deliveryBundle?.chargenNummer
    || head?.lot
    || head?.ohrmarke
    || '',
  ).trim();
  const deliveryId = String(deliveryBundle?.id || '').trim();
  const animalType = inferAnimalTypeFromMetzCategory(
    deliveryBundle?.warenKategorieMetzgerei || head?.warenKategorieMetzgerei || '',
  );
  const choice = await showLmivHerkunftBridgePrompt({
    lotNumber,
    supplier: deliveryBundle?.lieferant || head?.supplier || '',
  });
  if (choice !== 'go') {
    stashLmivPendingFromReceiving({
      deliveryId,
      lotNumber,
      animalType,
      tenantId: deliveryBundle?.tenantId || resolveMhdTenantId() || '',
    });
    if (deliveryId && mhdState.db) {
      try {
        await mhdState.db.collection('tenants').doc(resolveMhdTenantId() || deliveryBundle.tenantId)
          .collection('wareneingang_lieferungen').doc(deliveryId)
          .set({
            lmivPending: true,
            lmivPendingAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }, { merge: true });
      } catch (err) {
        console.warn('[CharcuLogic Wareneingang] LMIV-Pending konnte nicht gespeichert werden:', err);
      }
    }
    window.showToast?.(
      lotNumber
        ? `LMIV später: Charge ${lotNumber} liegt unter Herkunft bereit.`
        : 'LMIV später unter Herkunft nachholen.',
      'info',
    );
    return;
  }

  clearLmivPendingLocal(deliveryId);
  // ARCH-GUARD: kein showTab aus MHD/Wareneingang — Nav-Button löst fallbackShowTab aus.
  document.getElementById('tab-chargen-doku')?.click();
  prefillChargenDokuFromReceiving({
    lotNumber,
    animalType,
    lieferungId: deliveryId,
  });
  window.showToast?.('Charge übernommen – bitte Öko-Kontrollstelle und Foto ergänzen.', 'info');
}

async function finalizeDelivery({ skipReviewPrompt = false } = {}) {
  const saveBtn = document.getElementById('we-save-delivery-btn');
  const isDraftCompletion = Boolean(activeEditingDraftId);

  if (!currentDeliveryItems.length) {
    setReceivingMode('schnell');
    notifyReceivingValidation(
      'Keine Posten',
      'Bitte mindestens einen Waren-Posten unter Schnellerfassung hinzufügen – nichts wurde gespeichert.',
    );
    return;
  }

  if (blockFinalizeWhenMhdMissing()) return;

  const actor = await ensureReceivingActorOrWarn();
  if (!actor) return;

  if (!skipReviewPrompt) {
    const reviewChoice = await showDeliveryReviewPrompt();
    if (reviewChoice === 'review') {
      setReceivingMode('schnell');
      document.querySelector('.we-item-card--mhd-missing, #we-current-items-table')
        ?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      window.showToast?.(
        shouldBlockDeliveryFinalizeForMissingMhd(currentDeliveryItems)
          ? buildMissingMhdFinalizeMessage(currentDeliveryItems).message
          : 'Liste prüfen – Menge oder MHD anpassen, dann erneut abschließen.',
        'info',
      );
      return;
    }
    if (reviewChoice !== 'proceed') {
      return;
    }
  }

  // Harte MHD-Pflicht auch bei skipReviewPrompt / nach Review.
  if (blockFinalizeWhenMhdMissing()) return;

  if (!beginReceivingSaveButtonLock(saveBtn, updateReceivingSaveButtonState)) return;

  const supplier = await ensureDeliverySupplierSelected({ purpose: 'finalize' });
  if (!supplier) {
    releaseReceivingActionButtons();
    return;
  }
  await persistSupplierName(supplier, { toastOnCreate: false });

  const head = readDeliveryHeadValues();

  const tempGuard = await applyDeliveryTemperatureGuard(head);
  if (!tempGuard) {
    releaseReceivingActionButtons();
    return;
  }

  const activeTenantId = resolveMhdTenantId();
  if (!activeTenantId) {
    mhdState.showHUD('Mandant fehlt', 'Lieferung konnte nicht gespeichert werden – kein Betriebs-Kontext.', '!');
    releaseReceivingActionButtons();
    return;
  }
  if (!(await ensureInventoryProfileReadyForDelivery())) {
    releaseReceivingActionButtons();
    return;
  }

  const { mhdItemStatus, meisterOverrideReason } = tempGuard;
  const existingDraft = isDraftCompletion
    ? pendingDeliveryDrafts.find((entry) => entry.id === activeEditingDraftId)
    : null;
  const erfassungsDatum = existingDraft?.erfassungsDatum || new Date().toISOString();
  const completedAt = new Date().toISOString();
  const deliveryId = isDraftCompletion
    ? activeEditingDraftId
    : (activeFinalizeDeliveryId || createDeliveryId());
  if (!isDraftCompletion) activeFinalizeDeliveryId = deliveryId;

  const deliveryBundle = buildDeliveryBundlePayload(head, {
    deliveryId,
    erfassungsDatum,
    status: DELIVERY_STATUS_COMPLETED,
    meisterOverrideReason,
    includeItems: true,
  });
  deliveryBundle.completedAt = completedAt;
  const auditedDelivery = withSanitizedDeliveryAudit(deliveryBundle, {
    ...deliveryBundle,
    updatedAt: completedAt,
  });
  if (existingDraft?.createdAt) {
    auditedDelivery.onlineData.createdAt = existingDraft.createdAt;
    auditedDelivery.queueData.createdAt = typeof existingDraft.createdAt === 'string'
      ? existingDraft.createdAt
      : (existingDraft.erfassungsDatum || new Date().toISOString());
  }
  const draftActor = existingDraft?.scannedBy || existingDraft?.createdBy;
  if (draftActor) {
    auditedDelivery.onlineData.scannedBy = draftActor;
    auditedDelivery.queueData.scannedBy = draftActor;
  }

  const queuedBundle = auditedDelivery.queueData;
  const deliveryBundleOnline = auditedDelivery.onlineData;
  const firestoreTargets = resolveFinalizeDeliveryFirestoreTargets();
  if (!firestoreTargets) {
    mhdState.showHUD('Mandant fehlt', 'Lieferung konnte nicht gespeichert werden – kein Betriebs-Kontext.', '!');
    releaseReceivingActionButtons();
    return;
  }

  const { deliveryPath, mhdPath } = firestoreTargets;
  if (deliveryBundleOnline) deliveryBundleOnline.tenantId = activeTenantId;
  if (queuedBundle) queuedBundle.tenantId = activeTenantId;

  let finalizeTargetPath = mhdPath;
  let finalizeFailed = false;
  let mhdPhaseSucceeded = false;
  const itemCount = deliveryBundle.itemCount;

  try {
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = isDraftCompletion ? 'Schließe Lieferung ab...' : 'Speichere Lieferung...';
    }

    // Reihenfolge: zuerst MHD-Bestand, danach Lieferungsbeleg — kein Beleg ohne Posten.
    const catalog = await loadCatalogEanIndex();
    const mhdWrites = currentDeliveryItems.map(async (item) => {
      const matchedEan = lookupCatalogEan(catalog, {
        name: item.product,
        articleNumber: item.artikelnummer || item.articleNumber || '',
        ean: item.barcode,
      });
      const line = matchedEan ? { ...item, barcode: matchedEan } : item;
      const record = buildMhdRecordFromDeliveryItem(line, head, deliveryId, mhdItemStatus, meisterOverrideReason);
      record.tenantId = activeTenantId;
      const writeOp = record._mhdWriteOp || 'set';
      const qtyFrom = Number(record._qtyFrom);
      const qtyTo = Number(record.qty ?? record.menge ?? 0);
      const alreadyWrittenForDelivery = record._mhdAlreadyWrittenForDelivery === true;
      delete record._mhdWriteOp;
      delete record._qtyFrom;
      delete record._mhdAlreadyWrittenForDelivery;
      const auditedRecord = withSanitizedMhdAudit(
        { ...record, updatedAt: serverTimestampFallback(), tenantId: activeTenantId },
        { ...record, updatedAt: completedAt, tenantId: activeTenantId },
      );
      finalizeTargetPath = `${mhdPath}/${record.id}`;
      const result = await mhdState.writeOrQueueFirestore({
        collectionPath: mhdPath,
        docId: record.id,
        op: writeOp,
        onlineData: auditedRecord.onlineData,
        queueData: auditedRecord.queueData,
        offlineMessage: 'MHD-Posten wird nachträglich synchronisiert.',
        silentPermissionDenied: true,
      });
      saveProductMaster(record);
      if (!alreadyWrittenForDelivery) {
        void recordMhdMovement({
          product: record,
          qtyFrom: Number.isFinite(qtyFrom) ? qtyFrom : 0,
          qtyTo: Number.isFinite(qtyTo) ? qtyTo : 0,
          actionType: writeOp === 'update' ? 'menge' : 'neu',
        });
      }
      return result;
    });

    const mhdResults = await Promise.allSettled(mhdWrites);
    const rejectedMhdWrite = mhdResults.find((result) => result.status === 'rejected');
    if (rejectedMhdWrite) {
      finalizeFailed = true;
      console.error('[CharcuLogic MHD] MHD-Posten beim Abschließen fehlgeschlagen:', rejectedMhdWrite.reason);
      const copy = buildFinalizePhaseFailureCopy('mhd', { itemCount });
      window.showToast?.(copy.toast, 'error');
      mhdState.showHUD(copy.title, copy.message, '!');
      maybeResetOnFirestorePermissionError(rejectedMhdWrite.reason, 'finalizeDelivery-mhd');
      return;
    }
    mhdPhaseSucceeded = true;

    finalizeTargetPath = deliveryPath;
    try {
      await mhdState.writeOrQueueFirestore({
        collectionPath: deliveryPath,
        docId: deliveryId,
        op: 'set',
        onlineData: deliveryBundleOnline,
        queueData: queuedBundle,
        offlineMessage: 'Lieferungsbeleg wird nachträglich synchronisiert.',
        // Fehler-UI übernimmt finalizeDelivery (lokal sichern + ruhiger Toast).
        silentPermissionDenied: true,
      });
    } catch (deliveryErr) {
      finalizeFailed = true;
      console.error('[CharcuLogic MHD] Lieferungsbeleg nach MHD-Schreiben fehlgeschlagen:', deliveryErr);
      const copy = buildFinalizePhaseFailureCopy('delivery', {
        itemCount,
        mhdWritten: mhdResults.filter((result) => result.status === 'fulfilled').length,
      });
      try {
        await persistPendingDeliveryFallback({
          head,
          items: currentDeliveryItems,
          photos: currentDeliveryPhotos,
          deliveryId,
          tenantId: activeTenantId,
          errorMessage: String(deliveryErr?.message || deliveryErr || ''),
        });
      } catch (persistErr) {
        console.warn('[CharcuLogic MHD] Pending-Delivery-Fallback fehlgeschlagen:', persistErr);
        await persistDeliveryDraftToIndexedDB();
      }
      window.showToast?.(copy.toast, 'warning');
      mhdState.showHUD(copy.title, copy.message, '!');
      maybeResetOnFirestorePermissionError(deliveryErr, 'finalizeDelivery-delivery');
      return;
    }

    mhdState.playClickSound(1300, 0.08, 0.2);
    const metzBridgePayload = {
      deliveryBundle: { ...deliveryBundle },
      head: { ...head },
      meisterOverrideReason,
    };
    resetReceivingForm();
    if (navigator.onLine) {
      try {
        await flushPendingSyncs();
      } catch (err) {
        console.warn('[CharcuLogic Wareneingang] Auto-Sync nach Lieferung fehlgeschlagen:', err);
      }
      const remaining = getPendingSyncs().length;
      if (remaining > 0) {
        window.showSyncQueueDialog?.();
        renderReceivingStatus({ status: `Lieferung mit ${itemCount} Posten gebucht, ${remaining} warten auf Sync` });
        window.showToast?.(`Lieferung gebucht. ${remaining} Posten konnten nicht synchronisiert werden.`, 'warning');
        await bridgeMetzgereiDeliveryToDocs(metzBridgePayload);
        return;
      }
      renderReceivingStatus({ status: `Lieferung mit ${itemCount} Posten gebucht` });
      window.showToast?.(`Lieferung gebucht & ${itemCount} Posten synchronisiert`, 'success');
      await bridgeMetzgereiDeliveryToDocs(metzBridgePayload);
      return;
    }
    window.showSyncQueueDialog?.();
    renderReceivingStatus({ status: `Lieferung mit ${itemCount} Posten lokal vorgemerkt` });
    window.showToast?.('Lieferung lokal vorgemerkt. Sync startet, sobald Netz da ist.', 'warning');
    await bridgeMetzgereiDeliveryToDocs(metzBridgePayload);
  } catch (err) {
    finalizeFailed = true;
    console.error('[CharcuLogic MHD] Lieferung abschließen fehlgeschlagen:', err);
    const isPermission = isPermissionDeniedError(err);
    // Rampe: Scan nie verlieren — lokal sichern, ruhiger Hinweis statt Dev-Jargon.
    try {
      await persistPendingDeliveryFallback({
        head,
        items: currentDeliveryItems,
        photos: currentDeliveryPhotos,
        deliveryId,
        tenantId: activeTenantId,
        errorMessage: String(err?.message || err || ''),
      });
    } catch (persistErr) {
      console.warn('[CharcuLogic MHD] Pending-Delivery-Fallback fehlgeschlagen:', persistErr);
      await persistDeliveryDraftToIndexedDB();
    }
    if (mhdPhaseSucceeded) {
      const copy = buildFinalizePhaseFailureCopy('delivery', { itemCount, mhdWritten: itemCount });
      window.showToast?.(copy.toast, 'warning');
      mhdState.showHUD(copy.title, copy.message, '!');
    } else if (isPermission) {
      window.showToast?.(
        '⚠️ Cloud-Sync verzögert: Lieferung lokal auf dem Gerät gesichert. Sync erfolgt automatisch.',
        'warning',
      );
      mhdState.showHUD(
        'Lokal gesichert',
        'Die Lieferung liegt auf diesem iPhone. Sync startet, sobald die Berechtigung passt.',
        '!',
      );
    } else {
      const message = String(err?.message || err || 'Unbekannter Fehler');
      window.showToast?.(`Speichern fehlgeschlagen: ${message}`, 'error');
      mhdState.showHUD('Fehler', 'Lieferung konnte nicht gespeichert werden.', '!');
      maybeResetOnFirestorePermissionError(err, 'finalizeDelivery');
    }
  } finally {
    if (finalizeFailed) {
      await persistDeliveryDraftToIndexedDB();
      releaseReceivingActionButtons();
    } else if (saveBtn) {
      saveBtn.textContent = activeEditingDraftId ? DRAFT_FINALIZE_LABEL : DEFAULT_FINALIZE_LABEL;
      updateReceivingSaveButtonState();
    }
  }
}

async function saveManualReceiving() {
  return finalizeDelivery();
}

function mhdDateToDisplay(mhdDate) {
  if (!mhdDate) return new Date().toLocaleDateString('de-DE');
  const isoDate = normalizeDateInputToIso(mhdDate);
  const parsed = new Date(`${isoDate}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? new Date().toLocaleDateString('de-DE') : parsed.toLocaleDateString('de-DE');
}

function ensureReceivingFormDefaults() {
  try {
    const receivingPage = document.getElementById('page-receiving');
    if (!receivingPage) return;
    const mhdInput = document.getElementById('we-mhd');
    if (mhdInput && mhdInput.type !== 'text') mhdInput.type = 'text';
    initGermanDateInputs(receivingPage);
  } catch (err) {
    console.warn('[CharcuLogic MHD] Wareneingang-Formular konnte nicht initialisiert werden:', err);
  }
}

function updateReceivingSaveButtonState() {
  const saveBtn = document.getElementById('we-save-delivery-btn');
  const draftBtn = document.getElementById('we-save-draft-btn');
  const countEl = document.getElementById('receiving-item-count');
  if (countEl) countEl.textContent = String(currentDeliveryItems.length);
  updateReceivingQtyFieldUi();

  const hasSupplier = Boolean(readDeliveryHeadValues().supplier);
  const hasItems = currentDeliveryItems.length > 0;
  const hasPhotos = currentDeliveryPhotos.length > 0;

  if (saveBtn) {
    const canFinalize = hasItems;
    saveBtn.disabled = !canFinalize;
    saveBtn.setAttribute('aria-disabled', canFinalize ? 'false' : 'true');
    if (activeEditingDraftId) {
      saveBtn.textContent = DRAFT_FINALIZE_LABEL;
    } else if (saveBtn.textContent !== 'Speichere Lieferung...' && saveBtn.textContent !== 'Schließe Lieferung ab...') {
      saveBtn.textContent = DEFAULT_FINALIZE_LABEL;
    }
  }

  if (draftBtn && !draftBtn.hidden) {
    const canDraft = !activeEditingDraftId && (currentDeliveryItems.length > 0 || (hasSupplier && hasPhotos));
    draftBtn.disabled = !canDraft;
    draftBtn.setAttribute('aria-disabled', canDraft ? 'false' : 'true');
  }
}

/** Aktueller Wareneingangs-Bereich: 'schnell' (Laden) | 'metzgerei'. */
let currentReceivingMode = 'schnell';

function getReceivingMode() {
  return currentReceivingMode === 'metzgerei' ? 'metzgerei' : 'schnell';
}

function setReceivingMode(mode) {
  let normalized = mode === 'metzgerei' ? 'metzgerei' : 'schnell';
  if (normalized === 'metzgerei' && !isReceivingMetzgereiEnabled()) {
    normalized = 'schnell';
  }
  currentReceivingMode = normalized;
  writeLastDeliveryArea(receivingModeToDeliveryArea(normalized));
  const panels = {
    schnell: document.getElementById('receiving-panel-schnell'),
    metzgerei: document.getElementById('receiving-panel-metzgerei'),
  };
  Object.entries(panels).forEach(([key, panel]) => {
    if (!panel) return;
    const visible = key === normalized;
    panel.classList.toggle('hidden', !visible);
    panel.hidden = !visible;
  });
  document.querySelectorAll('.receiving-mode-tab').forEach((tab) => {
    if (tab.hidden) return;
    const active = tab.dataset.receivingMode === normalized;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  renderSupplierControls();
  updateReceivingTemperatureFieldUi();
  updateReceivingSaveButtonState();
}

function bindReceivingModeSwitch() {
  const switcher = document.querySelector('.receiving-mode-switch, .receiving-area-switch');
  if (!switcher || switcher.dataset.mhdBound === '1') return;
  switcher.dataset.mhdBound = '1';
  switcher.addEventListener('click', (event) => {
    const tab = event.target.closest('.receiving-mode-tab');
    if (!tab?.dataset.receivingMode) return;
    setReceivingMode(tab.dataset.receivingMode);
    mhdState.playClickSound(900, 0.04, 0.12);
  });
  setReceivingMode(deliveryAreaToReceivingMode(readLastDeliveryArea()));
}

function bindReceivingControls() {
  ensureManualBarcodeFallback();
  ensureReceivingFormDefaults();
  bindReceivingModeSwitch();
  const btnEanApply = document.getElementById('we-ean-apply');
  const eanInput = document.getElementById('we-ean');
  const applyEanOrAutoAdd = (raw) => {
    const code = cleanScannedBarcode(raw);
    if (code && tryAutoAddScannedDeliveryItem(code, { fromScan: false })) return;
    applyBarcodeToDeliveryItemDraft(raw || '');
  };
  if (btnEanApply && btnEanApply.dataset.mhdBound !== '1') {
    btnEanApply.dataset.mhdBound = '1';
    btnEanApply.addEventListener('click', () => applyEanOrAutoAdd(eanInput?.value || ''));
  }
  if (eanInput && eanInput.dataset.mhdBound !== '1') {
    eanInput.dataset.mhdBound = '1';
    eanInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        applyEanOrAutoAdd(eanInput.value);
      }
    });
  }
  const btnOpenScanner = document.getElementById('btn-open-scanner');
  const btnReceivingScan = document.getElementById('btn-receiving-scan');
  const categoryQuickSelect = document.getElementById('we-category-quick');
  const btnSaveDelivery = document.getElementById('we-save-delivery-btn');
  const btnSaveDraft = document.getElementById('we-save-draft-btn');
  const openDraftsList = document.getElementById('open-drafts-list');
  const btnAddItem = document.getElementById('we-add-item-btn');
  const btnPhoto = document.getElementById('we-photo-btn');
  const photoInput = document.getElementById('we-photo-input');
  const photoPreviews = document.getElementById('we-photo-previews');
  const itemsTable = document.getElementById('we-current-items-table');
  const btnCloseScanner = document.getElementById('close-scanner-btn');
  const btnManualBarcode = document.getElementById('btn-manual-barcode');
  const btnManualBarcodeSubmit = document.getElementById('btn-manual-barcode-submit');
  const manualBarcodeInput = document.getElementById('scanner-manual-barcode-input');
  const fallbackManualBarcodeInput = document.getElementById('manual-barcode-input');
  const btnFallbackManualBarcodeSubmit = document.getElementById('btn-manual-barcode-fallback-submit');
  const scannerManualEntry = document.getElementById('scanner-manual-entry');
  const mhdInput = document.getElementById('we-mhd');
  const temperatureHeadInput = document.getElementById('we-temperature-head');
  const temperatureQuickInput = document.getElementById('we-temperature');
  const temperatureMetzInput = document.getElementById('we-temperature-metz');
  const temperaturePresetGroup = document.querySelector('.receiving-temp-presets');
  const openScannerOrFallback = async () => {
    updateManualBarcodeFallback();
    if (isCameraBlockedForPwa()) {
      setScannerStatus('Kamera nicht verfuegbar. Barcode manuell eintippen.');
      (eanInput || fallbackManualBarcodeInput)?.focus();
      return;
    }
    try {
      await mhdState.openScanner();
    } catch (err) {
      window.isCameraAvailable = false;
      console.warn('[CharcuLogic Scanner] Kamera-Start im MHD-Modul abgefangen:', err);
      updateManualBarcodeFallback();
      (eanInput || fallbackManualBarcodeInput)?.focus();
    }
  };
  updateReceivingSaveButtonState();
  if (mhdInput && mhdInput.dataset.mhdDateFormatBound !== '1') {
    mhdInput.dataset.mhdDateFormatBound = '1';
    const initialIso = normalizeDateInputToIso(mhdInput.value);
    if (initialIso) setGermanDateField(mhdInput, initialIso);
  }
  if (categoryQuickSelect && categoryQuickSelect.dataset.mhdBound !== '1') {
    categoryQuickSelect.dataset.mhdBound = '1';
    categoryQuickSelect.addEventListener('change', () => {
      rememberReceivingHeadCategory(categoryQuickSelect.value);
      updateReceivingQtyFieldUi();
      updateReceivingTemperatureFieldUi();
      updateReceivingSaveButtonState();
    });
  }
  const categoryMetzSelect = document.getElementById('we-category');
  if (categoryMetzSelect && categoryMetzSelect.dataset.mhdMetzBound !== '1') {
    categoryMetzSelect.dataset.mhdMetzBound = '1';
    // Alte gespeicherte Werte (Fremdfleisch/Schwein) auf aktuelle Labels mappen.
    categoryMetzSelect.value = normalizeMetzReceivingCategory(categoryMetzSelect.value || METZ_DEFAULT_CATEGORY);
    categoryMetzSelect.addEventListener('change', () => {
      categoryMetzSelect.value = normalizeMetzReceivingCategory(categoryMetzSelect.value);
      updateMetzSlaughterExtraFieldsUi();
      updateReceivingTemperatureFieldUi();
      updateReceivingSaveButtonState();
    });
  }
  const lotPreviewInputs = [
    'we-klassifizierung',
    'we-schlachtdatum-rind',
    'we-ohrmarke',
    'we-schlachtgewicht',
  ];
  lotPreviewInputs.forEach((fieldId) => {
    const field = document.getElementById(fieldId);
    if (!field || field.dataset.mhdLotPreviewBound === '1') return;
    field.dataset.mhdLotPreviewBound = '1';
    field.addEventListener('input', updateMetzLotPreviewUi);
    field.addEventListener('change', updateMetzLotPreviewUi);
  });
  const porkTypeGroup = document.querySelector('.receiving-pork-type-options');
  if (porkTypeGroup && porkTypeGroup.dataset.mhdPorkTypeBound !== '1') {
    porkTypeGroup.dataset.mhdPorkTypeBound = '1';
    porkTypeGroup.addEventListener('change', (event) => {
      if (!event.target?.matches?.('input[name="we-pork-delivery-type"]')) return;
      porkTypeGroup.querySelectorAll('.receiving-pork-type-option').forEach((label) => {
        const input = label.querySelector('input');
        label.classList.toggle('is-selected', Boolean(input?.checked));
      });
      updateReceivingSaveButtonState();
    });
  }
  ensureKaeseThekeQtyToggle();
  if (temperatureHeadInput && temperatureHeadInput.dataset.mhdBound !== '1') {
    temperatureHeadInput.dataset.mhdBound = '1';
    temperatureHeadInput.addEventListener('input', () => {
      syncReceivingTemperatureInputs(temperatureHeadInput);
      updateMetzTemperatureWarnUi();
      updateReceivingSaveButtonState();
    });
  }
  if (temperaturePresetGroup && temperaturePresetGroup.dataset.mhdBound !== '1') {
    temperaturePresetGroup.dataset.mhdBound = '1';
    temperaturePresetGroup.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-temp-preset]');
      if (!btn) return;
      const preset = String(btn.dataset.tempPreset || '').trim();
      if (!preset) return;
      setReceivingTemperatureValue(preset);
      updateMetzTemperatureWarnUi();
      updateReceivingSaveButtonState();
      mhdState.playClickSound?.(900, 0.04, 0.1);
    });
  }
  if (temperatureQuickInput && temperatureQuickInput.dataset.mhdBound !== '1') {
    temperatureQuickInput.dataset.mhdBound = '1';
    temperatureQuickInput.addEventListener('input', () => {
      syncReceivingTemperatureInputs(temperatureQuickInput);
      updateMetzTemperatureWarnUi();
      updateReceivingSaveButtonState();
    });
  }
  if (temperatureMetzInput && temperatureMetzInput.dataset.mhdBound !== '1') {
    temperatureMetzInput.dataset.mhdBound = '1';
    temperatureMetzInput.addEventListener('input', () => {
      syncReceivingTemperatureInputs(temperatureMetzInput);
      updateMetzTemperatureWarnUi();
      updateReceivingSaveButtonState();
    });
  }
  updateMetzSlaughterExtraFieldsUi();
  updateReceivingTemperatureFieldUi();
  applyLastReceivingHeadCategory();
  updateReceivingQtyFieldUi();
  RECEIVING_FORM_IDS.forEach((fieldId) => {
    const field = document.getElementById(fieldId);
    if (!field || field.dataset.mhdBound === '1') return;
    field.dataset.mhdBound = '1';
    field.addEventListener('input', updateReceivingSaveButtonState);
    field.addEventListener('change', updateReceivingSaveButtonState);
  });
  const productNameInput = document.getElementById('we-product-name');
  if (productNameInput && productNameInput.dataset.mhdProductUiBound !== '1') {
    productNameInput.dataset.mhdProductUiBound = '1';
    productNameInput.addEventListener('input', updateDeliveryItemProductUi);
  }
  if (btnOpenScanner && btnOpenScanner.dataset.mhdBound !== '1') { btnOpenScanner.dataset.mhdBound = '1'; btnOpenScanner.addEventListener('click', openScannerOrFallback); }
  if (btnReceivingScan && btnReceivingScan.dataset.mhdBound !== '1') { btnReceivingScan.dataset.mhdBound = '1'; btnReceivingScan.addEventListener('click', openScannerOrFallback); }
  if (btnAddItem && btnAddItem.dataset.mhdBound !== '1') {
    btnAddItem.dataset.mhdBound = '1';
    btnAddItem.addEventListener('click', () => addDeliveryItem());
  }
  const btnManualCreate = document.getElementById('we-manual-create-btn');
  if (btnManualCreate && btnManualCreate.dataset.mhdBound !== '1') {
    btnManualCreate.dataset.mhdBound = '1';
    btnManualCreate.addEventListener('click', () => openReceivingManualCreateForm());
  }
  if (btnPhoto && photoInput && btnPhoto.dataset.mhdBound !== '1') {
    btnPhoto.dataset.mhdBound = '1';
    btnPhoto.addEventListener('click', () => photoInput.click());
    photoInput.addEventListener('change', () => {
      handleDeliveryPhotoSelection(photoInput.files);
      photoInput.value = '';
    });
  }
  if (photoPreviews && photoPreviews.dataset.mhdBound !== '1') {
    photoPreviews.dataset.mhdBound = '1';
    photoPreviews.addEventListener('click', (event) => {
      const photoId = event.target.closest('[data-photo-remove]')?.dataset.photoRemove;
      if (photoId) removeDeliveryPhoto(photoId);
    });
  }
  if (itemsTable && itemsTable.dataset.mhdBound !== '1') {
    itemsTable.dataset.mhdBound = '1';
    itemsTable.addEventListener('click', (event) => {
      const removeId = event.target.closest('[data-item-remove]')?.dataset.itemRemove;
      if (removeId) {
        removeDeliveryItem(removeId);
        mhdState.playClickSound?.(700, 0.04, 0.1);
        return;
      }
      const qtyDeltaBtn = event.target.closest('[data-item-qty-delta]');
      if (qtyDeltaBtn) {
        const itemId = qtyDeltaBtn.dataset.itemId;
        const delta = Number(qtyDeltaBtn.dataset.itemQtyDelta);
        if (itemId && Number.isFinite(delta) && delta !== 0) {
          if (bumpCurrentDeliveryItemQuantity(itemId, delta)) {
            const updated = currentDeliveryItems.find((row) => row.id === itemId);
            touchReceivingAutoScan(updated);
            pulseReceivingScanFeedback({ vibrateMs: 30, merged: true });
          }
        }
        return;
      }
      const qtyEditId = event.target.closest('[data-item-qty-edit]')?.dataset.itemQtyEdit;
      if (qtyEditId) {
        const item = currentDeliveryItems.find((row) => row.id === qtyEditId);
        if (!item) return;
        openReceivingQtyNumpad(item, {
          onConfirm: (id, qty) => {
            if (adjustCurrentDeliveryItemQuantity(id, qty)) {
              window.showToast?.('Menge aktualisiert.', 'success');
            }
          },
          playClick: (...args) => mhdState.playClickSound?.(...args),
        });
        return;
      }
      const mhdAddBtn = event.target.closest('[data-item-mhd-add]');
      if (mhdAddBtn) {
        const itemId = mhdAddBtn.dataset.itemId;
        const days = Number(mhdAddBtn.dataset.itemMhdAdd);
        if (itemId && Number.isFinite(days) && days > 0) {
          if (adjustCurrentDeliveryItemMhdByDays(itemId, days)) {
            mhdState.playClickSound?.(1100, 0.04, 0.12);
            window.showToast?.(`MHD um ${days} Tage verlängert.`, 'success');
          }
        }
        return;
      }
      const mhdEditId = event.target.closest('[data-item-mhd-edit]')?.dataset.itemMhdEdit;
      if (mhdEditId) {
        const item = currentDeliveryItems.find((row) => row.id === mhdEditId);
        if (!item) return;
        openReceivingItemMhdEditor(item, {
          onConfirm: async (id, iso) => {
            const row = currentDeliveryItems.find((entry) => entry.id === id);
            const allowed = await ensureMhdDatePlausible(iso, {
              barcode: cleanScannedBarcode(row?.ean || row?.barcode || ''),
              kategorie: row?.kategorie || row?.category || '',
            });
            if (!allowed) return false;
            if (!setCurrentDeliveryItemMhd(id, iso)) return false;
            mhdState.playClickSound?.(1000, 0.05, 0.12);
            window.showToast?.('MHD aktualisiert.', 'success');
            return true;
          },
        });
      }
    });
  }
  if (btnSaveDelivery && btnSaveDelivery.dataset.mhdBound !== '1') {
    btnSaveDelivery.dataset.mhdBound = '1';
    btnSaveDelivery.addEventListener('click', () => finalizeDelivery());
  }
  if (btnSaveDraft && btnSaveDraft.dataset.mhdBound !== '1') {
    btnSaveDraft.dataset.mhdBound = '1';
    btnSaveDraft.addEventListener('click', () => saveDeliveryDraft());
  }
  renderSupplierControls();
  const supplierSelect = document.getElementById('we-supplier');
  if (supplierSelect && supplierSelect.dataset.mhdBound !== '1') {
    supplierSelect.dataset.mhdBound = '1';
    supplierSelect.addEventListener('change', () => {
      syncSupplierCustomFieldVisibility();
      if (supplierSelect.value === SUPPLIER_SELECT_SONSTIGE) {
        document.getElementById('we-supplier-custom')?.focus();
      }
      updateReceivingSaveButtonState();
      persistDeliveryDraftToIndexedDB();
    });
  }
  const supplierCustom = document.getElementById('we-supplier-custom');
  if (supplierCustom && supplierCustom.dataset.mhdBound !== '1') {
    supplierCustom.dataset.mhdBound = '1';
    supplierCustom.addEventListener('input', () => {
      updateReceivingSaveButtonState();
      persistDeliveryDraftToIndexedDB();
    });
    supplierCustom.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      confirmCustomSupplierFromInput({ toastOnCreate: true });
    });
  }
  const supplierCustomApply = document.getElementById('we-supplier-custom-apply');
  if (supplierCustomApply && supplierCustomApply.dataset.mhdBound !== '1') {
    supplierCustomApply.dataset.mhdBound = '1';
    supplierCustomApply.addEventListener('click', () => {
      confirmCustomSupplierFromInput({ toastOnCreate: true });
    });
  }
  if (openDraftsList && openDraftsList.dataset.mhdBound !== '1') {
    openDraftsList.dataset.mhdBound = '1';
    openDraftsList.addEventListener('click', (event) => {
      const draftId = event.target.closest('[data-draft-id]')?.dataset.draftId;
      if (!draftId) return;
      const draft = pendingDeliveryDrafts.find((entry) => entry.id === draftId);
      if (draft) openDraftForEditing(draft);
    });
  }
  if (btnCloseScanner && btnCloseScanner.dataset.mhdBound !== '1') { btnCloseScanner.dataset.mhdBound = '1'; btnCloseScanner.addEventListener('click', () => mhdState.closeScanner()); }
  if (btnManualBarcode && btnManualBarcode.dataset.mhdBound !== '1') {
    btnManualBarcode.dataset.mhdBound = '1';
    btnManualBarcode.addEventListener('click', () => {
      scannerManualEntry?.classList.add('is-open');
      btnManualBarcode.classList.add('hidden');
      setScannerStatus('Barcode eingeben und OK tippen.');
      manualBarcodeInput?.focus();
    });
  }
  const submitManualBarcode = () => submitManualBarcodeFrom(manualBarcodeInput);
  const submitFallbackManualBarcode = () => submitManualBarcodeFrom(fallbackManualBarcodeInput);
  if (btnManualBarcodeSubmit && btnManualBarcodeSubmit.dataset.mhdBound !== '1') { btnManualBarcodeSubmit.dataset.mhdBound = '1'; btnManualBarcodeSubmit.addEventListener('click', submitManualBarcode); }
  if (btnFallbackManualBarcodeSubmit && btnFallbackManualBarcodeSubmit.dataset.mhdBound !== '1') { btnFallbackManualBarcodeSubmit.dataset.mhdBound = '1'; btnFallbackManualBarcodeSubmit.addEventListener('click', submitFallbackManualBarcode); }
  if (manualBarcodeInput && manualBarcodeInput.dataset.mhdBound !== '1') {
    manualBarcodeInput.dataset.mhdBound = '1';
    manualBarcodeInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); submitManualBarcode(); } });
  }
  if (fallbackManualBarcodeInput && fallbackManualBarcodeInput.dataset.mhdBound !== '1') {
    fallbackManualBarcodeInput.dataset.mhdBound = '1';
    fallbackManualBarcodeInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); submitFallbackManualBarcode(); } });
  }
}
function bindOfficeInventoryToolButtons() {
  const bindings = [
    ['btn-recent-receipts', showRecentReceipts],
    ['btn-office-recent-receipts', showRecentReceipts],
    ['btn-master-data', showMasterData],
    ['btn-office-master-data', showMasterData],
  ];
  bindings.forEach(([id, handler]) => {
    const el = document.getElementById(id);
    if (!el || el.dataset.mhdBound === '1') return;
    el.dataset.mhdBound = '1';
    el.addEventListener('click', handler);
  });
}

function bindMhdToolbar() {
  bindOfficeInventoryToolButtons();
  const btnSaveMhd = document.getElementById('btn-save-mhd');
  if (btnSaveMhd && btnSaveMhd.dataset.mhdBound !== '1') {
    btnSaveMhd.dataset.mhdBound = '1';
    btnSaveMhd.addEventListener('click', () => {
      if (!mhdState.hasUnsavedChanges) return;
      saveAllPendingMhdChanges();
    });
  }
  updateMhdStickySaveBar();
}
function initMhdArchiveButton() {
  const button = document.getElementById('mhd-archive-zero-btn')
    || document.querySelector('[data-mhd-archive-btn]');
  if (!button || button.dataset.mhdBound === '1') return;
  button.dataset.mhdBound = '1';

  const statusEl = document.getElementById('mhd-archive-status')
    || document.querySelector('[data-mhd-archive-status]');
  const labelEl = button.querySelector('[data-mhd-archive-label]');
  const spinnerEl = button.querySelector('.mhd-archive-spinner');
  const defaultLabel = labelEl?.textContent || '🧹 Alte 0er-Bestände archivieren (>90 Tage)';

  const setBusy = (busy) => {
    button.disabled = busy;
    button.classList.toggle('is-loading', busy);
    if (spinnerEl) spinnerEl.hidden = !busy;
    if (labelEl) labelEl.textContent = busy ? 'Archiviere…' : defaultLabel;
  };

  const setStatus = (message, tone = 'info') => {
    if (!statusEl) return;
    statusEl.textContent = message || '';
    statusEl.dataset.tone = tone;
    statusEl.hidden = !message;
  };

  button.addEventListener('click', async () => {
    if (!isOfficeUser()) {
      const msg = 'Nur Büro-Admins dürfen 0er-Bestände archivieren.';
      setStatus(msg, 'error');
      window.showToast?.(msg, 'error');
      return;
    }
    setBusy(true);
    setStatus('Prüfe und archiviere alte Null-Bestände…', 'info');
    try {
      await waitForAppCheckReady();
      const firebaseApi = mhdState.getFirebase?.() || (typeof firebase !== 'undefined' ? firebase : null);
      const callable = createHttpsCallable('archiveZeroStockBatches', { timeout: 300000 }, firebaseApi);
      const response = await callable({
        tenantId: mhdState.tenantId || getGlobalTenantId() || undefined,
      });
      const data = response?.data || response || {};
      const count = Number(data.archivedCount || 0);
      const successMsg = `Erfolgreich ${count} alte Posten ins Archiv verschoben.`;
      setStatus(successMsg, 'success');
      window.showToast?.(successMsg, 'success');
      mhdState.showHUD?.('Archivierung fertig', successMsg);
      if (typeof loadMhdFromCloud === 'function') loadMhdFromCloud();
    } catch (err) {
      console.error('[CharcuLogic MHD] archiveZeroStockBatches failed:', err);
      const msg = String(err?.message || err || 'Archivierung fehlgeschlagen.').replace(/^FirebaseError:\s*/i, '');
      setStatus(msg, 'error');
      window.showToast?.(msg, 'error');
      mhdState.showHUD?.('Fehler', msg, '!');
    } finally {
      setBusy(false);
    }
  });
}

export function initMhdModule(databaseInstance, syncEngineAPI = {}, soundAPI = {}, uiCallbacks = {}) {
  mhdState.db = databaseInstance || mhdState.db;
  mhdState.tenantId = uiCallbacks.tenantId || mhdState.tenantId;
  mhdState.appsScriptWebAppUrl = uiCallbacks.appsScriptWebAppUrl || mhdState.appsScriptWebAppUrl;
  mhdState.writeOrQueueFirestore = syncEngineAPI.writeOrQueueFirestore || syncEngineAPI.writeFirestoreDocOrQueue || syncEngineAPI.writeOrQueue || mhdState.writeOrQueueFirestore;
  mhdState.addPendingSync = syncEngineAPI.addPendingSync || mhdState.addPendingSync;
  mhdState.playFeedbackSound = soundAPI.playFeedbackSound || soundAPI.playClickSound || mhdState.playFeedbackSound;
  mhdState.playClickSound = soundAPI.playClickSound || soundAPI.playFeedbackSound || mhdState.playClickSound;
  mhdState.showHUD = uiCallbacks.showHUD || mhdState.showHUD;
  mhdState.verifyAdminAction = uiCallbacks.verifyAdminAction || mhdState.verifyAdminAction;
  mhdState.getFirebase = uiCallbacks.getFirebase || mhdState.getFirebase;
  mhdState.isFirebaseReady = uiCallbacks.isFirebaseReady || mhdState.isFirebaseReady;
  mhdState.openScanner = uiCallbacks.scannerAPI?.openScanner || mhdState.openScanner;
  const closeScannerBase = uiCallbacks.scannerAPI?.closeScanner || mhdState.closeScanner;
  mhdState.closeScanner = (...args) => {
    hideScannerQuickAdjust({ resumeListening: false });
    return closeScannerBase?.(...args);
  };
  mhdState.resumeScannerListening = uiCallbacks.scannerAPI?.resumeScannerListening || mhdState.resumeScannerListening;
  mhdState.isScannerOverlayOpen = uiCallbacks.scannerAPI?.isScannerOverlayOpen || mhdState.isScannerOverlayOpen;
  mhdState.onFormSaved = typeof uiCallbacks.onFormSaved === 'function' ? uiCallbacks.onFormSaved : mhdState.onFormSaved;
  mhdState.restoreDraftFields = typeof uiCallbacks.restoreDraftFields === 'function' ? uiCallbacks.restoreDraftFields : mhdState.restoreDraftFields;
  mhdState.terminalEmployeeName = String(uiCallbacks.terminalEmployeeName || mhdState.terminalEmployeeName || '').trim();
  mhdState.addRetterBoxCandidate = typeof uiCallbacks.addRetterBoxCandidate === 'function' ? uiCallbacks.addRetterBoxCandidate : mhdState.addRetterBoxCandidate;
  if (!mhdState.initialized) {
    initMhdSubnavAndSearch();
    initMhdAdminSearch();
    initMhdArchiveButton();
    bindMhdCardActions();
    bindUtilityDialogActions();
    bindReceivingControls();
    bindMhdToolbar();
    bindMhdStammdatenModal();
    loadVpeMasterFromCsv();
    refreshMhdSlaIndicators();
    mhdState.initialized = true;
  }
  void refreshSharedProductMaster();
  applyReceivingCategoryOptions();
  applyMhdCategoryFilterOptions();
  updateMhdAdminSearchVisibility(isOfficeUser());
  renderReceivingStatus();
  refreshMhdSlaIndicators();
  if (canStartMhdFirestoreLiveSync() && isFirebaseReady()) {
    startMhdLiveSync();
  } else {
    // Noch kein Auth/Firebase: Ladezustand statt vorzeitiger Leermeldung.
    mhdState.pendingCloudSync = true;
    markMhdCloudSyncLoading();
    renderMhdList();
  }
  restoreMhdDraftFields();
  window.refreshMhdMonitorCards = renderMhdList;
}

export function refreshMhdMonitorCards() {
  renderMhdList();
}

export function startMhdLiveSync() {
  hydrateMhdFromLocalSnapshot();
  if (!canStartMhdFirestoreLiveSync()) {
    mhdState.pendingCloudSync = true;
    markMhdCloudSyncLoading();
    renderMhdList();
    return;
  }
  void refreshSharedProductMaster();
  loadMhdFromCloud();
  subscribeToPendingDeliveryDrafts();
}
function restoreMhdDraftFields() {
  const fields = ['manual-barcode-input', ...RECEIVING_FORM_IDS];
  const container = document.getElementById('mhd-items-container');
  if (container) {
    container.querySelectorAll('input, textarea, select').forEach((el) => {
      if (el.id) fields.push(el.id);
    });
  }
  mhdState.restoreDraftFields(fields);
}
export async function activateMhdTab() {
  window.expireProfileSessionIfIdle?.();
  await window.ensureInventoryProfileSessionForTab?.('mhd');
  hydrateMhdFromLocalSnapshot();
  loadDiscountMatrix(getGlobalTenantId())
    .then(() => renderMhdList())
    .catch((err) => console.warn('[CharcuLogic Rabatt] Matrix-Refresh übersprungen:', err));
  applyMhdCategoryFilterOptions();
  if (
    mhdState.pendingCloudSync
    || mhdState.cloudSyncStatus === 'loading'
    || mhdState.cloudSyncStatus === 'idle'
    || !mhdState.unsubscribe
  ) {
    startMhdLiveSync();
  } else {
    renderMhdList();
  }
  restoreMhdDraftFields();
}
export async function activateReceivingTab() {
  const runStep = async (label, step) => {
    try {
      await step();
    } catch (err) {
      console.warn(`[CharcuLogic MHD] Receiving-Tab Schritt fehlgeschlagen (${label}):`, err);
    }
  };

  await runStep('profile-idle', async () => {
    window.expireProfileSessionIfIdle?.();
  });
  await runStep('profile-gatekeeper', async () => {
    await window.showReceivingProfileGatekeeperIfNeeded?.();
  });
  await runStep('layout', () => {
    applyReceivingMetzgereiVisibility(window.BRANDING || {});
    ensureReceivingFormDefaults();
  });
  await runStep('draft-sync', () => {
    subscribeToPendingDeliveryDrafts();
    updateManualBarcodeFallback();
  });
  await runStep('ui-refresh', () => {
    refreshReceivingTabUiSafe();
  });
  await runStep('shared-master', () => refreshSharedProductMaster());
  await runStep('draft-load', async () => {
    if (!activeEditingDraftId) {
      await loadDeliveryDraftFromIndexedDB();
    }
  });
  await runStep('draft-restore', () => {
    restoreMhdDraftFields();
  });
}
export function handleMhdBarcodeScan(decodedText, scanExtras = null) {
  processScannedBarcode(decodedText, 'camera', scanExtras);
}
export function handleMhdScannerStatus({ status } = {}) { updateManualBarcodeFallback(); if (status) renderReceivingStatus({ status }); }
export function resetMhdScanState(options) { resetScanState(options); }
export function getMhdProducts() { return [...mhdState.products]; }
export function refreshReceivingTabUiSafe() {
  try {
    applyReceivingCategoryOptions();
    ensureKaeseThekeQtyToggle();
    applyLastReceivingHeadCategory();
    updateReceivingQtyFieldUi();
    updateReceivingTemperatureFieldUi();
    updateReceivingSaveButtonState();
    renderReceivingStatus();
  } catch (err) {
    console.warn('[CharcuLogic MHD] Wareneingang-Oberfläche konnte nicht aktualisiert werden:', err);
  }
}

function getCurrentDeliveryItems() {
  return Array.isArray(currentDeliveryItems) ? currentDeliveryItems.slice() : [];
}

function adjustCurrentDeliveryItemQuantity(itemId, quantity) {
  const qty = Number(quantity);
  if (!itemId || !Number.isFinite(qty) || qty <= 0) return false;
  const item = currentDeliveryItems.find((row) => row.id === itemId);
  if (!item) return false;
  const rounded = item.qtyUnit === 'Stk' ? Math.max(1, Math.round(qty)) : Math.round(qty * 100) / 100;
  item.qtyValue = rounded;
  item.qtyKg = rounded;
  renderDeliveryItemsTable();
  updateReceivingSaveButtonState();
  persistDeliveryDraftToIndexedDB();
  return true;
}

function setCurrentDeliveryItemMhd(itemId, isoDate) {
  const iso = parseGermanDateToIso(isoDate) || String(isoDate || '').slice(0, 10);
  if (!itemId || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const item = currentDeliveryItems.find((row) => row.id === itemId);
  if (!item) return false;
  item.mhdDate = iso;
  renderDeliveryItemsTable();
  updateReceivingSaveButtonState();
  persistDeliveryDraftToIndexedDB();
  return true;
}

function adjustCurrentDeliveryItemMhdByDays(itemId, days) {
  const item = currentDeliveryItems.find((row) => row.id === itemId);
  if (!item) return false;
  const base = item.mhdDate || new Date().toISOString().slice(0, 10);
  const next = shiftIsoDateByDays(base, days);
  if (!next) return false;
  return setCurrentDeliveryItemMhd(itemId, next);
}

export {
  checkMhdAnomaly,
  ensureMhdDatePlausible,
  finalizeDelivery,
  adjustCurrentDeliveryItemQuantity,
  bumpCurrentDeliveryItemQuantity,
  adjustCurrentDeliveryItemMhdByDays,
  setCurrentDeliveryItemMhd,
  getCurrentDeliveryItems,
  importMhdBestandToCloud,
  loadMhdFromCloud,
  renderMhdList,
  saveDeliveryDraft,
  saveManualReceiving,
  saveProductMaster,
  showMhdAnomalyWarning,
  showScannerQuickAdjust,
  hideScannerQuickAdjust,
  syncMhdSaveBarKeyboardOffset,
  bindMhdSaveBarViewportSync,
  closeMhdQtyNumpad,
  openMhdQtyNumpad,
  closeReceivingQtyNumpad,
  closeReceivingMhdEditor,
};
