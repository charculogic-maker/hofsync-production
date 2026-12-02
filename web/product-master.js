/**
 * Gemeinsame Artikel-Stammdaten (Name je EAN) für Wareneingang und Protokoll-Korrekturen.
 * Pfad: tenants/{tenantId}/product_master/{ean}
 */
import {
  canonicalTenantId,
  getGlobalTenantId,
  getNamedTenantCollection,
  normalizeTenantId,
} from './tenant-db.js';
import { sanitizeProductName } from './utils.js';
import { addPendingSync } from './sync.js';

export const PRODUCT_MASTER_COLLECTION = 'product_master';
export const PRODUCT_MASTER_STORAGE_KEY = 'charculogic.productMaster.v1';

const DEFAULT_CATEGORY = '📦 Trockenware';
const DEFAULT_DAYS_FRESH = 7;

export function cleanProductEan(raw) {
  return String(raw || '').replace(/\D/g, '');
}

export function getProductMasterStorageKey(tenantId = '') {
  const normalized = normalizeTenantId(tenantId);
  return normalized ? `${PRODUCT_MASTER_STORAGE_KEY}.${normalized}` : '';
}

function resolveLocalTenantId(input = '') {
  if (typeof input === 'string') return canonicalTenantId(input);
  const fromProduct = canonicalTenantId(input?.tenantId || '');
  if (fromProduct) return fromProduct;
  return canonicalTenantId(getGlobalTenantId());
}

function readJsonStorageMap(key) {
  if (!key || typeof localStorage === 'undefined') return {};
  try {
    return JSON.parse(localStorage.getItem(key) || '{}') || {};
  } catch (err) {
    console.warn('[HofSync] Lokale Artikeldaten konnten nicht gelesen werden:', err);
    return {};
  }
}

function writeJsonStorageMap(key, value) {
  if (!key || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value || {}));
  } catch (err) {
    console.warn('[HofSync] Lokale Artikeldaten konnten nicht gespeichert werden:', err);
  }
}

function migrateMatchingLegacyProductMaster(tenantId, storageKey) {
  const normalized = normalizeTenantId(tenantId);
  if (!normalized || !storageKey || storageKey === PRODUCT_MASTER_STORAGE_KEY) return {};
  const target = readJsonStorageMap(storageKey);
  const legacy = readJsonStorageMap(PRODUCT_MASTER_STORAGE_KEY);
  let changed = false;
  Object.entries(legacy).forEach(([ean, entry]) => {
    if (normalizeTenantId(entry?.tenantId || '') !== normalized) return;
    if (target[ean]) return;
    target[ean] = entry;
    changed = true;
  });
  if (changed) writeJsonStorageMap(storageKey, target);
  return target;
}

export function readLocalProductMaster(tenantId = '') {
  const id = resolveLocalTenantId(tenantId);
  const storageKey = getProductMasterStorageKey(id);
  if (!storageKey) return {};
  const current = readJsonStorageMap(storageKey);
  if (Object.keys(current).length) return current;
  return migrateMatchingLegacyProductMaster(id, storageKey);
}

function writeLocalProductMasterMap(tenantId, value) {
  const storageKey = getProductMasterStorageKey(resolveLocalTenantId(tenantId));
  if (!storageKey) return;
  writeJsonStorageMap(storageKey, value);
}

function resolveCategory(product = {}) {
  return String(product.kategorie || product.category || DEFAULT_CATEGORY).trim() || DEFAULT_CATEGORY;
}

function resolveDaysFresh(product = {}) {
  const raw = Number(product.daysFresh ?? product.tage ?? product.resttage);
  if (Number.isFinite(raw) && raw >= 0) return Math.round(raw);
  return DEFAULT_DAYS_FRESH;
}

export function writeLocalProductMasterEntry(product = {}, tenantId = '') {
  const id = resolveLocalTenantId(tenantId || product);
  if (!id) return null;
  const rawId = String(product.barcode || product.ean || product.id || '').trim();
  const barcode = cleanProductEan(rawId) || rawId;
  const name = sanitizeProductName(product.name || product.articleName || product.produkt || '');
  if (!barcode || !name) return null;
  const productMaster = readLocalProductMaster(id);
  const category = resolveCategory(product);
  const entry = {
    tenantId: id,
    id: barcode,
    barcode,
    ean: barcode,
    name,
    articleName: name,
    brand: sanitizeProductName(product.brand || product.marke || ''),
    category,
    kategorie: category,
    daysFresh: resolveDaysFresh(product),
    active: product.active !== false,
    createdAt: product.createdAt || new Date().toISOString(),
  };
  productMaster[barcode] = entry;
  const scanBarcode = cleanProductEan(product.scanBarcode);
  if (scanBarcode && scanBarcode !== barcode) {
    productMaster[scanBarcode] = {
      ...entry,
      barcode: scanBarcode,
      ean: scanBarcode,
      id: scanBarcode,
      einzelBarcode: barcode,
    };
  }
  writeLocalProductMasterMap(id, productMaster);
  return entry;
}

