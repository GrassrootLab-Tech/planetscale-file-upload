// POST /api/upload  { table, store, month: 'YYYY-MM', day?: 'YYYY-MM-DD', rows: [...] }
// Deletes that store's existing rows for the period, then inserts the new rows, in ONE transaction.
const { Client } = require('pg');

const STORES = [
  'BajwaBrothersLLC', 'BOULDER GS LLC', 'Zuni GS LLC', 'LITTLETON GS LLC', 'COLFAX GS LLC',
  'CHEYENNEGSLLC', 'HAWK GS LLC', 'WHEAT GS LLC', 'CEDAR GS LLC', 'YAMPASINCLAIR',
];

// New rows get the full month name ("October"). Existing rows use mixed spellings
// ("October", "oct", "sept", "june"...), so deletes match every spelling of the month.
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

const ITEM_COLS = ['scan_code', 'description', 'department', 'qty_sold', 'cost', 'retail', 'total_retail', 'margin', 'profit'];
// Allowed data columns per table + names of its month/year columns.
const TABLES = {
  item_sales: { cols: ITEM_COLS, m: 'month', y: 'year', saleDate: true },
  daily_sales: { cols: ITEM_COLS, m: 'month', y: 'year', saleDate: true },
  department_sales: { cols: ['department', 'sub_category', 'qty_sold', 'avg_cost', 'avg_retail', 'pos_cost', 'pos_retail', 'promotion', 'discount', 'margin_pct', 'profit'], m: 'month', y: 'year' },
  fuel_sales: { cols: ['sale_date', 'fuel_type', 'gallons_sold', 'gallons_delivered', 'amount_sold'], m: 'month', y: 'year' },
  category_sales: { cols: ['category', 'qty_sold', 'pos_cost', 'pos_retail', 'promotion', 'discount', 'margin_pct', 'profit'], m: 'report_month', y: 'report_year' },
  inventory: { cols: ['scan_code', 'description', 'beg_inv', 'purchase_qty', 'sold_qty', 'ending_count', 'inventory_count', 'over_short_count', 'current_qty', 'cost', 'retail', 'margin_pct'], m: 'report_month', y: 'report_year' },
  promotions: { cols: ['promotion_name', 'promotion_desc', 'start_date', 'end_date', 'qty_sold', 'cost', 'retail', 'margin_pct', 'profit'], m: 'report_month', y: 'report_year' },
};

const reply = (status, body) => ({
  statusCode: status,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const monthText = (m) => MONTH_NAMES[m - 1];

// All lowercase spellings that mean this month: "october", "oct", "10", "010"; September also "sept".
function monthSpellings(m) {
  const full = MONTH_NAMES[m - 1].toLowerCase();
  const s = new Set([full, full.slice(0, 3), String(m), String(m).padStart(2, '0')]);
  if (m === 9) s.add('sept');
  return [...s];
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Use POST' });
  if (!process.env.DATABASE_URL) return reply(500, { error: 'Server is missing DATABASE_URL. Nothing was saved.' });

  let body;
  try { body = JSON.parse(event.body); } catch { return reply(400, { error: 'Bad request. Nothing was saved.' }); }
  const { table, store, month, day, rows } = body;
  const t = TABLES[table];
  if (!t) return reply(400, { error: 'Unknown report type. Nothing was saved.' });
  if (!STORES.includes(store)) return reply(400, { error: 'Unknown store. Nothing was saved.' });
  const mm = /^(\d{4})-(\d{2})$/.exec(month || '');
  if (!mm) return reply(400, { error: 'Pick a month. Nothing was saved.' });
  const year = +mm[1], mon = +mm[2];
  if (table === 'daily_sales' && !/^\d{4}-\d{2}-\d{2}$/.test(day || '')) {
    return reply(400, { error: 'Daily sales needs a date. Nothing was saved.' });
  }
  if (!Array.isArray(rows) || rows.length === 0) return reply(400, { error: 'No rows to save. Nothing was saved.' });

  // Monthly item sales: 1st of the month (same as the latest n8n loads; lets the unique key block
  // duplicate items within a month). Daily: the chosen day.
  const saleDate = table === 'daily_sales' ? day : `${month}-01`;
  const cols = ['store_name', ...t.cols, t.m, t.y];
  if (t.saleDate) cols.splice(cols.length - 2, 0, 'sale_date');
  const values = rows.map((r) => {
    const v = [store, ...t.cols.map((c) => (r[c] === undefined || r[c] === '' ? null : r[c]))];
    if (t.saleDate) v.push(saleDate);
    v.push(monthText(mon), year);
    return v;
  });

  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: true } });
  try {
    await client.connect();
    await client.query('BEGIN');
    const del = table === 'daily_sales'
      ? await client.query('DELETE FROM daily_sales WHERE store_name = $1 AND sale_date = $2', [store, day])
      : await client.query(
        `DELETE FROM ${table} WHERE store_name = $1 AND lower(trim(${t.m})) = ANY($2) AND ${t.y} = $3`,
        [store, monthSpellings(mon), year]);

    const chunk = Math.floor(30000 / cols.length);
    for (let i = 0; i < values.length; i += chunk) {
      const part = values.slice(i, i + chunk);
      const params = [];
      const tuples = part.map((v) => `(${v.map((x) => { params.push(x); return `$${params.length}`; }).join(',')})`);
      await client.query(`INSERT INTO ${table} (${cols.join(',')}) VALUES ${tuples.join(',')}`, params);
    }
    await client.query('COMMIT');
    return reply(200, { inserted: values.length, replaced: del.rowCount });
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* connection may be gone */ }
    let msg = e.message;
    if (e.code === '23505') msg = `Duplicate rows (${e.constraint}). The file may contain the same item twice.`;
    return reply(500, { error: `Upload failed. Nothing was saved. (${msg})` });
  } finally {
    await client.end().catch(() => {});
  }
};
