// Synthetic storage for unit tests. Browser integration uses real handles and IndexedDB.
global.window = {};
require('../vault-common.js');
const tables = new Map();
const table = name => {
  if (!tables.has(name)) tables.set(name,new Map());
  return tables.get(name);
};
Object.assign(window.vaultCommon.records,{
  get: async (name,key) => table(name).get(JSON.stringify(key)),
  put: async (name,key,value) => table(name).set(JSON.stringify(key),value),
  all: async name => Array.from(table(name).values()),
  remove: async (name,key) => table(name).delete(JSON.stringify(key))
});
