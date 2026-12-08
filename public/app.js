const $ = (id) => document.getElementById(id);
const MONTH_LABELS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
let parsed = null;

// ---- fill dropdowns
STORES.forEach((s) => $('store').add(new Option(s, s)));
Object.entries(REPORTS).forEach(([t, r]) => $('report').add(new Option(r.label, t)));
const now = new Date();
for (let i = 0; i < 12; i++) {
  const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
  $('month').add(new Option(`${MONTH_LABELS[d.getMonth()]} ${d.getFullYear()}`, `${d.getFullYear()}-${pad(d.getMonth() + 1)}`));
}
$('month').selectedIndex = 1; // last month is the usual upload
$('day').value = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

function show(el, kind, text) { $(el).innerHTML = text ? `<div class="msg ${kind}"></div>` : ''; if (text) $(el).firstChild.textContent = text; }
const isDaily = () => $('report').value === 'daily_sales';

function period() {
  if (isDaily()) { const day = $('day').value; return { day, month: day.slice(0, 7) }; }
  return { month: $('month').value };
}

// Checks the file's own store name / dates against what was picked. Returns a list of problems.
function check() {
  if (!parsed) return [];
  const problems = [];
  const { meta } = parsed;
  if (meta.store && norm(meta.store) !== norm($('store').value)) {
    problems.push(`This file is for "${meta.store}", but the store selected is "${$('store').value}".`);
  }
  if (meta.from) {
    const from = `${meta.from.y}-${pad(meta.from.m)}-${pad(meta.from.d)}`;
    const to = `${meta.to.y}-${pad(meta.to.m)}-${pad(meta.to.d)}`;
    const oneDay = from === to;
    if (isDaily() && !oneDay) problems.push(`Daily sales must be a single day, but this file covers ${from} to ${to}. Pick "Item sales (monthly)" instead?`);
    if ($('report').value === 'item_sales' && oneDay) problems.push(`This file covers one day (${from}). Pick "Daily sales" instead?`);
    const p = period();
    if (isDaily() && oneDay && p.day !== from) problems.push(`This file is for ${from}, but the day selected is ${p.day}.`);
    if (!isDaily() && from.slice(0, 7) !== p.month) problems.push(`This file is for ${MONTH_LABELS[meta.from.m - 1]} ${meta.from.y}, but the month selected is ${$('month').selectedOptions[0].text}.`);
  }
  if (parsed.rows.some((r) => r.sale_date && r.sale_date.slice(0, 7) !== period().month)) {
    problems.push('Some rows in this file are dated outside the selected month.');
  }
  return problems;
}

function refresh() {
  $('monthBox').classList.toggle('hidden', isDaily());
  $('dayBox').classList.toggle('hidden', !isDaily());
  show('result');
  const problems = check();
  if (parsed && problems.length) show('fileMsg', 'warn', problems.join('\n'));
  else if (parsed) show('fileMsg');
  $('upload').disabled = !parsed || problems.length > 0;
}

// Pick store / period automatically from the file's title lines.
function autoSelect(meta) {
  if (meta.store) {
    const match = STORES.find((s) => norm(s) === norm(meta.store));
    if (match) $('store').value = match;
  }
  if (meta.from) {
    const oneDay = meta.from.y === meta.to.y && meta.from.m === meta.to.m && meta.from.d === meta.to.d;
    if ($('report').value === 'item_sales' && oneDay) $('report').value = 'daily_sales';
    if (isDaily()) $('day').value = `${meta.from.y}-${pad(meta.from.m)}-${pad(meta.from.d)}`;
    const m = `${meta.from.y}-${pad(meta.from.m)}`;
    if ([...$('month').options].some((o) => o.value === m)) $('month').value = m;
  }
}

async function readFile() {
  parsed = null;
  $('previewCard').classList.add('hidden');
  show('fileMsg');
  const f = $('file').files[0];
  if (!f) return refresh();
  try {
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', raw: f.name.toLowerCase().endsWith('.csv') });
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
    parsed = parseReport(aoa, $('report').value);
    autoSelect(parsed.meta);
    renderPreview();
  } catch (e) {
    show('fileMsg', 'err', `Couldn't read this file: ${e.message}`);
  }
  refresh();
}

function renderPreview() {
  const cols = Object.keys(parsed.rows[0]);
  const head = `<tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr>`;
  const body = parsed.rows.slice(0, 10).map((r) => `<tr>${cols.map((c) => `<td></td>`).join('')}</tr>`).join('');
  $('preview').innerHTML = head + body;
  [...$('preview').rows].slice(1).forEach((tr, i) => cols.forEach((c, j) => {
    const v = parsed.rows[i][c];
    tr.cells[j].textContent = v === null ? '' : typeof v === 'number' ? +v.toFixed(4) : v;
  }));
  $('previewTitle').textContent = `Preview: first ${Math.min(10, parsed.rows.length)} of ${parsed.rows.length} rows`;
  $('previewInfo').textContent = `${parsed.rows.length} rows will be saved` +
    (parsed.skipped.length ? `; ${parsed.skipped.length} heading / total rows skipped.` : '.');
  $('previewCard').classList.remove('hidden');
}

async function upload() {
  $('upload').disabled = true;
  $('upload').textContent = 'Saving…';
  show('result');
  try {
    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ table: $('report').value, store: $('store').value, ...period(), rows: parsed.rows }),
    });
    const data = await res.json().catch(() => ({ error: `Server error (${res.status}). Nothing was saved.` }));
    if (!res.ok) throw new Error(data.error);
    const what = isDaily() ? $('day').value : $('month').selectedOptions[0].text;
    show('result', 'ok', `✅ Saved ${data.inserted} rows of ${REPORTS[$('report').value].label} for ${$('store').value}, ${what}.` +
      (data.replaced ? `\nReplaced ${data.replaced} rows from an earlier upload.` : ''));
  } catch (e) {
    show('result', 'err', e.message || 'Upload failed. Nothing was saved.');
  } finally {
    $('upload').textContent = 'Upload to database';
    $('upload').disabled = false;
  }
}

$('file').addEventListener('change', readFile);
$('report').addEventListener('change', () => ($('file').files[0] ? readFile() : refresh()));
['store', 'month', 'day'].forEach((id) => $(id).addEventListener('change', refresh));
$('upload').addEventListener('click', upload);
refresh();
