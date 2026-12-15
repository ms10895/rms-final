import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type SqlValue = string | number | bigint | boolean | Date | Buffer | Uint8Array | null;
type Row = Record<string, unknown>;

interface ForeignKeyDef {
  column: string;
  refTable: string;
  refColumn: string;
  onDelete: 'CASCADE' | 'SET NULL' | 'RESTRICT' | 'NO ACTION';
}

interface ColumnDef {
  name: string;
  defaultExpr?: string;
  onUpdateCurrentTimestamp?: boolean;
  isNumeric?: boolean;
}

interface TableDef {
  name: string;
  columns: ColumnDef[];
  primaryKey: string[];
  uniqueKeys: string[][];
  foreignKeys: ForeignKeyDef[];
  rows: Row[];
}

interface Token {
  type: 'ident' | 'string' | 'number' | 'param' | 'op' | 'punct';
  value: string;
}

function nowTimestamp3(): string {
  return new Date().toISOString().slice(0, 23).replace('T', ' ');
}

function todayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function parseSqlDate(val: unknown): Date {
  if (val instanceof Date) return new Date(val.getTime());
  const s = String(val ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return new Date(`${s}T00:00:00.000Z`);
  }
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s)) {
    return new Date(`${s.replace(' ', 'T')}Z`);
  }
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? new Date() : new Date(ms);
}

function formatDate(d: Date, dateOnly: boolean): string {
  if (dateOnly) return d.toISOString().slice(0, 10);
  return d.toISOString().slice(0, 23).replace('T', ' ');
}

function normalizeParam(v: SqlValue): unknown {
  if (v === undefined) return null;
  if (v instanceof Date) return formatDate(v, false);
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}

function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = sql.length;

  while (i < n) {
    const ch = sql[i];

    // Whitespace
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Line comments --
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }

    // Block comments /* ... */
    if (ch === '/' && sql[i + 1] === '*') {
      i += 2;
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    // Parameter placeholder ?
    if (ch === '?') {
      tokens.push({ type: 'param', value: '?' });
      i++;
      continue;
    }

    // Single-quoted string literal
    if (ch === "'") {
      let str = '';
      i++;
      while (i < n) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          str += "'";
          i += 2;
        } else if (sql[i] === '\\' && i + 1 < n) {
          str += sql[i + 1];
          i += 2;
        } else if (sql[i] === "'") {
          i++;
          break;
        } else {
          str += sql[i++];
        }
      }
      tokens.push({ type: 'string', value: str });
      continue;
    }

    // Backtick-quoted identifier
    if (ch === '`') {
      let id = '';
      i++;
      while (i < n && sql[i] !== '`') {
        id += sql[i++];
      }
      if (sql[i] === '`') i++;
      tokens.push({ type: 'ident', value: id });
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(sql[i + 1] ?? ''))) {
      let num = '';
      while (i < n && /[0-9.]/.test(sql[i])) {
        num += sql[i++];
      }
      tokens.push({ type: 'number', value: num });
      continue;
    }

    // Identifiers / keywords
    if (/[a-zA-Z_]/.test(ch)) {
      let id = '';
      while (i < n && /[a-zA-Z0-9_]/.test(sql[i])) {
        id += sql[i++];
      }
      tokens.push({ type: 'ident', value: id });
      continue;
    }

    // Two-char operators
    const two = sql.slice(i, i + 2);
    if (two === '!=' || two === '<>' || two === '<=' || two === '>=') {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }

    // Single-char operators & punctuation
    if ('=<>+-*/'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }

    if ('(),.;'.includes(ch)) {
      tokens.push({ type: 'punct', value: ch });
      i++;
      continue;
    }

    i++;
  }

  return tokens;
}

function splitTopLevelCommas(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuote = false;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "'" && body[i - 1] !== '\\') {
      inQuote = !inQuote;
    } else if (!inQuote) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === ',' && depth === 0) {
        parts.push(body.slice(start, i).trim());
        start = i + 1;
      }
    }
  }
  const tail = body.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function stripIdentQuotes(s: string): string {
  return s.replace(/^`|`$/g, '');
}

function sqlEquals(a: unknown, b: unknown): boolean {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (typeof a === 'number' && typeof b === 'number') return a === b;
  if (typeof a === 'number' || typeof b === 'number') {
    const na = Number(a);
    const nb = Number(b);
    if (!Number.isNaN(na) && !Number.isNaN(nb) && String(a).trim() !== '' && String(b).trim() !== '') {
      return na === nb;
    }
  }
  return String(a).toLowerCase() === String(b).toLowerCase();
}

