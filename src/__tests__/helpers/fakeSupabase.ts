import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * A small in-memory stand-in for the Supabase client, enough for route tests:
 * chained filters, insert/update/delete with select, single(), and the joins
 * the app uses (users, event_types, bookings by foreign key). It also refuses
 * an overlapping active booking the way the database's exclusion constraint
 * does, so a double booking test means something.
 */

export type Row = Record<string, unknown>

interface Filter {
  kind: 'eq' | 'neq' | 'in' | 'lt' | 'gt' | 'gte' | 'lte' | 'is'
  column: string
  value: unknown
}

let idCounter = 0
export function fakeId(prefix = 'id'): string {
  idCounter++
  return `${prefix}-${String(idCounter).padStart(4, '0')}`
}

const JOIN_KEYS: Record<string, string> = {
  users: 'user_id',
  event_types: 'event_type_id',
  bookings: 'booking_id',
  payments: 'payment_id',
}

/** The column list inside a join's parentheses, so a nested join resolves too. */
function innerColumns(columns: string, start: number): string {
  let depth = 1
  for (let i = start; i < columns.length; i++) {
    if (columns[i] === '(') depth++
    if (columns[i] === ')' && --depth === 0) return columns.slice(start, i)
  }
  return columns.slice(start)
}

export class FakeSupabase {
  tables: Record<string, Row[]> = {}

  constructor(seed: Record<string, Row[]> = {}) {
    for (const [table, rows] of Object.entries(seed)) {
      this.tables[table] = rows.map((row) => ({ ...row }))
    }
  }

  private failures: { table: string; op: string; code: string }[] = []

  /** Columns that refuse a duplicate on insert, like a UNIQUE constraint, e.g. { users: ['email'] }. */
  unique: Record<string, string[]> = {}

  /**
   * Make the next matching write fail the way a database error would. Pass a
   * Postgres code to imitate a specific error, such as 23505 for a duplicate.
   */
  failNext(table: string, op: 'insert' | 'update' | 'delete', code = 'XX000') {
    this.failures.push({ table, op, code })
  }

  takeFailure(table: string, op: string): string | null {
    const index = this.failures.findIndex((f) => f.table === table && f.op === op)
    if (index === -1) return null
    const [failure] = this.failures.splice(index, 1)
    return failure.code
  }

  rows(table: string): Row[] {
    if (!this.tables[table]) this.tables[table] = []
    return this.tables[table]
  }

  from(table: string) {
    return new FakeQuery(this, table)
  }

  asClient(): SupabaseClient {
    return this as unknown as SupabaseClient
  }
}

class FakeQuery implements PromiseLike<{ data: unknown; error: { code?: string; message: string } | null; count?: number }> {
  private op: 'select' | 'insert' | 'update' | 'delete' = 'select'
  private values: Row | Row[] | null = null
  private filters: Filter[] = []
  private columns = '*'
  private returning = false
  private wantSingle = false
  private wantMaybeSingle = false
  private orderBy: { column: string; ascending: boolean }[] = []
  private limitTo: number | null = null
  private offset = 0

  constructor(private db: FakeSupabase, private table: string) {}

  select(columns = '*') {
    if (this.op === 'select') this.columns = columns
    else {
      this.returning = true
      this.columns = columns
    }
    return this
  }

  insert(values: Row | Row[]) {
    this.op = 'insert'
    this.values = values
    return this
  }

  upsert(values: Row | Row[]) {
    this.op = 'insert'
    this.values = values
    return this
  }

  update(values: Row) {
    this.op = 'update'
    this.values = values
    return this
  }

  delete() {
    this.op = 'delete'
    return this
  }

  eq(column: string, value: unknown) {
    this.filters.push({ kind: 'eq', column, value })
    return this
  }
  neq(column: string, value: unknown) {
    this.filters.push({ kind: 'neq', column, value })
    return this
  }
  in(column: string, value: unknown[]) {
    this.filters.push({ kind: 'in', column, value })
    return this
  }
  lt(column: string, value: unknown) {
    this.filters.push({ kind: 'lt', column, value })
    return this
  }
  gt(column: string, value: unknown) {
    this.filters.push({ kind: 'gt', column, value })
    return this
  }
  gte(column: string, value: unknown) {
    this.filters.push({ kind: 'gte', column, value })
    return this
  }
  lte(column: string, value: unknown) {
    this.filters.push({ kind: 'lte', column, value })
    return this
  }
  is(column: string, value: unknown) {
    this.filters.push({ kind: 'is', column, value })
    return this
  }
  order(column: string, options?: { ascending?: boolean }) {
    this.orderBy.push({ column, ascending: options?.ascending !== false })
    return this
  }
  limit(count: number) {
    this.limitTo = count
    return this
  }
  range(from: number, to: number) {
    this.offset = from
    this.limitTo = to - from + 1
    return this
  }
  single() {
    this.wantSingle = true
    return this
  }
  maybeSingle() {
    this.wantMaybeSingle = true
    return this
  }

