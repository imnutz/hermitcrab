// Run: node cs-14550/check.cjs. No SDK download or ingestion requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(`${__dirname}/index.html`, 'utf8');
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]);

class Element {
  constructor() {
    this.disabled = false;
    this.value = '';
    this.textContent = '';
    this.selectedIndex = 0;
    this.children = [];
    this.listeners = {};
  }
  addEventListener(name, handler) { this.listeners[name] = handler; }
  setAttribute(name, value) { this[name] = value; }
  replaceChildren(...children) { this.children = children; this.selectedIndex = 0; }
  append(child) { this.children.push(child); }
  add(child) { this.append(child); }
  querySelector() { return this.button ||= new Element(); }
}

function page(storage = new Map(), harStorage = new Map(), legacyStorage = new Map()) {
  const elements = {};
  const get = selector => elements[selector] ||= new Element();
  get('#send').disabled = true;
  const windowEvents = {};
  const documentEvents = {};
  const navigation = { reloads: 0 };
  const indexedDB = {
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = {
          createObjectStore() {},
          transaction() {
            const tx = {};
            const result = operation => {
              const read = {};
              queueMicrotask(() => {
                try {
                  read.result = operation();
                  tx.oncomplete?.();
                } catch (error) {
                  tx.error = error;
                  tx.onerror?.();
                }
              });
              return read;
            };
            tx.objectStore = () => ({
              get: key => result(() => harStorage.get(key)),
              put: (value, key) => result(() => { harStorage.set(key, value); return key; }),
              delete: key => result(() => { harStorage.delete(key); })
            });
            return tx;
          },
          close() {}
        };
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    }
  };
  const context = vm.createContext({
    URL,
    location: { reload: () => { navigation.reloads++; } },
    document: {
      cookie: '',
      querySelector: get,
      createElement: () => new Element(),
      location: { protocol: 'https:' },
      addEventListener: (name, handler) => { documentEvents[name] = handler; },
      getElementsByTagName: () => [{ parentNode: { insertBefore() {} } }]
    },
    sessionStorage: {
      getItem: key => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key)
    },
    localStorage: { removeItem: key => legacyStorage.delete(key) },
    indexedDB,
    Option: function (text, value) { this.textContent = text; this.value = value; },
    addEventListener: (name, handler) => { windowEvents[name] = handler; }
  });
  context.window = context;
  scripts.forEach(script => vm.runInContext(script, context));
  return { get, context, windowEvents, documentEvents, storage, harStorage, navigation };
}

const record = { action: 'click', td_user_agent: 'captured Android', td_custom11: 'keep this value' };
const entry = (status, event = record, table = 'click_events') => ({
  request: {
    method: 'POST',
    url: `https://ap03.records.in.treasuredata.com/d0_tdtag/${table}?modified=123`,
    postData: { text: JSON.stringify({ events: [event] }) }
  },
  response: { status }
});
const har = { log: { entries: [entry(200, { action: 'other' }), entry(403), entry(403, record, 'd_rawdata_all_1'), entry(403, { action: 'third' }), entry(403, { action: 'fourth' })] } };
async function load(get, data = har) {
  get('#har-file').files = [{ name: 'synthetic.har', text: async () => JSON.stringify(data) }];
  await get('#har-file').listeners.change();
}
const writeKeyPrefix = html.match(/const writeKeyPrefix = '([^']+)'/)[1];
const keySuffix = 'abcdef1234567890abcdef1234567890';
const fullWriteKey = writeKeyPrefix + keySuffix;
assert.doesNotMatch(html, /maxlength=/i, 'Allow a variable-length key suffix');
function initialize(get, suffix = keySuffix) {
  get('#write-key').value = suffix;
  get('#tracker-config').listeners.submit({ preventDefault() {} });
}