function sqlCompare(a: unknown, b: unknown): number | null {
  if (a === null || a === undefined || b === null || b === undefined) return null;
  if (typeof a === 'number' && typeof b === 'number') {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  const na = Number(a);
  const nb = Number(b);
  if (
    typeof a !== 'boolean' &&
    typeof b !== 'boolean' &&
    !Number.isNaN(na) &&
    !Number.isNaN(nb) &&
    String(a).trim() !== '' &&
    String(b).trim() !== ''
  ) {
    return na < nb ? -1 : na > nb ? 1 : 0;
  }
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function isTruthy(val: unknown): boolean {
  if (val === null || val === undefined || val === false || val === 0 || val === '') return false;
  return true;
}

class InMemoryMySqlEngine {
  private tables = new Map<string, TableDef>();
  private schemaInitialized = false;

  getDatabaseName(): string {
    return process.env.MYSQL_DATABASE || 'emberplate';
  }

  snapshot(): Map<string, Row[]> {
    const snap = new Map<string, Row[]>();
    for (const [name, def] of this.tables.entries()) {
      snap.set(
        name,
        def.rows.map((r) => ({ ...r }))
      );
    }
    return snap;
  }

  restore(snap: Map<string, Row[]>): void {
    for (const [name, rows] of snap.entries()) {
      const def = this.tables.get(name);
      if (def) {
        def.rows = rows.map((r) => ({ ...r }));
      }
    }
  }

  async ensureSchemaLoaded(): Promise<void> {
    if (this.schemaInitialized) return;
    const schemaPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'schema.sql');
    const schema = await fs.readFile(schemaPath, 'utf8');
    this.exec(schema);
    this.schemaInitialized = true;
  }

  exec(sql: string): void {
    const statements = sql
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      this.executeStatement(stmt, []);
    }
  }

  private parseCreateTable(stmt: string): void {
    const match = stmt.match(
      /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([a-zA-Z0-9_]+)`?\s*\(([\s\S]+)\)\s*(?:ENGINE=[\s\S]*)?$/i
    );
    if (!match) return;
    const tableName = match[1].toLowerCase();
    const existing = this.tables.get(tableName);
    if (existing && /IF\s+NOT\s+EXISTS/i.test(stmt)) {
      this.schemaInitialized = true;
      return;
    }

    const body = match[2];
    const items = splitTopLevelCommas(body);
    const columns: ColumnDef[] = [];
    let primaryKey: string[] = [];
    const uniqueKeys: string[][] = [];
    const foreignKeys: ForeignKeyDef[] = [];

    for (const rawItem of items) {
      const item = rawItem.replace(/--[^\n]*/g, '').trim();
      if (!item) continue;

      if (/^PRIMARY\s+KEY/i.test(item)) {
        const pkMatch = item.match(/\(([^)]+)\)/);
        if (pkMatch) {
          primaryKey = pkMatch[1].split(',').map((c) => stripIdentQuotes(c.trim()).toLowerCase());
        }
        continue;
      }

      if (/^UNIQUE\s+(?:KEY|INDEX)/i.test(item)) {
        const ukMatch = item.match(/\(([^)]+)\)/);
        if (ukMatch) {
          uniqueKeys.push(ukMatch[1].split(',').map((c) => stripIdentQuotes(c.trim()).toLowerCase()));
        }
        continue;
      }

      if (/^(?:KEY|INDEX|CONSTRAINT\s+\S+\s+CHECK|CHECK)\b/i.test(item)) {
        if (/FOREIGN\s+KEY/i.test(item)) {
          const fkMatch = item.match(
            /FOREIGN\s+KEY\s*\(`?([a-zA-Z0-9_]+)`?\)\s*REFERENCES\s+`?([a-zA-Z0-9_]+)`?\s*\(`?([a-zA-Z0-9_]+)`?\)(?:\s+ON\s+DELETE\s+(CASCADE|SET\s+NULL|RESTRICT|NO\s+ACTION))?/i
          );
          if (fkMatch) {
            foreignKeys.push({
              column: fkMatch[1].toLowerCase(),
              refTable: fkMatch[2].toLowerCase(),
              refColumn: fkMatch[3].toLowerCase(),
              onDelete: (fkMatch[4]?.toUpperCase().replace(/\s+/, ' ') as ForeignKeyDef['onDelete']) || 'RESTRICT',
            });
          }
        }
        continue;
      }

      // Column definition
      const colMatch = item.match(/^`?([a-zA-Z0-9_]+)`?\s+([\s\S]+)$/);
      if (!colMatch) continue;
      const colName = colMatch[1].toLowerCase();
      const rest = colMatch[2];
      const isNumeric = /^(?:INT|BIGINT|SMALLINT|TINYINT|DECIMAL|NUMERIC|FLOAT|DOUBLE)\b/i.test(rest);
      const onUpdateCurrentTimestamp = /ON\s+UPDATE\s+CURRENT_TIMESTAMP/i.test(rest);

      let defaultExpr: string | undefined;
      const defMatch = rest.match(
        /\bDEFAULT\s+(CURRENT_TIMESTAMP(?:\(\d+\))?|NULL|'[^']*'|-?\d+(?:\.\d+)?)/i
      );
      if (defMatch) {
        defaultExpr = defMatch[1];
      }

      columns.push({
        name: colName,
        defaultExpr,
        onUpdateCurrentTimestamp,
        isNumeric,
      });
    }

    this.tables.set(tableName, {
      name: tableName,
      columns,
      primaryKey,
      uniqueKeys,
      foreignKeys,
      rows: [],
    });
  }

  executeStatement(
    sql: string,
    rawParams: SqlValue[]
  ): { rows: Row[]; affectedRows: number } {
    const cleaned = sql.replace(/^\s*--[^\n]*\n?/gm, '').trim();
    if (!cleaned) return { rows: [], affectedRows: 0 };

    const upper = cleaned.toUpperCase();
    if (
      upper.startsWith('CREATE DATABASE') ||
      upper.startsWith('USE ') ||
      upper.startsWith('SET ')
    ) {
      return { rows: [], affectedRows: 0 };
    }
    if (upper.startsWith('CREATE TABLE')) {
      this.parseCreateTable(cleaned);
      return { rows: [], affectedRows: 0 };
    }

    const tokens = tokenize(cleaned);
    if (tokens.length === 0) return { rows: [], affectedRows: 0 };

    const params = rawParams.map(normalizeParam);
    const paramCursor = { index: 0 };
    const head = tokens[0].value.toUpperCase();

    if (head === 'SELECT') {
      const rows = this.execSelect(tokens, params, paramCursor, {});
      return { rows, affectedRows: 0 };
    }
    if (head === 'INSERT') {
      const affectedRows = this.execInsert(tokens, params, paramCursor);
      return { rows: [], affectedRows };
    }
    if (head === 'UPDATE') {
      const affectedRows = this.execUpdate(tokens, params, paramCursor);
      return { rows: [], affectedRows };
    }
    if (head === 'DELETE') {
      const affectedRows = this.execDelete(tokens, params, paramCursor);
      return { rows: [], affectedRows };
    }

    return { rows: [], affectedRows: 0 };
  }

  private getTable(name: string): TableDef {
    const t = this.tables.get(name.toLowerCase());
    if (!t) throw new Error(`In-memory MySQL: unknown table "${name}"`);
    return t;
  }

  private defaultValueForColumn(col: ColumnDef): unknown {
    if (!col.defaultExpr) return null;
    const d = col.defaultExpr;
    if (/^NULL$/i.test(d)) return null;
    if (/^CURRENT_TIMESTAMP/i.test(d)) return nowTimestamp3();
    if (d.startsWith("'") && d.endsWith("'")) return d.slice(1, -1);
    const num = Number(d);
    return Number.isNaN(num) ? d : num;
  }

  private checkUniqueConflict(table: TableDef, candidate: Row): boolean {
    const checkKeys = [
      ...(table.primaryKey.length > 0 ? [table.primaryKey] : []),
      ...table.uniqueKeys,
    ];
    for (const keyCols of checkKeys) {
      const hasNull = keyCols.some((c) => candidate[c] === null || candidate[c] === undefined);
      if (hasNull) continue;
      for (const existing of table.rows) {
        if (keyCols.every((c) => sqlEquals(existing[c], candidate[c]))) {
          return true;
        }
      }
    }
    return false;
  }

  private insertRowIntoTable(table: TableDef, partialRow: Row, ignore: boolean): number {
    const fullRow: Row = {};
    for (const col of table.columns) {
      if (Object.prototype.hasOwnProperty.call(partialRow, col.name)) {
        fullRow[col.name] = partialRow[col.name];
      } else {
        fullRow[col.name] = this.defaultValueForColumn(col);
      }
    }
    if (this.checkUniqueConflict(table, fullRow)) {
      if (ignore) return 0;
      throw new Error(`Duplicate entry for key in table ${table.name}`);
    }
    table.rows.push(fullRow);
    return 1;
  }

  private execInsert(
    tokens: Token[],
    params: unknown[],
    paramCursor: { index: number }
  ): number {
    let pos = 1;
    let ignore = false;
    if (tokens[pos]?.value.toUpperCase() === 'IGNORE') {
      ignore = true;
      pos++;
    }
    if (tokens[pos]?.value.toUpperCase() === 'INTO') pos++;
    const tableName = tokens[pos++].value;
    const table = this.getTable(tableName);

    const colNames: string[] = [];
    if (tokens[pos]?.value === '(') {
      pos++;
      while (pos < tokens.length && tokens[pos].value !== ')') {
        if (tokens[pos].value !== ',') {
          colNames.push(tokens[pos].value.toLowerCase());
        }
        pos++;
      }
      pos++; // skip ')'
    } else {
      colNames.push(...table.columns.map((c) => c.name));
    }

    const nextKw = tokens[pos]?.value.toUpperCase();
    if (nextKw === 'VALUES') {
      pos++;
      let inserted = 0;
      while (pos < tokens.length) {
        if (tokens[pos].value === ',') {
          pos++;
          continue;
        }
        if (tokens[pos].value !== '(') break;
        pos++; // skip '('
        const row: Row = {};
        let colIdx = 0;
        while (pos < tokens.length && tokens[pos].value !== ')') {
          const valRes = this.evalExpression(tokens, pos, params, paramCursor, {});
          row[colNames[colIdx++]] = valRes.value;
          pos = valRes.nextPos;
          if (tokens[pos]?.value === ',') pos++;
        }
        pos++; // skip ')'
        inserted += this.insertRowIntoTable(table, row, ignore);
      }
      return inserted;
    }

    if (nextKw === 'SELECT') {
      const selectedRows = this.execSelect(tokens.slice(pos), params, paramCursor, {});
      let inserted = 0;
      for (const sRow of selectedRows) {
        const vals = Object.values(sRow);
        const row: Row = {};
        for (let i = 0; i < colNames.length; i++) {
          row[colNames[i]] = vals[i] ?? null;
        }
        inserted += this.insertRowIntoTable(table, row, ignore);
      }
      return inserted;
    }

    return 0;
  }

  private execUpdate(
    tokens: Token[],
    params: unknown[],
    paramCursor: { index: number }
  ): number {
    let pos = 1;
    const tableName = tokens[pos++].value;
    const table = this.getTable(tableName);
    if (tokens[pos]?.value.toUpperCase() === 'SET') pos++;

    // Parse assignments until WHERE or end
    const assignments: { col: string; exprTokens: Token[] }[] = [];
    while (pos < tokens.length && tokens[pos].value.toUpperCase() !== 'WHERE') {
      const col = tokens[pos++].value.toLowerCase();
      if (tokens[pos]?.value === '=') pos++;
      const exprStart = pos;
      let depth = 0;
      while (pos < tokens.length) {
        const t = tokens[pos];
        if (t.value === '(') depth++;
        else if (t.value === ')') depth--;
        else if (depth === 0 && (t.value === ',' || t.value.toUpperCase() === 'WHERE')) break;
        pos++;
      }
      assignments.push({ col, exprTokens: tokens.slice(exprStart, pos) });
      if (tokens[pos]?.value === ',') pos++;
    }

    const whereTokens =
      tokens[pos]?.value.toUpperCase() === 'WHERE' ? tokens.slice(pos + 1) : null;

    // Bind WHERE and SET expressions per row: note MySQL evaluates ? left-to-right (SET params first, then WHERE params)
    // To preserve parameter order cleanly, pre-consume SET params count? Wait: each row uses the SAME param values!
    // Let's snapshot paramCursor.index before SET and advance properly!
    const setStartCursor = paramCursor.index;
    let setParamCount = 0;
    for (const a of assignments) {
      for (const t of a.exprTokens) if (t.type === 'param') setParamCount++;
    }
    const whereStartCursor = setStartCursor + setParamCount;

    let changed = 0;
    for (const row of table.rows) {
      const scope: Row = {};
      for (const [k, v] of Object.entries(row)) {
        scope[k] = v;
        scope[`${table.name}.${k}`] = v;
      }

      if (whereTokens) {
        const wc = { index: whereStartCursor };
        const wRes = this.evalExpression(whereTokens, 0, params, wc, scope);
        if (!isTruthy(wRes.value)) continue;
      }

      const sc = { index: setStartCursor };
      const updates: Row = {};
      for (const a of assignments) {
        const vRes = this.evalExpression(a.exprTokens, 0, params, sc, scope);
        updates[a.col] = vRes.value;
      }

      for (const [k, v] of Object.entries(updates)) {
        row[k] = v;
      }
      for (const col of table.columns) {
        if (col.onUpdateCurrentTimestamp && !Object.prototype.hasOwnProperty.call(updates, col.name)) {
          row[col.name] = nowTimestamp3();
        }
      }
      changed++;
    }

    return changed;
  }

  private execDelete(
    tokens: Token[],
    params: unknown[],
    paramCursor: { index: number }
  ): number {
    let pos = 1;
    if (tokens[pos]?.value.toUpperCase() === 'FROM') pos++;
    const tableName = tokens[pos++].value;
    const table = this.getTable(tableName);

    const whereTokens =
      tokens[pos]?.value.toUpperCase() === 'WHERE' ? tokens.slice(pos + 1) : null;
    const whereStartCursor = paramCursor.index;

    const deletedIds: Row[] = [];
    const kept: Row[] = [];

    for (const row of table.rows) {
      if (!whereTokens) {
        deletedIds.push(row);
        continue;
      }
      const scope: Row = {};
      for (const [k, v] of Object.entries(row)) {
        scope[k] = v;
        scope[`${table.name}.${k}`] = v;
      }
      const wc = { index: whereStartCursor };
      const wRes = this.evalExpression(whereTokens, 0, params, wc, scope);
      if (isTruthy(wRes.value)) {
        deletedIds.push(row);
      } else {
        kept.push(row);
      }
    }

    table.rows = kept;

    if (deletedIds.length > 0) {
      this.applyForeignKeyDeletes(table.name, deletedIds);
    }

    return deletedIds.length;
  }

  private applyForeignKeyDeletes(parentTable: string, deletedRows: Row[]): void {
    for (const childTable of this.tables.values()) {
      for (const fk of childTable.foreignKeys) {
        if (fk.refTable !== parentTable) continue;
        const deletedValues = deletedRows.map((r) => r[fk.refColumn]);
        if (fk.onDelete === 'CASCADE') {
          const cascading: Row[] = [];
          childTable.rows = childTable.rows.filter((cr) => {
            const match = deletedValues.some((dv) => sqlEquals(cr[fk.column], dv));
            if (match) cascading.push(cr);
            return !match;
          });
          if (cascading.length > 0) {
            this.applyForeignKeyDeletes(childTable.name, cascading);
          }
        } else if (fk.onDelete === 'SET NULL') {
          for (const cr of childTable.rows) {
            if (deletedValues.some((dv) => sqlEquals(cr[fk.column], dv))) {
              cr[fk.column] = null;
            }
          }
        }
      }
    }
  }

  private execSelect(
    tokens: Token[],
    params: unknown[],
    paramCursor: { index: number },
    outerScope: Row
  ): Row[] {
    let pos = 1; // after SELECT

    // Split SELECT list until FROM or end
    const selectItems: { exprTokens: Token[]; alias: string }[] = [];
    while (pos < tokens.length && tokens[pos].value.toUpperCase() !== 'FROM') {
      const start = pos;
      let depth = 0;
      while (pos < tokens.length) {
        const t = tokens[pos];
        if (t.value === '(') depth++;
        else if (t.value === ')') depth--;
        else if (depth === 0 && (t.value === ',' || t.value.toUpperCase() === 'FROM')) break;
        pos++;
      }

      const itemTokens = tokens.slice(start, pos);
      let alias = '';
      let exprTokens = itemTokens;

      // Check for AS alias or implicit alias
      if (itemTokens.length >= 3 && itemTokens[itemTokens.length - 2].value.toUpperCase() === 'AS') {
        alias = itemTokens[itemTokens.length - 1].value;
        exprTokens = itemTokens.slice(0, -2);
      } else if (
        itemTokens.length >= 2 &&
        itemTokens[itemTokens.length - 1].type === 'ident' &&
        !['END', 'NULL', 'ASC', 'DESC'].includes(itemTokens[itemTokens.length - 1].value.toUpperCase()) &&
        itemTokens[itemTokens.length - 2].value !== '.' &&
        itemTokens[itemTokens.length - 2].type !== 'op'
      ) {
        alias = itemTokens[itemTokens.length - 1].value;
        exprTokens = itemTokens.slice(0, -1);
      } else {
        const last = itemTokens[itemTokens.length - 1];
        const baseAlias =
          last && last.type === 'ident' ? last.value : `col_${selectItems.length}`;
        const used = new Set(selectItems.map((s) => s.alias));
        alias = used.has(baseAlias) ? `${baseAlias}_${selectItems.length}` : baseAlias;
      }

      selectItems.push({ exprTokens, alias });
      if (tokens[pos]?.value === ',') pos++;
    }

    // SELECT without FROM (e.g. SELECT CURRENT_DATE AS d, SELECT VERSION() ...)
    if (pos >= tokens.length || tokens[pos].value.toUpperCase() !== 'FROM') {
      const out: Row = {};
      for (const item of selectItems) {
        const res = this.evalExpression(item.exprTokens, 0, params, paramCursor, outerScope);
        out[item.alias] = res.value;
      }
      return [out];
    }

    pos++; // skip FROM
    const baseTableName = tokens[pos++].value;
    const baseTable = this.getTable(baseTableName);
    let baseAlias = baseTable.name;
    const stopKeywords = new Set(['JOIN', 'INNER', 'LEFT', 'RIGHT', 'WHERE', 'ORDER', 'LIMIT']);
    if (
      pos < tokens.length &&
      tokens[pos].type === 'ident' &&
      !stopKeywords.has(tokens[pos].value.toUpperCase())
    ) {
      baseAlias = tokens[pos++].value;
    }

    interface JoinClause {
      type: 'INNER' | 'LEFT';
      table: TableDef;
      alias: string;
      onTokens: Token[];
    }
    const joins: JoinClause[] = [];

    while (pos < tokens.length) {
      const kw = tokens[pos].value.toUpperCase();
      if (kw === 'JOIN' || kw === 'INNER' || kw === 'LEFT') {
        let joinType: 'INNER' | 'LEFT' = 'INNER';
        if (kw === 'LEFT') {
          joinType = 'LEFT';
          pos++;
          if (tokens[pos]?.value.toUpperCase() === 'OUTER') pos++;
          if (tokens[pos]?.value.toUpperCase() === 'JOIN') pos++;
        } else if (kw === 'INNER') {
          pos++;
          if (tokens[pos]?.value.toUpperCase() === 'JOIN') pos++;
        } else {
          pos++;
        }

        const jTableName = tokens[pos++].value;
        const jTable = this.getTable(jTableName);
        let jAlias = jTable.name;
        if (
          pos < tokens.length &&
          tokens[pos].type === 'ident' &&
          !['ON', ...stopKeywords].includes(tokens[pos].value.toUpperCase())
        ) {
          jAlias = tokens[pos++].value;
        }
        if (tokens[pos]?.value.toUpperCase() === 'ON') pos++;
        const onStart = pos;
        let depth = 0;
        while (pos < tokens.length) {
          const t = tokens[pos];
          if (t.value === '(') depth++;
          else if (t.value === ')') depth--;
          else if (depth === 0 && stopKeywords.has(t.value.toUpperCase())) break;
          pos++;
        }
        joins.push({
          type: joinType,
          table: jTable,
          alias: jAlias,
          onTokens: tokens.slice(onStart, pos),
        });
      } else {
        break;
      }
    }

    let whereTokens: Token[] | null = null;
    if (tokens[pos]?.value.toUpperCase() === 'WHERE') {
      pos++;
      const wStart = pos;
      let depth = 0;
      while (pos < tokens.length) {
        const t = tokens[pos];
        if (t.value === '(') depth++;
        else if (t.value === ')') depth--;
        else if (depth === 0 && ['ORDER', 'LIMIT'].includes(t.value.toUpperCase())) break;
        pos++;
      }
      whereTokens = tokens.slice(wStart, pos);
    }

    const orderItems: { exprTokens: Token[]; desc: boolean }[] = [];
    if (tokens[pos]?.value.toUpperCase() === 'ORDER') {
      pos++;
      if (tokens[pos]?.value.toUpperCase() === 'BY') pos++;
      while (pos < tokens.length && tokens[pos].value.toUpperCase() !== 'LIMIT') {
        const oStart = pos;
        let depth = 0;
        while (pos < tokens.length) {
          const t = tokens[pos];
          if (t.value === '(') depth++;
          else if (t.value === ')') depth--;
          else if (depth === 0 && (t.value === ',' || t.value.toUpperCase() === 'LIMIT')) break;
          pos++;
        }
        let oTokens = tokens.slice(oStart, pos);
        let desc = false;
        const last = oTokens[oTokens.length - 1]?.value.toUpperCase();
        if (last === 'DESC') {
          desc = true;
          oTokens = oTokens.slice(0, -1);
        } else if (last === 'ASC') {
          oTokens = oTokens.slice(0, -1);
        }
        orderItems.push({ exprTokens: oTokens, desc });
        if (tokens[pos]?.value === ',') pos++;
      }
    }

    let limit: number | null = null;
    if (tokens[pos]?.value.toUpperCase() === 'LIMIT') {
      pos++;
      const lRes = this.evalExpression(tokens, pos, params, paramCursor, outerScope);
      limit = Number(lRes.value);
    }

    // Track parameter positions cleanly for SELECT -> JOINs -> WHERE -> ORDER BY
    const selectParamStart = paramCursor.index;
    const countParams = (toks: Token[]) => toks.filter((t) => t.type === 'param').length;

    const selectParamCount = selectItems.reduce((s, it) => s + countParams(it.exprTokens), 0);
    let joinParamCursor = selectParamStart + selectParamCount;
    const joinParamStarts = joins.map((j) => {
      const start = joinParamCursor;
      joinParamCursor += countParams(j.onTokens);
      return start;
    });
    const whereParamStart = joinParamCursor;
    const orderParamStart = whereParamStart + (whereTokens ? countParams(whereTokens) : 0);

    // Build combined scopes
    const buildScope = (tableAlias: string, tableDef: TableDef, row: Row | null): Row => {
      const s: Row = {};
      for (const col of tableDef.columns) {
        const val = row ? row[col.name] : null;
        s[`${tableAlias}.${col.name}`] = val;
        if (!Object.prototype.hasOwnProperty.call(s, col.name)) {
          s[col.name] = val;
        }
      }
      return s;
    };

    const mergeScopes = (base: Row, extra: Row, extraAlias: string, extraTable: TableDef, extraRow: Row | null): Row => {
      const next: Row = { ...base };
      for (const col of extraTable.columns) {
        const val = extraRow ? extraRow[col.name] : null;
        next[`${extraAlias}.${col.name}`] = val;
        if (!Object.prototype.hasOwnProperty.call(next, col.name)) {
          next[col.name] = val;
        }
      }
      return next;
    };

    let scopes: Row[] = baseTable.rows.map((r) => ({
      ...outerScope,
      ...buildScope(baseAlias, baseTable, r),
    }));

    for (let jIdx = 0; jIdx < joins.length; jIdx++) {
      const j = joins[jIdx];
      const jParamStart = joinParamStarts[jIdx];
      const nextScopes: Row[] = [];
      for (const sc of scopes) {
        let matched = false;
        for (const jRow of j.table.rows) {
          const candidate = mergeScopes(sc, sc, j.alias, j.table, jRow);
          const jc = { index: jParamStart };
          const onRes = this.evalExpression(j.onTokens, 0, params, jc, candidate);
          if (isTruthy(onRes.value)) {
            nextScopes.push(candidate);
            matched = true;
          }
        }
        if (!matched && j.type === 'LEFT') {
          nextScopes.push(mergeScopes(sc, sc, j.alias, j.table, null));
        }
      }
      scopes = nextScopes;
    }

    if (whereTokens) {
      scopes = scopes.filter((sc) => {
        const wc = { index: whereParamStart };
        const res = this.evalExpression(whereTokens!, 0, params, wc, sc);
        return isTruthy(res.value);
      });
    }

    // Check if aggregate query (COUNT/SUM/AVG/MAX/MIN in top-level select items)
    const isAggregateQuery = selectItems.some((item) => this.containsTopLevelAggregate(item.exprTokens));

    if (isAggregateQuery) {
      const row: Row = {};
      const sc = { index: selectParamStart };
      for (const item of selectItems) {
        row[item.alias] = this.evalAggregateSelectExpr(item.exprTokens, sc, scopes);
      }
      return [row];
    }

    // Regular row-by-row projection + ORDER BY
    // Evaluate ORDER BY keys alongside projected rows (so aliases work in ORDER BY too)
    const rowsWithSortKeys = scopes.map((sc) => {
      const proj: Row = {};
      const selCursor = { index: selectParamStart };
      for (const item of selectItems) {
        proj[item.alias] = this.evalExpression(item.exprTokens, 0, params, selCursor, sc).value;
      }

      const sortScope: Row = { ...sc, ...proj };
      const oc = { index: orderParamStart };
      const sortKeys = orderItems.map((oi) => ({
        val: this.evalExpression(oi.exprTokens, 0, params, oc, sortScope).value,
        desc: oi.desc,
      }));

      return { proj, sortKeys };
    });

    if (orderItems.length > 0) {
      rowsWithSortKeys.sort((a, b) => {
        for (let i = 0; i < a.sortKeys.length; i++) {
          const ka = a.sortKeys[i];
          const kb = b.sortKeys[i];
          const cmp = sqlCompare(ka.val, kb.val);
          if (cmp === null) {
            if (ka.val == null && kb.val != null) return ka.desc ? 1 : -1;
            if (ka.val != null && kb.val == null) return ka.desc ? -1 : 1;
            continue;
          }
          if (cmp !== 0) return ka.desc ? -cmp : cmp;
        }
        return 0;
      });
    }

    let result = rowsWithSortKeys.map((r) => r.proj);
    if (limit !== null && Number.isFinite(limit)) {
      result = result.slice(0, Math.max(0, limit));
    }
    return result;
  }

  private containsTopLevelAggregate(tokens: Token[]): boolean {
    let subqueryDepth = 0;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.value === '(' && tokens[i + 1]?.value.toUpperCase() === 'SELECT') {
        subqueryDepth++;
      } else if (t.value === ')' && subqueryDepth > 0) {
        subqueryDepth--;
      } else if (
        subqueryDepth === 0 &&
        t.type === 'ident' &&
        ['COUNT', 'SUM', 'AVG', 'MAX', 'MIN'].includes(t.value.toUpperCase()) &&
        tokens[i + 1]?.value === '('
      ) {
        return true;
      }
    }
    return false;
  }

  private evalAggregateSelectExpr(
    tokens: Token[],
    paramCursor: { index: number },
    scopes: Row[]
  ): unknown {
    // Handle COALESCE(SUM(...), 0) or COALESCE(MAX(...), 0) or direct COUNT(*)/AVG(...)/SUM(...)
    const upperFirst = tokens[0]?.value.toUpperCase();
    if (upperFirst === 'COALESCE' && tokens[1]?.value === '(') {
      // Split arguments at top level inside COALESCE(...)
      const inner = tokens.slice(2, -1);
      const args: Token[][] = [];
      let start = 0;
      let depth = 0;
      for (let i = 0; i < inner.length; i++) {
        if (inner[i].value === '(') depth++;
        else if (inner[i].value === ')') depth--;
        else if (depth === 0 && inner[i].value === ',') {
          args.push(inner.slice(start, i));
          start = i + 1;
        }
      }
      args.push(inner.slice(start));
      for (const arg of args) {
        const val = this.containsTopLevelAggregate(arg)
          ? this.evalAggregateSelectExpr(arg, paramCursor, scopes)
          : this.evalExpression(arg, 0, [], { index: 0 }, scopes[0] ?? {}).value;
        if (val !== null && val !== undefined) return val;
      }
      return null;
    }

    if (
      ['COUNT', 'SUM', 'AVG', 'MAX', 'MIN'].includes(upperFirst) &&
      tokens[1]?.value === '('
    ) {
      const inner = tokens.slice(2, -1);
      if (upperFirst === 'COUNT') {
        if (inner.length === 1 && inner[0].value === '*') return scopes.length;
        let count = 0;
        for (const sc of scopes) {
          const val = this.evalExpression(inner, 0, [], { index: 0 }, sc).value;
          if (val !== null && val !== undefined) count++;
        }
        return count;
      }

      const vals: number[] = [];
      for (const sc of scopes) {
        const val = this.evalExpression(inner, 0, [], { index: 0 }, sc).value;
        if (val !== null && val !== undefined && !Number.isNaN(Number(val))) {
          vals.push(Number(val));
        }
      }
      if (vals.length === 0) return null;
      if (upperFirst === 'SUM') return vals.reduce((a, b) => a + b, 0);
      if (upperFirst === 'AVG') return vals.reduce((a, b) => a + b, 0) / vals.length;
      if (upperFirst === 'MAX') return Math.max(...vals);
      if (upperFirst === 'MIN') return Math.min(...vals);
    }

    return this.evalExpression(tokens, 0, [], paramCursor, scopes[0] ?? {}).value;
  }

  private evalExpression(
    tokens: Token[],
    pos: number,
    params: unknown[],
    paramCursor: { index: number },
    scope: Row
  ): { value: unknown; nextPos: number } {
    return this.evalOr(tokens, pos, params, paramCursor, scope);
  }

  private evalOr(
    tokens: Token[],
    pos: number,
    params: unknown[],
    paramCursor: { index: number },
    scope: Row
  ): { value: unknown; nextPos: number } {
    let left = this.evalAnd(tokens, pos, params, paramCursor, scope);
    while (tokens[left.nextPos]?.value.toUpperCase() === 'OR') {
      const right = this.evalAnd(tokens, left.nextPos + 1, params, paramCursor, scope);
      left = {
        value: isTruthy(left.value) || isTruthy(right.value) ? 1 : 0,
        nextPos: right.nextPos,
      };
    }
    return left;
  }

  private evalAnd(
    tokens: Token[],
    pos: number,
    params: unknown[],
    paramCursor: { index: number },
    scope: Row
  ): { value: unknown; nextPos: number } {
    let left = this.evalNot(tokens, pos, params, paramCursor, scope);
    while (tokens[left.nextPos]?.value.toUpperCase() === 'AND') {
      const right = this.evalNot(tokens, left.nextPos + 1, params, paramCursor, scope);
      left = {
        value: isTruthy(left.value) && isTruthy(right.value) ? 1 : 0,
        nextPos: right.nextPos,
      };
    }
    return left;
  }

  private evalNot(
    tokens: Token[],
    pos: number,
    params: unknown[],
    paramCursor: { index: number },
    scope: Row
  ): { value: unknown; nextPos: number } {
    if (tokens[pos]?.value.toUpperCase() === 'NOT') {
      const inner = this.evalNot(tokens, pos + 1, params, paramCursor, scope);
      return { value: isTruthy(inner.value) ? 0 : 1, nextPos: inner.nextPos };
    }
    return this.evalComparison(tokens, pos, params, paramCursor, scope);
  }

  private evalComparison(
    tokens: Token[],
    pos: number,
    params: unknown[],
    paramCursor: { index: number },
    scope: Row
  ): { value: unknown; nextPos: number } {
    const left = this.evalAddSub(tokens, pos, params, paramCursor, scope);
    let p = left.nextPos;
    const tok = tokens[p];
    if (!tok) return left;

    const kw = tok.value.toUpperCase();
    if (kw === 'IS') {
      p++;
      let negated = false;
      if (tokens[p]?.value.toUpperCase() === 'NOT') {
        negated = true;
        p++;
      }
      if (tokens[p]?.value.toUpperCase() === 'NULL') p++;
      const isNull = left.value === null || left.value === undefined;
      return { value: (negated ? !isNull : isNull) ? 1 : 0, nextPos: p };
    }

    if (kw === 'IN' && tokens[p + 1]?.value === '(') {
      p += 2;
      const list: unknown[] = [];
      while (p < tokens.length && tokens[p].value !== ')') {
        const item = this.evalAddSub(tokens, p, params, paramCursor, scope);
        list.push(item.value);
        p = item.nextPos;
        if (tokens[p]?.value === ',') p++;
      }
      if (tokens[p]?.value === ')') p++;
      const found = list.some((v) => sqlEquals(left.value, v));
      return { value: found ? 1 : 0, nextPos: p };
    }

    if (tok.type === 'op' && ['=', '!=', '<>', '<', '<=', '>', '>='].includes(tok.value)) {
      const op = tok.value;
      const right = this.evalAddSub(tokens, p + 1, params, paramCursor, scope);
      if (left.value === null || left.value === undefined || right.value === null || right.value === undefined) {
        return { value: 0, nextPos: right.nextPos };
      }
      let result = false;
      if (op === '=') result = sqlEquals(left.value, right.value);
      else if (op === '!=' || op === '<>') result = !sqlEquals(left.value, right.value);
      else {
        const cmp = sqlCompare(left.value, right.value);
        if (cmp !== null) {
          if (op === '<') result = cmp < 0;
          else if (op === '<=') result = cmp <= 0;
          else if (op === '>') result = cmp > 0;
          else if (op === '>=') result = cmp >= 0;
        }
      }
      return { value: result ? 1 : 0, nextPos: right.nextPos };
    }

    return left;
  }

  private evalAddSub(
    tokens: Token[],
    pos: number,
    params: unknown[],
    paramCursor: { index: number },
    scope: Row
  ): { value: unknown; nextPos: number } {
    let left = this.evalMulDiv(tokens, pos, params, paramCursor, scope);
    while (tokens[left.nextPos]?.value === '+' || tokens[left.nextPos]?.value === '-') {
      const op = tokens[left.nextPos].value;
      const right = this.evalMulDiv(tokens, left.nextPos + 1, params, paramCursor, scope);
      const lNum = Number(left.value ?? 0);
      const rNum = Number(right.value ?? 0);
      left = {
        value: op === '+' ? lNum + rNum : lNum - rNum,
        nextPos: right.nextPos,
      };
    }
    return left;
  }

  private evalMulDiv(
    tokens: Token[],
    pos: number,
    params: unknown[],
    paramCursor: { index: number },
    scope: Row
  ): { value: unknown; nextPos: number } {
    let left = this.evalUnary(tokens, pos, params, paramCursor, scope);
    while (tokens[left.nextPos]?.value === '*' || tokens[left.nextPos]?.value === '/') {
      const op = tokens[left.nextPos].value;
      const right = this.evalUnary(tokens, left.nextPos + 1, params, paramCursor, scope);
      const lNum = Number(left.value ?? 0);
      const rNum = Number(right.value ?? 0);
      left = {
        value: op === '*' ? lNum * rNum : rNum === 0 ? null : lNum / rNum,
        nextPos: right.nextPos,
      };
    }
    return left;
  }

  private evalUnary(
    tokens: Token[],
    pos: number,
    params: unknown[],
    paramCursor: { index: number },
    scope: Row
  ): { value: unknown; nextPos: number } {
    const t = tokens[pos];
    if (t?.value === '-') {
      const inner = this.evalUnary(tokens, pos + 1, params, paramCursor, scope);
      return { value: -Number(inner.value ?? 0), nextPos: inner.nextPos };
    }
    if (t?.value === '+') {
      return this.evalUnary(tokens, pos + 1, params, paramCursor, scope);
    }
    return this.evalPrimary(tokens, pos, params, paramCursor, scope);
  }

  private evalPrimary(
    tokens: Token[],
    pos: number,
    params: unknown[],
    paramCursor: { index: number },
    scope: Row
  ): { value: unknown; nextPos: number } {
    const t = tokens[pos];
    if (!t) return { value: null, nextPos: pos };

    if (t.type === 'param') {
      const val = params[paramCursor.index++] ?? null;
      return { value: val, nextPos: pos + 1 };
    }
    if (t.type === 'string') {
      return { value: t.value, nextPos: pos + 1 };
    }
    if (t.type === 'number') {
      return { value: Number(t.value), nextPos: pos + 1 };
    }

    const upper = t.value.toUpperCase();
    if (upper === 'NULL') return { value: null, nextPos: pos + 1 };
    if (upper === 'TRUE') return { value: 1, nextPos: pos + 1 };
    if (upper === 'FALSE') return { value: 0, nextPos: pos + 1 };
    if (upper === 'CURRENT_DATE') return { value: todayUtcDate(), nextPos: pos + 1 };

    if (upper === 'CASE') {
      return this.evalCase(tokens, pos + 1, params, paramCursor, scope);
    }

    // Parenthesized expression or scalar subquery (SELECT ...)
    if (t.value === '(') {
      if (tokens[pos + 1]?.value.toUpperCase() === 'SELECT') {
        let depth = 1;
        let end = pos + 1;
        while (end < tokens.length && depth > 0) {
          if (tokens[end].value === '(') depth++;
          else if (tokens[end].value === ')') depth--;
          if (depth > 0) end++;
        }
        const subTokens = tokens.slice(pos + 1, end);
        const subRows = this.execSelect(subTokens, params, paramCursor, scope);
        const firstRow = subRows[0];
        const firstVal = firstRow ? Object.values(firstRow)[0] ?? null : null;
        return { value: firstVal, nextPos: end + 1 };
      }

      const inner = this.evalExpression(tokens, pos + 1, params, paramCursor, scope);
      const nextPos = tokens[inner.nextPos]?.value === ')' ? inner.nextPos + 1 : inner.nextPos;
      return { value: inner.value, nextPos };
    }

    // Function call
    if (t.type === 'ident' && tokens[pos + 1]?.value === '(') {
      return this.evalFunction(upper, tokens, pos + 2, params, paramCursor, scope);
    }

    // Table.column or column identifier
    if (t.type === 'ident') {
      if (tokens[pos + 1]?.value === '.' && tokens[pos + 2]?.type === 'ident') {
        const key = `${t.value}.${tokens[pos + 2].value.toLowerCase()}`;
        const fallbackKey = tokens[pos + 2].value.toLowerCase();
        const val = Object.prototype.hasOwnProperty.call(scope, key)
          ? scope[key]
          : Object.prototype.hasOwnProperty.call(scope, fallbackKey)
            ? scope[fallbackKey]
            : null;
        return { value: val, nextPos: pos + 3 };
      }
      const key = t.value.toLowerCase();
      return {
        value: Object.prototype.hasOwnProperty.call(scope, key) ? scope[key] : null,
        nextPos: pos + 1,
      };
    }

    return { value: null, nextPos: pos + 1 };
  }

  private evalCase(
    tokens: Token[],
    pos: number,
    params: unknown[],
    paramCursor: { index: number },
    scope: Row
  ): { value: unknown; nextPos: number } {
    let p = pos;
    const hasSubject = tokens[p]?.value.toUpperCase() !== 'WHEN';
    let subjectVal: unknown = null;
    if (hasSubject) {
      const sRes = this.evalExpression(tokens, p, params, paramCursor, scope);
      subjectVal = sRes.value;
      p = sRes.nextPos;
    }

    let matched = false;
    let result: unknown = null;

    while (p < tokens.length && tokens[p].value.toUpperCase() === 'WHEN') {
      p++;
      const whenRes = this.evalExpression(tokens, p, params, paramCursor, scope);
      p = whenRes.nextPos;
      if (tokens[p]?.value.toUpperCase() === 'THEN') p++;
      const thenRes = this.evalExpression(tokens, p, params, paramCursor, scope);
      p = thenRes.nextPos;

      const isMatch = hasSubject ? sqlEquals(subjectVal, whenRes.value) : isTruthy(whenRes.value);
      if (!matched && isMatch) {
        matched = true;
        result = thenRes.value;
      }
    }

    if (tokens[p]?.value.toUpperCase() === 'ELSE') {
      p++;
      const elseRes = this.evalExpression(tokens, p, params, paramCursor, scope);
      p = elseRes.nextPos;
      if (!matched) {
        result = elseRes.value;
      }
    }

    if (tokens[p]?.value.toUpperCase() === 'END') p++;
    return { value: result, nextPos: p };
  }

  private evalFunction(
    fnName: string,
    tokens: Token[],
    pos: number,
    params: unknown[],
    paramCursor: { index: number },
    scope: Row
  ): { value: unknown; nextPos: number } {
    // Special syntax: DATE_ADD(expr, INTERVAL val UNIT) / DATE_SUB(expr, INTERVAL val UNIT)
    if (fnName === 'DATE_ADD' || fnName === 'DATE_SUB') {
      const baseRes = this.evalExpression(tokens, pos, params, paramCursor, scope);
      let p = baseRes.nextPos;
      if (tokens[p]?.value === ',') p++;
      if (tokens[p]?.value.toUpperCase() === 'INTERVAL') p++;
      const deltaRes = this.evalExpression(tokens, p, params, paramCursor, scope);
      p = deltaRes.nextPos;
      const unit = (tokens[p]?.value || 'DAY').toUpperCase();
      p++;
      if (tokens[p]?.value === ')') p++;

      const sign = fnName === 'DATE_SUB' ? -1 : 1;
      const delta = Number(deltaRes.value ?? 0) * sign;
      const isDateOnly =
        typeof baseRes.value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(baseRes.value);
      const dt = parseSqlDate(baseRes.value);

      if (unit.startsWith('DAY')) {
        dt.setUTCDate(dt.getUTCDate() + delta);
      } else if (unit.startsWith('HOUR')) {
        dt.setUTCHours(dt.getUTCHours() + delta);
      } else if (unit.startsWith('MINUTE')) {
        dt.setUTCMinutes(dt.getUTCMinutes() + delta);
      } else if (unit.startsWith('SECOND')) {
        dt.setUTCSeconds(dt.getUTCSeconds() + delta);
      }

      return { value: formatDate(dt, isDateOnly), nextPos: p };
    }

    // Special syntax: CAST(expr AS UNSIGNED)
    if (fnName === 'CAST') {
      const valRes = this.evalExpression(tokens, pos, params, paramCursor, scope);
      let p = valRes.nextPos;
      while (p < tokens.length && tokens[p].value !== ')') p++;
      if (tokens[p]?.value === ')') p++;
      const parsed = Number.parseInt(String(valRes.value ?? '0'), 10);
      return { value: Number.isNaN(parsed) ? 0 : Math.max(0, parsed), nextPos: p };
    }

    // Parse comma-separated args up to ')'
    const args: unknown[] = [];
    let p = pos;
    while (p < tokens.length && tokens[p].value !== ')') {
      const argRes = this.evalExpression(tokens, p, params, paramCursor, scope);
      args.push(argRes.value);
      p = argRes.nextPos;
      if (tokens[p]?.value === ',') p++;
    }
    if (tokens[p]?.value === ')') p++;

    switch (fnName) {
      case 'CURRENT_TIMESTAMP':
        return { value: nowTimestamp3(), nextPos: p };
      case 'VERSION':
        return { value: '8.0.36-inmemory', nextPos: p };
      case 'DATABASE':
        return { value: this.getDatabaseName(), nextPos: p };
      case 'LOWER':
        return {
          value: args[0] === null || args[0] === undefined ? null : String(args[0]).toLowerCase(),
          nextPos: p,
        };
      case 'COALESCE':
        return { value: args.find((a) => a !== null && a !== undefined) ?? null, nextPos: p };
      case 'INSTR': {
        if (args[0] == null || args[1] == null) return { value: null, nextPos: p };
        const idx = String(args[0]).indexOf(String(args[1]));
        return { value: idx === -1 ? 0 : idx + 1, nextPos: p };
      }
      case 'GREATEST': {
        const nums = args.filter((a) => a != null).map((a) => Number(a));
        return { value: nums.length > 0 ? Math.max(...nums) : null, nextPos: p };
      }
      case 'REPLACE': {
        if (args[0] == null) return { value: null, nextPos: p };
        return {
          value: String(args[0]).split(String(args[1] ?? '')).join(String(args[2] ?? '')),
          nextPos: p,
        };
      }
      case 'DATE_FORMAT': {
        const dt = parseSqlDate(args[0]);
        const fmt = String(args[1] ?? '%Y-%m-%d');
        const yyyy = String(dt.getUTCFullYear());
        const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(dt.getUTCDate()).padStart(2, '0');
        const hh = String(dt.getUTCHours()).padStart(2, '0');
        const mi = String(dt.getUTCMinutes()).padStart(2, '0');
        const ss = String(dt.getUTCSeconds()).padStart(2, '0');
        const formatted = fmt
          .replace(/%Y/g, yyyy)
          .replace(/%m/g, mm)
          .replace(/%d/g, dd)
          .replace(/%H/g, hh)
          .replace(/%i/g, mi)
          .replace(/%s/g, ss);
        return { value: formatted, nextPos: p };
      }
      default:
        return { value: null, nextPos: p };
    }
  }
}

export const inMemoryMySql = new InMemoryMySqlEngine();