  private matches(row: Row): boolean {
    return this.filters.every((filter) => {
      const actual = row[filter.column]
      switch (filter.kind) {
        case 'eq':
          return actual === filter.value
        case 'neq':
          return actual !== filter.value
        case 'in':
          return (filter.value as unknown[]).includes(actual)
        case 'lt':
          return actual !== null && actual !== undefined && (actual as string) < (filter.value as string)
        case 'gt':
          return actual !== null && actual !== undefined && (actual as string) > (filter.value as string)
        case 'gte':
          return actual !== null && actual !== undefined && (actual as string) >= (filter.value as string)
        case 'lte':
          return actual !== null && actual !== undefined && (actual as string) <= (filter.value as string)
        case 'is':
          return actual === filter.value || (filter.value === null && actual === undefined)
      }
    })
  }

  private withJoins(row: Row, columns = this.columns): Row {
    const out: Row = { ...row }
    const joinPattern = /(\w+)(?:![\w]+)?\s*\(/g
    let match: RegExpExecArray | null
    while ((match = joinPattern.exec(columns)) !== null) {
      const joined = match[1]
      const key = JOIN_KEYS[joined]
      if (!key) continue
      const target = this.db.rows(joined).find((candidate) => candidate.id === row[key])
      out[joined] = target ? this.withJoins(target, innerColumns(columns, joinPattern.lastIndex)) : null
    }
    return out
  }

  private overlapsActiveBooking(row: Row): boolean {
    if (this.table !== 'bookings') return false
    if (!['pending', 'confirmed'].includes(row.status as string)) return false
    return this.db.rows('bookings').some(
      (other) =>
        other.id !== row.id &&
        other.user_id === row.user_id &&
        ['pending', 'confirmed'].includes(other.status as string) &&
        (other.start_time as string) < (row.end_time as string) &&
        (other.end_time as string) > (row.start_time as string)
    )
  }

  private run(): { data: unknown; error: { code?: string; message: string } | null } {
    const rows = this.db.rows(this.table)
    let result: Row[] = []

    const failureCode = this.op !== 'select' ? this.db.takeFailure(this.table, this.op) : null
    if (failureCode) {
      return { data: null, error: { code: failureCode, message: `simulated ${this.op} failure` } }
    }

    if (this.op === 'insert') {
      const incoming = Array.isArray(this.values) ? this.values : [this.values as Row]
      const inserted: Row[] = []
      for (const values of incoming) {
        const row: Row = { id: fakeId(this.table), created_at: new Date().toISOString(), ...values }
        if (this.overlapsActiveBooking(row)) {
          return { data: null, error: { code: '23P01', message: 'conflicting key value violates exclusion constraint' } }
        }
        const duplicate = (this.db.unique[this.table] ?? []).find(
          (column) => row[column] != null && rows.some((other) => other[column] === row[column])
        )
        if (duplicate) {
          return { data: null, error: { code: '23505', message: `duplicate key value violates unique constraint on ${duplicate}` } }
        }
        rows.push(row)
        inserted.push(row)
      }
      result = inserted
    } else if (this.op === 'update') {
      for (const row of rows) {
        if (this.matches(row)) {
          Object.assign(row, this.values)
          result.push(row)
        }
      }
    } else if (this.op === 'delete') {
      const keep = rows.filter((row) => !this.matches(row))
      result = rows.filter((row) => this.matches(row))
      this.db.tables[this.table] = keep
    } else {
      result = rows.filter((row) => this.matches(row))
      if (this.orderBy.length > 0) {
        result = [...result].sort((a, b) => {
          for (const { column, ascending } of this.orderBy) {
            const av = a[column] as string
            const bv = b[column] as string
            if (av === bv) continue
            return (av < bv ? -1 : 1) * (ascending ? 1 : -1)
          }
          return 0
        })
      }
      if (this.offset > 0 || this.limitTo !== null) {
        result = result.slice(this.offset, this.limitTo === null ? undefined : this.offset + this.limitTo)
      }
    }

    if ((this.op === 'insert' || this.op === 'update' || this.op === 'delete') && !this.returning && !this.wantSingle) {
      return { data: null, error: null }
    }

    const shaped = result.map((row) => this.withJoins(row))

    if (this.wantSingle) {
      if (shaped.length === 0) {
        return { data: null, error: { code: 'PGRST116', message: 'no rows' } }
      }
      return { data: shaped[0], error: null }
    }
    if (this.wantMaybeSingle) {
      return { data: shaped[0] ?? null, error: null }
    }
    return { data: shaped, error: null }
  }

  then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: { code?: string; message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.run()).then(onfulfilled, onrejected)
  }
}
