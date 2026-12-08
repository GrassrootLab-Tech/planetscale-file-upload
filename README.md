# Modisoft → Database Uploader

A one-page form for uploading Modisoft exports into the PlanetScale Postgres database (`grass / modisoft`).
The browser reads the Excel/CSV file and shows a preview. A small Netlify Function then saves it.
The function deletes that store's old rows for that month (or day) and inserts the new ones in **one transaction**,
so re-uploading replaces data instead of duplicating it. If anything fails, nothing is saved.

## Which file goes with which report type

| Report type in the form | Modisoft export | Table |
|---|---|---|
| Item sales (monthly) | Item Sales, full month (`Sale-Items.xlsx`) | `item_sales` |
| Daily sales | Item Sales, **one day** (`Sale-Items (1).xlsx`) | `daily_sales` |
| Department sales | Item Sales by Department | `department_sales` |
| Fuel sales | Fuel Sales | `fuel_sales` |
| Category sales | Item Sales by Product Category | `category_sales` |
| Inventory | Inventory By Items | `inventory` |
| Promotions | Promotions | `promotions` |

The form reads the store and dates printed at the top of the file and fills in the dropdowns itself.
If the file's store or month doesn't match what's selected, the upload button stays off.
Inventory and Promotions exports don't print the store name, so double-check the store for those two.

## Run it on your computer
1. Install **Node.js** (LTS) from https://nodejs.org.
2. Open a terminal in this folder and run `npm install`.
3. Copy `.env.example` to a new file called `.env` and fill in
   `DATABASE_URL`: PlanetScale → modisoft → **Connect** → Postgres connection string.
4. Run `npm run dev` and open the address it prints (usually http://localhost:8888).

## Put it on Netlify
1. Put this folder in a GitHub repository. `.env` is excluded automatically, so never add it by hand.
2. In Netlify: **Add new site → Import an existing project →** pick the repository.
   The settings are read from `netlify.toml`, so just click **Deploy**.
3. In Netlify: **Site configuration → Environment variables**, add `DATABASE_URL`
   (same value as in `.env`). Then **Deploys → Trigger deploy**.
4. Share the site link with whoever uploads reports. There is no passcode, so anyone with the link can upload.

## Changing things
- **Stores:** edit the `STORES` list in both `public/parse.js` and `netlify/functions/upload.js`.
- **Month format:** new rows get the full month name ("October"). When replacing data, the app also finds
  older rows written as "oct", "sept", "june", "10" and so on, so re-uploads replace n8n's rows too.
- **Monthly item sales** get `sale_date` = the 1st of the month, like the latest n8n loads (older rows have it empty).