export function buildProductMasterDoc(tenantId, product = {}, editorLabel = '') {
  const rawId = String(product.ean || product.barcode || product.id || '').trim();
  const ean = cleanProductEan(rawId) || rawId;
  const articleName = sanitizeProductName(product.articleName || product.name || product.produkt || '');
  if (!ean || !articleName) return null;
  const category = resolveCategory(product);
  const nowIso = new Date().toISOString();
  return {
    tenantId: String(tenantId || '').trim(),
    id: ean,
    ean,
    articleName,
    name: articleName,
    brand: sanitizeProductName(product.brand || product.marke || ''),
    category,
    kategorie: category,
    daysFresh: resolveDaysFresh(product),
    supplier: sanitizeProductName(product.supplier || product.lieferant || ''),
    active: product.active !== false,
    createdAt: product.createdAt || nowIso,
    updatedAt: nowIso,
    updatedBy: String(editorLabel || product.updatedBy || '').trim(),
  };
}

function queueProductMasterWrite(tenantId, doc) {
  const collectionPath = `tenants/${tenantId}/${PRODUCT_MASTER_COLLECTION}`;
  return addPendingSync({
    _syncType: 'firestore-doc',
    _collectionPath: collectionPath,
    _docId: doc.ean,
    _op: 'set',
    data: doc,
  });
}

export async function persistProductMasterToFirestore(tenantId, product = {}, editorLabel = '') {
  const id = String(tenantId || '').trim();
  const doc = buildProductMasterDoc(id, product, editorLabel);
  if (!id || !doc) return null;
  // Lokal immer zuerst — UI darf nicht auf Firestore warten.
  writeLocalProductMasterEntry(doc, id);

  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (offline) {
    const queued = queueProductMasterWrite(id, doc);
    if (!queued) {
      console.warn('[HofSync] Artikel-Stammdaten: Offline-Queue voll.');
    }
    return { ...doc, queued: true };
  }

  try {
    const col = getNamedTenantCollection(id, PRODUCT_MASTER_COLLECTION);
    await col.doc(doc.ean).set(doc, { merge: true });
    return doc;
  } catch (err) {
    console.warn('[HofSync] Artikel-Stammdaten: Schreibversuch fehlgeschlagen, queue:', err);
    const queued = queueProductMasterWrite(id, doc);
    if (!queued) throw err;
    return { ...doc, queued: true, error: err };
  }
}

function isFirestoreReadDenied(err) {
  const code = String(err?.code || '').toLowerCase();
  const message = String(err?.message || '').toLowerCase();
  return code.includes('permission-denied') || message.includes('permission') || message.includes('insufficient');
}

export async function hydrateProductMasterFromFirestore(tenantId) {
  const id = String(tenantId || '').trim();
  if (!id) return 0;
  try {
    const col = getNamedTenantCollection(id, PRODUCT_MASTER_COLLECTION);
    let snap;
    try {
      snap = await col.get();
    } catch (err) {
      if (isFirestoreReadDenied(err)) {
        console.warn('[HofSync] Artikel-Stammdaten: Lesen durch Firestore-Regeln verweigert. Lokale Daten bleiben aktiv.');
        return 0;
      }
      throw err;
    }
    const local = readLocalProductMaster(id);
    (snap?.docs || []).forEach((docSnap) => {
      const data = docSnap.data ? docSnap.data() : (docSnap || {});
      const ean = cleanProductEan(data.ean || docSnap.id);
      const name = sanitizeProductName(data.articleName || data.name || '');
      if (!ean || !name) return;
      const category = data.category || data.kategorie || DEFAULT_CATEGORY;
      local[ean] = {
        tenantId: id,
        id: ean,
        barcode: ean,
        ean,
        name,
        articleName: name,
        brand: sanitizeProductName(data.brand || ''),
        category,
        kategorie: category,
        daysFresh: resolveDaysFresh(data),
        active: data.active !== false,
        createdAt: data.createdAt || undefined,
      };
    });
    writeLocalProductMasterMap(id, local);
    return (snap?.docs || []).length;
  } catch (err) {
    if (isFirestoreReadDenied(err)) {
      console.warn('[HofSync] Artikel-Stammdaten: Lesen durch Firestore-Regeln verweigert. Lokale Daten bleiben aktiv.');
      return 0;
    }
    console.warn('[HofSync] Gemeinsame Artikeldaten konnten nicht geladen werden:', err);
    return 0;
  }
}