(async () => {
  const defaults = page();
  await defaults.documentEvents.DOMContentLoaded();
  assert.equal(defaults.get('#quick-tests').children.length, 3, 'A fresh browser must show three Android links without importing a HAR');
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('defaultAndroidRequests.map(request => request.table)', defaults.context))), ['click_events', 'click_events', 'click_events']);
  let defaultSend;
  let defaultConfig;
  defaults.context.Treasure = class {
    constructor(config) { defaultConfig = config; }
    ready(callback) { callback(); }
    addRecord(table, event, success) { defaultSend = { table, event }; success(); }
  };
  initialize(defaults.get);
  assert.equal(defaultConfig.database, 'kd_test_db', 'Send to the selected schema');
  defaults.get('#quick-tests').children[0].listeners.click({ preventDefault() {} });
  const capturedDefault = vm.runInContext('defaultAndroidRequests[0]', defaults.context);
  assert.equal(capturedDefault.table, 'click_events');
  assert.deepEqual(JSON.parse(JSON.stringify(defaultSend)), { table: 'click_events', event: JSON.parse(capturedDefault.body).events[0] }, 'Send the default event to click_events');

  const { get, context } = page();
  await load(get);
  assert.equal(get('#request-select').selectedIndex, 1, 'Default to the first blocked request for reproduction');
  assert.equal(get('#request-select').children[1].textContent, '#1 · click_events · 403');
  assert.equal(get('#quick-tests').children.length, 3, 'Build three Android links from the loaded HAR');
  assert.equal(get('#send').disabled, true, 'Import must not enable sending before SDK initialization');
  let ready;
  let sent;
  let importedSdkConfig;
  context.Treasure = class {
    constructor(config) { importedSdkConfig = config; }
    ready(callback) { ready = callback; }
    addRecord(table, event, success) { sent = { table, event }; success(); }
  };
  initialize(get);
  assert.equal(get('#send').disabled, true, 'Wait for SDK readiness, not just construction');
  get('#request-select').listeners.change();
  assert.equal(get('#send').disabled, true, 'Changing selection must not bypass readiness');
  ready();
  assert.equal(importedSdkConfig.database, 'kd_test_db', 'Imported HAR events are sent to kd_test_db');
  assert.equal(get('#send').disabled, false);
  assert.equal(get('#quick-tests').children[1]['aria-disabled'], 'false');
  assert.match(get('#sdk-status').textContent, /Write key saved/);
  get('#quick-tests').children[1].listeners.click({ preventDefault() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), { table: 'click_events', event: { action: 'third' } }, 'Replay click_events and ignore other HAR tables');
  sent = undefined;
  get('#send').listeners.click();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), { table: 'click_events', event: record }, 'Preserve captured fields when calling the SDK');
  get('#request-body').value = '{invalid';
  sent = undefined;
  get('#send').listeners.click();
  assert.equal(sent, undefined, 'Invalid JSON must not reach ingestion');

  const blocked = page();
  await load(blocked.get);
  initialize(blocked.get);
  assert.equal(blocked.get('#send').disabled, true, 'The loader stub must never enable sending');
  blocked.windowEvents.error({ target: { src: 'https://cdn.treasuredata.com/sdk/4.4/td.min.js' } });
  assert.match(blocked.get('#sdk-status').textContent, /Could not load/);
  await load(blocked.get);
  assert.equal(blocked.get('#send').disabled, true, 'Reimporting after a CDN error must keep sending disabled');
  assert.equal(blocked.get('#tracker-config').querySelector('button').disabled, true);
  blocked.documentEvents.DOMContentLoaded();
  assert.match(blocked.get('#sdk-status').textContent, /Could not load/, 'Auto-restore must not hide a CDN failure');

  const savedStorage = new Map();
  const savedHar = new Map();
  const initial = page(savedStorage, savedHar);
  await load(initial.get);
  assert.equal(savedHar.get('loaded').name, 'synthetic.har', 'Save the loaded HAR file');
  let initialReady;
  initial.context.Treasure = class { ready(callback) { initialReady = callback; } };
  initialize(initial.get, keySuffix);
  assert.equal(savedStorage.get('cs-14550-write-key'), fullWriteKey, 'Save a full key of arbitrary length for this tab session');
  initialReady();
  const refreshed = page(savedStorage, savedHar);
  let restoredReady;
  let restoredKey;
  refreshed.context.Treasure = class {
    constructor(config) { restoredKey = config.writeKey; }
    ready(callback) { restoredReady = callback; }
    resetUUID() {}
  };
  await refreshed.documentEvents.DOMContentLoaded();
  assert.equal(refreshed.get('#write-key').value, keySuffix);
  assert.equal(restoredKey, fullWriteKey, 'Refresh should initialize the SDK with the saved key');
  assert.equal(refreshed.get('#request-select').children.length, 4, 'Only click_events requests are loaded from the HAR');
  assert.equal(refreshed.get('#request-body').value, JSON.stringify({ events: [record] }), 'Refresh should restore the selected event');
  assert.equal(refreshed.get('#send').disabled, true, 'Restored key must still wait for SDK readiness');
  restoredReady();
  assert.equal(refreshed.get('#send').disabled, false);
  assert.match(refreshed.get('#sdk-status').textContent, /restored from this browser/);
  savedStorage.set('other-page-setting', 'keep');
  await refreshed.get('#clear-har').listeners.click();
  assert.equal(savedHar.has('loaded'), false, 'Clear must remove the saved HAR');
  assert.equal(refreshed.get('#request-select').disabled, true, 'Clear must remove the current request selection');
  assert.equal(refreshed.get('#request-body').value, '');
  assert.equal(refreshed.get('#har-file').value, '');
  assert.equal(savedStorage.get('cs-14550-write-key'), fullWriteKey, 'Clear HAR must leave the write key intact');
  assert.equal(savedStorage.get('other-page-setting'), 'keep', 'Clear HAR must preserve unrelated browser settings');
  assert.equal(refreshed.get('#quick-tests').children.length, 0, 'Clear HAR removes its Android links');
  refreshed.get('#reset-session').listeners.click();
  assert.equal(savedStorage.has('cs-14550-write-key'), false, 'Reset must remove the saved key so a wrong key can be replaced');
  assert.equal(savedStorage.get('other-page-setting'), 'keep', 'Reset must preserve other browser settings');
  assert.equal(refreshed.navigation.reloads, 1);
  const forgotten = page(savedStorage);
  forgotten.documentEvents.DOMContentLoaded();
  assert.equal(forgotten.get('#write-key').disabled, false, 'After resetting and reloading, allow a new key');
  const oldStorage = new Map([['cs-14550-write-key', 'legacy-secret']]);
  const migrated = page(new Map(), new Map(), oldStorage);
  await migrated.documentEvents.DOMContentLoaded();
  assert.equal(oldStorage.has('cs-14550-write-key'), false, 'Remove keys left in persistent storage by the old page');

  const replacing = page();
  await load(replacing.get);
  assert.equal(replacing.get('#quick-tests').children.length, 3);
  await load(replacing.get, { log: { entries: [entry(403, { action: 'replacement' })] } });
  assert.equal(replacing.get('#quick-tests').children.length, 1, 'Loading a new HAR replaces links from the previous file');
  assert.match(replacing.get('#quick-tests').children[0].textContent, /click_events/);

  const sessionStorage = new Map([['cs-14550-write-key', fullWriteKey]]);
  const resetHar = new Map([['loaded', { name: 'synthetic.har', text: JSON.stringify(har) }]]);
  const resetting = page(sessionStorage, resetHar);
  await resetting.get('#reset-session').listeners.click();
  assert.equal(resetting.navigation.reloads, 1, 'Reset SDK session reloads the page');
  assert.equal(resetting.context.document.cookie, 'cs-14550-td=; Max-Age=0; path=/');
  assert.equal(sessionStorage.has('cs-14550-write-key'), false, 'Reset forgets the session key');
  assert.equal(resetHar.has('loaded'), true, 'Reset preserves the saved HAR');
  const resetSdk = page();
  let uuidResets = 0;
  let sdkReadyForReset;
  resetSdk.context.Treasure = class {
    ready(callback) { sdkReadyForReset = callback; }
    resetUUID() { uuidResets++; }
  };
  initialize(resetSdk.get);
  sdkReadyForReset();
  resetSdk.get('#reset-session').listeners.click();
  assert.equal(uuidResets, 1, 'Reset uses the SDK API to create a fresh client ID when initialized');
  assert.equal(resetSdk.storage.has('cs-14550-write-key'), false, 'Reset also forgets the key when the SDK is initialized');
  assert.equal(resetSdk.navigation.reloads, 1);

  for (const outcome of ['success', 'failure', 'throw']) {
    const pending = page();
    let finish;
    let sends = 0;
    pending.context.Treasure = class {
      ready(callback) { callback(); }
      addRecord(table, event, success, failure) {
        sends++;
        if (outcome === 'throw') throw new Error('SDK error');
        finish = outcome === 'success' ? success : () => failure(new Error('rejected'));
      }
    };
    await load(pending.get);
    initialize(pending.get);
    const capturedBody = pending.get('#request-body').value;
    let finishImport;
    let lateImport;
    if (outcome !== 'throw') {
      pending.get('#har-file').files = [{ name: 'late.har', text: () => new Promise(resolve => { finishImport = resolve; }) }];
      lateImport = pending.get('#har-file').listeners.change();
    }
    pending.get('#send').listeners.click();
    if (finish) {
      for (const selector of ['#har-file', '#request-select', '#send', '#reset-session']) {
        assert.equal(pending.get(selector).disabled, true, `${selector} must stay locked while the request is pending`);
      }
      assert.equal(pending.get('#request-body').readOnly, true);
      pending.get('#send').listeners.click();
      pending.get('#request-select').listeners.change();
      await load(pending.get, { log: { entries: [] } });
      assert.equal(sends, 1, 'Do not send a duplicate while waiting');
      finishImport(JSON.stringify({ log: { entries: [entry(200, { action: 'late import' })] } }));
      await lateImport;
      assert.equal(pending.get('#request-body').value, capturedBody, 'Pending request details must stay visible');
      finish();
    }
    for (const selector of ['#har-file', '#request-select', '#send', '#reset-session']) {
      assert.equal(pending.get(selector).disabled, false, `${selector} must unlock after ${outcome}`);
    }
    assert.equal(pending.get('#request-body').readOnly, false);
    assert.match(pending.get('#result').textContent, outcome === 'success' ? /accepted/ : /failed/);
  }
  const clearStorage = new Map();
  const clearing = page(new Map(), clearStorage);
  await load(clearing.get);
  let finishImport;
  clearing.get('#har-file').files = [{ name: 'late.har', text: () => new Promise(resolve => { finishImport = resolve; }) }];
  const lateImport = clearing.get('#har-file').listeners.change();
  await clearing.get('#clear-har').listeners.click();
  finishImport(JSON.stringify({ log: { entries: [entry(403)] } }));
  await lateImport;
  assert.equal(clearStorage.has('loaded'), false, 'An import already reading during Clear must not be saved again');
  assert.equal(clearing.get('#request-select').disabled, true);
  for (const failDelete of [false, true]) {
    const delayed = page();
    await load(delayed.get);
    let ready;
    let finishClear;
    let sends = 0;
    delayed.context.Treasure = class {
      ready(callback) { ready = callback; }
      addRecord() { sends++; }
    };
    initialize(delayed.get);
    const storedHar = delayed.context.storedHar;
    delayed.context.storedHar = (action, value) => action === 'delete'
      ? new Promise((resolve, reject) => {
        finishClear = () => failDelete ? reject(new Error('Storage unavailable')) : storedHar(action, value).then(resolve, reject);
      })
      : storedHar(action, value);
    const clear = delayed.get('#clear-har').listeners.click();
    ready();
    assert.equal(delayed.get('#send').disabled, true, 'SDK readiness must not enable Send while Clear HAR is deleting');
    delayed.get('#send').listeners.click();
    assert.equal(sends, 0, 'No record may be sent while the saved HAR is being cleared');
    finishClear();
    await clear;
    assert.equal(delayed.get('#har-file').disabled, false);
    assert.equal(delayed.get('#send').disabled, !failDelete, 'After Clear, allow sending only if a record remains');
    if (failDelete) assert.match(delayed.get('#har-summary').textContent, /Could not clear/);
  }
  console.log('PASS: key session persistence, HAR-derived Android links and replacement, table replay, HAR clear/reset, SDK readiness, CDN failure, event preservation, invalid JSON, and pending-send locks');
})().catch(error => { console.error(error); process.exitCode = 1; });
