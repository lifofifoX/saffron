// The index's tables, and the two statements that run over a month of the market's sales, which
// is far more rows than the list has collections. The object answers nothing while a statement
// runs, so each finds its sales by a key and reads none it doesn't need.
export const schema = `
  CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS staged (slug TEXT PRIMARY KEY, name TEXT NOT NULL, rank INTEGER NOT NULL, ids TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS collections (slug TEXT PRIMARY KEY, name TEXT NOT NULL, rank INTEGER NOT NULL, floor INTEGER, sales30d INTEGER NOT NULL) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS collection_parents (parent TEXT NOT NULL, slug TEXT NOT NULL, PRIMARY KEY (parent, slug)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS collection_galleries (gallery INTEGER NOT NULL, slug TEXT NOT NULL, PRIMARY KEY (gallery, slug)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS galleries (number INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE);
  CREATE TABLE IF NOT EXISTS gallery_items (item TEXT NOT NULL, gallery INTEGER NOT NULL, PRIMARY KEY (item, gallery)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS sales (sale_id TEXT PRIMARY KEY, slug TEXT, sold_at INTEGER NOT NULL) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS sales_by_slug ON sales (slug);
  CREATE INDEX IF NOT EXISTS sales_by_sold_at ON sales (sold_at);
  CREATE TABLE IF NOT EXISTS pending_sales (sale_id TEXT PRIMARY KEY, slug TEXT, sold_at INTEGER NOT NULL) WITHOUT ROWID;
`

// Each collection's sales among the ones kept.
export const countSalesStatement =
  'UPDATE collections SET sales30d = (SELECT COUNT(*) FROM sales WHERE sales.slug = collections.slug)'

// How many of the sale IDs bound, as a JSON list, are kept or read already.
export const keptSalesStatement = `
  SELECT COUNT(*) AS kept FROM json_each(?) AS read
  WHERE EXISTS (SELECT 1 FROM sales WHERE sale_id = read.value)
     OR EXISTS (SELECT 1 FROM pending_sales WHERE sale_id = read.value)
`
