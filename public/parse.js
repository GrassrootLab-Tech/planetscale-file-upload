// Turns a Modisoft Excel/CSV export into rows that match the PlanetScale tables.
// Works on the array-of-arrays produced by SheetJS: XLSX.utils.sheet_to_json(ws, {header:1, raw:true, defval:''})

const STORES = [
  'BajwaBrothersLLC', 'BOULDER GS LLC', 'Zuni GS LLC', 'LITTLETON GS LLC', 'COLFAX GS LLC',
  'CHEYENNEGSLLC', 'HAWK GS LLC', 'WHEAT GS LLC', 'CEDAR GS LLC', 'YAMPASINCLAIR',
];

// header label in the export (normalized: lowercase letters/digits only) -> [db column, type]
const REPORTS = {
  item_sales: {
    label: 'Item sales (monthly)', period: 'month', key: 'scancode',
    cols: {
      storename: null, scancode: ['scan_code', 'text'], description: ['description', 'text'],
      department: ['department', 'text'], qtysold: ['qty_sold', 'num'], cost: ['cost', 'num'],
      retail: ['retail', 'num'], totalretail: ['total_retail', 'num'], margin: ['margin', 'num'],
      profit: ['profit', 'num'],
    },
  },
  daily_sales: { label: 'Daily sales (item sales for one day)', period: 'day', key: 'scancode' },
  department_sales: {
    label: 'Department sales', period: 'month', key: 'department',
    cols: {
      department: ['sub_category', 'text'], qtysold: ['qty_sold', 'num'], avgcost: ['avg_cost', 'num'],
      avgretail: ['avg_retail', 'num'], poscost: ['pos_cost', 'num'], posretail: ['pos_retail', 'num'],
      promotion: ['promotion', 'num'], discount: ['discount', 'num'], margin: ['margin_pct', 'num'],
      profit: ['profit', 'num'],
    },
  },
  fuel_sales: {
    label: 'Fuel sales', period: 'month', key: 'fueltype',
    cols: {
      id: null, date: ['sale_date', 'date'], fueltype: ['fuel_type', 'text'],
      gallonssold: ['gallons_sold', 'num'], gallonsdelvrd: ['gallons_delivered', 'num'],
      gallonsdelivered: ['gallons_delivered', 'num'], amountsold: ['amount_sold', 'num'],
    },
  },
  category_sales: {
    label: 'Category sales', period: 'month', key: 'category',
    cols: {
      category: ['category', 'text'], qtysold: ['qty_sold', 'num'], poscost: ['pos_cost', 'num'],
      posretail: ['pos_retail', 'num'], promotion: ['promotion', 'num'], discount: ['discount', 'num'],
      margin: ['margin_pct', 'num'], profit: ['profit', 'num'],
    },
  },
  inventory: {
    label: 'Inventory', period: 'month', key: 'scancode',
    cols: {
      scancode: ['scan_code', 'text'], description: ['description', 'text'], beginv: ['beg_inv', 'num'],
      purchaseqty: ['purchase_qty', 'num'], soldqty: ['sold_qty', 'num'], endingcount: ['ending_count', 'num'],
      inventorycount: ['inventory_count', 'num'], overshortcount: ['over_short_count', 'num'],
      currentqty: ['current_qty', 'num'], cost: ['cost', 'num'], retail: ['retail', 'num'],
      margin: ['margin_pct', 'num'],
    },
  },
  promotions: {
    label: 'Promotions', period: 'month', key: 'promotionname',
    cols: {
      promotionname: ['promotion_name', 'text'], promotiondesc: ['promotion_desc', 'text'],
      startdate: ['start_date', 'date'], enddate: ['end_date', 'date'], qtysold: ['qty_sold', 'int'],
      cost: ['cost', 'num'], retail: ['retail', 'num'], promodiscount: null, margin: ['margin_pct', 'num'],
      profit: ['profit', 'num'],
    },
  },
};
REPORTS.daily_sales.cols = REPORTS.item_sales.cols;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const norm = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const txt = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const pad = (n) => String(n).padStart(2, '0');

function cleanNumber(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).replace(/[$,%\s]/g, '');
  if (/^\(.*\)$/.test(s)) s = '-' + s.slice(1, -1);
  if (s === '' || s === '-') return null;
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`"${v}" is not a number`);
  return n;
}

