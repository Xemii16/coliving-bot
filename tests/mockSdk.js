// Lightweight in-memory mock of tgcloud `sdk` and `sdk/db` for automated testing.

function makeColBuilder(dbName) {
  let defaultVal = undefined;
  let isPk = false;
  let isAutoInc = false;
  const builder = {
    __colBuilder: true,
    dbName,
    primaryKey(opts) {
      isPk = true;
      isAutoInc = Boolean(opts?.autoIncrement);
      return builder;
    },
    unique() { return builder; },
    notNull() { return builder; },
    default(v) {
      defaultVal = v;
      return builder;
    },
    build(tableName, key) {
      return {
        __col: true,
        table: tableName,
        key,
        name: dbName || key,
        getDefault() {
          if (defaultVal && defaultVal.__sql) {
            if (defaultVal.text.includes('unixepoch')) return Math.floor(Date.now() / 1000);
            return null;
          }
          return Array.isArray(defaultVal) ? defaultVal.slice() : defaultVal;
        },
        isPk() { return isPk; },
        isAutoInc() { return isAutoInc; },
      };
    },
  };
  return builder;
}

export function table(name, columnsDef, extrasFn) {
  const tbl = { __table: name, __cols: {} };
  for (const [jsKey, colBuilder] of Object.entries(columnsDef)) {
    const col = colBuilder.build(name, jsKey);
    tbl.__cols[jsKey] = col;
    tbl[jsKey] = col;
  }
  if (typeof extrasFn === 'function') {
    extrasFn(tbl);
  }
  return tbl;
}

export const integer = (dbName) => makeColBuilder(dbName);
export const text = (dbName) => makeColBuilder(dbName);
export const real = (dbName) => makeColBuilder(dbName);
export const float = real;
export const numeric = real;
export const boolean = (dbName) => makeColBuilder(dbName);
export const json = (dbName) => makeColBuilder(dbName);
export const index = (name) => ({ on: () => ({ name, where: () => ({ name }) }) });
export const uniqueIndex = index;
export const check = () => ({});
export const sql = (strings, ...values) => ({
  __sql: true,
  text: strings.join('?'),
  values,
});

// Condition builders
export const eq = (col, val) => ({ op: 'eq', col, val });
export const ne = (col, val) => ({ op: 'ne', col, val });
export const gt = (col, val) => ({ op: 'gt', col, val });
export const gte = (col, val) => ({ op: 'gte', col, val });
export const lt = (col, val) => ({ op: 'lt', col, val });
export const lte = (col, val) => ({ op: 'lte', col, val });
export const inArray = (col, arr) => ({ op: 'in', col, val: arr });
export const and = (...conds) => ({ op: 'and', conds: conds.filter(Boolean) });
export const or = (...conds) => ({ op: 'or', conds: conds.filter(Boolean) });
export const asc = (col) => ({ dir: 'asc', col });
export const desc = (col) => ({ dir: 'desc', col });

function evalCond(row, cond) {
  if (!cond) return true;
  if (cond.op === 'and') return cond.conds.every((c) => evalCond(row, c));
  if (cond.op === 'or') return cond.conds.some((c) => evalCond(row, c));
  const val = row[cond.col.key];
  if (cond.op === 'eq') return val === cond.val;
  if (cond.op === 'ne') return val !== cond.val;
  if (cond.op === 'gt') return val > cond.val;
  if (cond.op === 'gte') return val >= cond.val;
  if (cond.op === 'lt') return val < cond.val;
  if (cond.op === 'lte') return val <= cond.val;
  if (cond.op === 'in') return Array.isArray(cond.val) && cond.val.includes(val);
  return true;
}

function cloneRow(row) {
  return structuredClone(row);
}

// In-memory store state
const store = {
  tables: new Map(), // name -> { rows: [], seq: 1 }
  kv: new Map(),
  cache: new Map(),
  apiCalls: [],
  apiHandler: null,
  nextMsgId: 100,
};

function getTblStore(name) {
  if (!store.tables.has(name)) {
    store.tables.set(name, { rows: [], seq: 1 });
  }
  return store.tables.get(name);
}

export function resetMockState({ apiHandler = null } = {}) {
  store.tables.clear();
  store.kv.clear();
  store.cache.clear();
  store.apiCalls.length = 0;
  store.apiHandler = apiHandler;
  store.nextMsgId = 100;
}

export function getApiCalls(method = null) {
  return method ? store.apiCalls.filter((c) => c.method === method) : store.apiCalls;
}

