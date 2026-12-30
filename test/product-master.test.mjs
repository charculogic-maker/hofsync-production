import assert from 'node:assert/strict';
import {
  buildProductMasterDoc,
  getProductMasterStorageKey,
  readLocalProductMaster,
  writeLocalProductMasterEntry,
} from '../web/product-master.js';

function installLocalStorageStub() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
  return store;
}

describe('product master tenant cache', () => {
  beforeEach(() => {
    installLocalStorageStub();
  });

  it('scopes local EAN names per tenant', () => {
    writeLocalProductMasterEntry({
      tenantId: 'tenant_a',
      ean: '4006040007999',
      name: 'Tenant A Creme',
    });
    writeLocalProductMasterEntry({
      tenantId: 'tenant_b',
      ean: '4006040007999',
      name: 'Tenant B Creme',
    });

    assert.equal(
      readLocalProductMaster('tenant_a')['4006040007999'].name,
      'Tenant A Creme',
    );
    assert.equal(
      readLocalProductMaster('tenant_b')['4006040007999'].name,
      'Tenant B Creme',
    );
    assert.equal(getProductMasterStorageKey('Tenant_A'), 'charculogic.productMaster.v1.tenant_a');
  });

  it('does not clear supplier when Wareneingang learns an article without supplier', () => {
    const doc = buildProductMasterDoc('tenant_a', {
      ean: '4006040007999',
      name: 'Bionella',
      category: 'Trockenware',
    }, 'Paddy');

    assert.ok(!Object.prototype.hasOwnProperty.call(doc, 'supplier'));
  });
});