// Excel serial number or text like 10/31/2026 -> 'YYYY-MM-DD'
function cleanDate(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (typeof v === 'number') {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${pad(m[1])}-${pad(m[2])}`;
  throw new Error(`"${v}" is not a date`);
}

// Reads the store name and date range from the title lines above the table.
function readMeta(aoa, headerIdx) {
  const meta = { store: null, from: null, to: null };
  for (let i = 0; i < headerIdx; i++) {
    for (const cell of aoa[i]) {
      const s = txt(cell);
      if (!s) continue;
      const dates = [...s.matchAll(/([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{4})/g)]
        .map((m) => ({ y: +m[3], m: MONTHS.indexOf(m[1].toLowerCase()) + 1, d: +m[2] }))
        .filter((d) => d.m > 0);
      if (dates.length) { meta.from = dates[0]; meta.to = dates[dates.length - 1]; continue; }
      if (s.includes(',') && !meta.store) meta.store = s.split(',')[0].trim();
    }
  }
  return meta;
}

function parseReport(aoa, table) {
  const rep = REPORTS[table];
  if (!rep) throw new Error('Unknown report type');
  const known = Object.keys(rep.cols);

  // Header row = first row where most cells are known column labels and the key column is present.
  const headerIdx = aoa.findIndex((r) => {
    const labels = r.map(norm).filter(Boolean);
    return labels.includes(rep.key) && labels.filter((l) => known.includes(l)).length >= Math.min(4, known.length);
  });
  if (headerIdx < 0) {
    throw new Error(`This doesn't look like a "${rep.label}" export (couldn't find its column headings).`);
  }
  const header = aoa[headerIdx].map(norm);
  const colIdx = {};
  header.forEach((h, i) => { if (rep.cols[h] && colIdx[h] === undefined) colIdx[h] = i; });
  const keyIdx = colIdx[rep.key];
  const meta = readMeta(aoa, headerIdx);

  // Department report: the group ("Lottery", "Grocery") sits one column left of "Department".
  const groupIdx = table === 'department_sales' ? keyIdx - 1 : -1;
  let group = null;

  const rows = [];
  const skipped = [];
  for (let i = headerIdx + 1; i < aoa.length; i++) {
    const r = aoa[i];
    if (!r || r.every((c) => txt(c) === '')) continue;
    const key = txt(r[keyIdx]);
    const rowText = r.map(txt).filter(Boolean);
    if (groupIdx >= 0) {
      const g = txt(r[groupIdx]);
      if (g && !key && !/total/i.test(g)) { group = g; continue; }
    }
    if (!key) { skipped.push(i + 1); continue; } // store-name lines, Total / Sub-Total lines
    if (/^(sub-?\s*)?total/i.test(key) || norm(key) === rep.key) { skipped.push(i + 1); continue; }
    if (store_like(rowText)) { skipped.push(i + 1); continue; }

    const out = {};
    for (const [label, idx] of Object.entries(colIdx)) {
      const [col, type] = rep.cols[label];
      const v = r[idx];
      try {
        if (type === 'num') out[col] = cleanNumber(v);
        else if (type === 'int') { const n = cleanNumber(v); out[col] = n === null ? null : Math.round(n); }
        else if (type === 'date') out[col] = cleanDate(v);
        else out[col] = txt(v) || null;
      } catch (e) {
        throw new Error(`Row ${i + 1}, column "${aoa[headerIdx][idx]}": ${e.message}`);
      }
    }
    if (groupIdx >= 0) out.department = group;
    rows.push(out);
  }
  if (!rows.length) throw new Error('No data rows were found in this file.');
  // Store name from a "Store Name" column if the title didn't have one.
  if (!meta.store && colIdx.storename !== undefined) meta.store = txt(aoa[headerIdx + 1][colIdx.storename]);
  return { rows, meta, skipped, headerRow: headerIdx + 1 };
}

function store_like(cells) { return cells.length === 1 && STORES.some((s) => norm(s) === norm(cells[0])); }

if (typeof module !== 'undefined') module.exports = { STORES, REPORTS, parseReport, cleanNumber, cleanDate, norm };