export const db = {
  select() {
    let target = null;
    let cond = null;
    let orderings = [];
    let lim = null;

    const builder = {
      from(tbl) { target = tbl; return builder; },
      where(...conds) { cond = conds.length > 1 ? and(...conds) : conds[0]; return builder; },
      orderBy(...ords) { orderings = ords; return builder; },
      limit(n) { lim = n; return builder; },
      async all() {
        const ts = getTblStore(target.__table);
        let res = ts.rows.filter((r) => evalCond(r, cond));
        if (orderings.length) {
          res = res.slice().sort((a, b) => {
            for (const o of orderings) {
              const av = a[o.col.key];
              const bv = b[o.col.key];
              if (av === bv) continue;
              const cmp = av < bv ? -1 : 1;
              return o.dir === 'desc' ? -cmp : cmp;
            }
            return 0;
          });
        }
        if (lim !== null) res = res.slice(0, lim);
        return res.map(cloneRow);
      },
      async get() {
        const rows = await builder.all();
        return rows[0] ?? null;
      },
      then(resolve, reject) {
        return builder.all().then(resolve, reject);
      },
    };
    return builder;
  },

  insert(tbl) {
    let vals = [];
    let hasReturning = false;

    const builder = {
      values(v) {
        vals = Array.isArray(v) ? v : [v];
        return builder;
      },
      returning() {
        hasReturning = true;
        return builder;
      },
      async run() {
        const ts = getTblStore(tbl.__table);
        const inserted = [];
        for (const item of vals) {
          const row = {};
          for (const [k, col] of Object.entries(tbl.__cols)) {
            if (item[k] !== undefined) {
              row[k] = structuredClone(item[k]);
            } else if (col.isAutoInc()) {
              row[k] = ts.seq++;
            } else {
              const def = col.getDefault();
              row[k] = def !== undefined ? structuredClone(def) : null;
            }
          }
          ts.rows.push(row);
          inserted.push(cloneRow(row));
        }
        if (hasReturning) return inserted;
        return {
          rowsAffected: inserted.length,
          lastInsertRowid: inserted.length ? inserted[inserted.length - 1].id ?? 0 : 0,
          rows: [],
        };
      },
      then(resolve, reject) {
        return builder.run().then(resolve, reject);
      },
    };
    return builder;
  },

  update(tbl) {
    let patch = {};
    let cond = null;

    const builder = {
      set(p) { patch = p; return builder; },
      where(...conds) { cond = conds.length > 1 ? and(...conds) : conds[0]; return builder; },
      async run() {
        const ts = getTblStore(tbl.__table);
        let affected = 0;
        for (const row of ts.rows) {
          if (evalCond(row, cond)) {
            for (const [k, v] of Object.entries(patch)) {
              row[k] = structuredClone(v);
            }
            affected += 1;
          }
        }
        return { rowsAffected: affected, lastInsertRowid: 0, rows: [] };
      },
      then(resolve, reject) {
        return builder.run().then(resolve, reject);
      },
    };
    return builder;
  },

  delete(tbl) {
    let cond = null;
    const builder = {
      where(...conds) { cond = conds.length > 1 ? and(...conds) : conds[0]; return builder; },
      async run() {
        const ts = getTblStore(tbl.__table);
        const before = ts.rows.length;
        ts.rows = ts.rows.filter((r) => !evalCond(r, cond));
        return { rowsAffected: before - ts.rows.length, lastInsertRowid: 0, rows: [] };
      },
      then(resolve, reject) {
        return builder.run().then(resolve, reject);
      },
    };
    return builder;
  },
};

export const kv = {
  async get(key) {
    return store.kv.has(key) ? structuredClone(store.kv.get(key)) : null;
  },
  async set(key, value) {
    store.kv.set(key, structuredClone(value));
    return true;
  },
  async delete(key) {
    return store.kv.delete(key);
  },
};

export const cache = {
  async get(key) {
    return store.cache.has(key) ? structuredClone(store.cache.get(key)) : null;
  },
  async set(key, value) {
    store.cache.set(key, structuredClone(value));
    return true;
  },
  async delete(key) {
    return store.cache.delete(key);
  },
};

export const api = new Proxy({}, {
  get(_target, method) {
    return async (params = {}) => {
      store.apiCalls.push({ method, params: structuredClone(params) });
      if (store.apiHandler) {
        const handled = await store.apiHandler(method, params);
        if (handled !== undefined) return handled;
      }
      if (method === 'getMe') {
        return { id: 999, is_bot: true, username: 'test_coliving_bot' };
      }
      if (method === 'sendMessage' || method === 'editMessageText') {
        return { message_id: params.message_id || store.nextMsgId++, chat: { id: params.chat_id } };
      }
      if (method === 'answerCallbackQuery') return true;
      if (method === 'getChatAdministrators') return [];
      if (method === 'getChatMember') return { status: 'member' };
      return true;
    };
  },
});

export class BotApiError extends Error {
  constructor(code, description, parameters = {}) {
    super(description);
    this.code = code;
    this.description = description;
    this.parameters = parameters;
  }
}

export const tasks = { async enqueue() {} };
export default db;
