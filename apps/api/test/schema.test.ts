import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { countSalesStatement, keptSalesStatement, schema } from '../src/schema'

// What SQLite reads to run a statement, as EXPLAIN QUERY PLAN says it.
function planOf(statement: string, ...bound: string[]): string {
  const database = new DatabaseSync(':memory:')

  database.exec(schema)

  return database
    .prepare(`EXPLAIN QUERY PLAN ${statement}`)
    .all(...bound)
    .map((step) => String(step.detail))
    .join('\n')
}

// A month of the market's sales is far more rows than the list has collections, and the object
// answers nothing while a statement runs.
describe("the index's statements", () => {
  it("counts each collection's sales without reading every sale for each collection", () => {
    const plan = planOf(countSalesStatement)

    expect(plan).toMatch(/SEARCH sales USING COVERING INDEX sales_by_slug/)
    expect(plan).not.toMatch(/SCAN sales/)
  })

  it('finds the sales of a page among the ones kept by their IDs', () => {
    const plan = planOf(keptSalesStatement, '[]')

    expect(plan).toMatch(/SEARCH sales/)
    expect(plan).toMatch(/SEARCH pending_sales/)
    expect(plan).not.toMatch(/SCAN (sales|pending_sales)/)
  })
})
