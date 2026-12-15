import 'dotenv/config';
import mysql from 'mysql2';
import { type Pool, type PoolConnection, type RowDataPacket, type ResultSetHeader } from 'mysql2/promise';
import { inMemoryMySql } from './inMemoryMysql.ts';

let pool: Pool | undefined;
let loggedFallbackWarning = false;
let forcedInMemoryFallback = false;

export type MySqlParameter = string | number | bigint | boolean | Date | Buffer | Uint8Array | null;

export function isMySqlConfigured(): boolean {
  return Boolean(
    process.env.MYSQL_HOST?.trim() &&
      process.env.MYSQL_USER?.trim() &&
      process.env.MYSQL_DATABASE?.trim()
  );
}

export function isInMemoryFallbackActive(): boolean {
  return forcedInMemoryFallback || !isMySqlConfigured();
}

export function isMySqlConnectionFailure(error: unknown): boolean {
  const codes = new Set([
    'ECONNREFUSED',
    'ENOTFOUND',
    'EHOSTUNREACH',
    'ETIMEDOUT',
    'ECONNRESET',
    'EAI_AGAIN',
    'PROTOCOL_CONNECTION_LOST',
  ]);
  const seen = new Set<unknown>();
  const queue: unknown[] = [error];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || typeof current !== 'object' || seen.has(current)) continue;
    seen.add(current);
    const err = current as { code?: unknown; cause?: unknown; errors?: unknown[] };
    if (typeof err.code === 'string' && codes.has(err.code)) return true;
    if (err.cause) queue.push(err.cause);
    if (Array.isArray(err.errors)) queue.push(...err.errors);
  }
  return false;
}

export function enableInMemoryFallback(reason?: string): void {
  forcedInMemoryFallback = true;
  logFallbackOnce(reason);
}

function logFallbackOnce(reason?: string): void {
  if (loggedFallbackWarning) return;
  loggedFallbackWarning = true;
  console.warn(
    `[AI Studio] ${reason ?? 'MySQL environment variables not configured'} — using in-memory MySQL store (data resets on restart).`
  );
}

export class MySqlDatabase {
  private readonly executor: Pool | PoolConnection | null;

  constructor(executor: Pool | PoolConnection | null) {
    this.executor = executor;
  }

  prepare(sql: string) {
    if (!this.executor) {
      return {
        get: async <T extends RowDataPacket = RowDataPacket>(...params: MySqlParameter[]): Promise<T | undefined> => {
          const { rows } = inMemoryMySql.executeStatement(sql, params);
          return rows[0] as T | undefined;
        },
        all: async <T extends RowDataPacket = RowDataPacket>(...params: MySqlParameter[]): Promise<T[]> => {
          const { rows } = inMemoryMySql.executeStatement(sql, params);
          return rows as T[];
        },
        run: async (...params: MySqlParameter[]): Promise<ResultSetHeader> => {
          const { affectedRows } = inMemoryMySql.executeStatement(sql, params);
          return {
            fieldCount: 0,
            affectedRows,
            insertId: 0,
            info: '',
            serverStatus: 2,
            warningStatus: 0,
            changedRows: affectedRows,
          } as ResultSetHeader;
        },
      };
    }

    const executor = this.executor;
    return {
      get: async <T extends RowDataPacket = RowDataPacket>(...params: MySqlParameter[]): Promise<T | undefined> => {
        const [rows] = await executor.execute<RowDataPacket[]>(sql, params);
        return rows[0] as T | undefined;
      },
      all: async <T extends RowDataPacket = RowDataPacket>(...params: MySqlParameter[]): Promise<T[]> => {
        const [rows] = await executor.execute<RowDataPacket[]>(sql, params);
        return rows as T[];
      },
      run: async (...params: MySqlParameter[]): Promise<ResultSetHeader> => {
        const [result] = await executor.execute<ResultSetHeader>(sql, params);
        return result;
      },
    };
  }

  async exec(sql: string): Promise<void> {
    if (!this.executor) {
      inMemoryMySql.exec(sql);
      return;
    }
    await this.executor.query(sql);
  }
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

/** Lazily creates the application's MySQL 8 connection pool. */
export function getMySqlPool(): Pool {
  if (pool) return pool;
  const host = requiredEnv('MYSQL_HOST');
  const corePool = mysql.createPool({
    host,
    port: Number(process.env.MYSQL_PORT || 3306),
    user: requiredEnv('MYSQL_USER'),
    password: process.env.MYSQL_PASSWORD || '',
    database: requiredEnv('MYSQL_DATABASE'),
    waitForConnections: true,
    connectionLimit: Number(process.env.MYSQL_CONNECTION_LIMIT || 10),
    queueLimit: 0,
    connectTimeout: 3000,
    charset: 'utf8mb4',
    timezone: 'Z',
    dateStrings: true,
    decimalNumbers: true,
    enableKeepAlive: true,
    allowPublicKeyRetrieval: ['localhost', '127.0.0.1', '::1'].includes(host.toLowerCase()),
  });
  corePool.on('connection', (connection) => {
    connection.query("SET SESSION time_zone = '+00:00'", (error) => {
      if (!error) return;
      console.error('Failed to set MySQL session time zone to UTC:', error);
      connection.destroy();
    });
  });
  pool = corePool.promise();
  return pool;
}

export function getMySqlDb(): MySqlDatabase {
  if (isInMemoryFallbackActive()) {
    logFallbackOnce();
    return new MySqlDatabase(null);
  }
  return new MySqlDatabase(getMySqlPool());
}

export async function checkMySqlConnection(): Promise<{ version: string; database: string }> {
  if (isInMemoryFallbackActive()) {
    logFallbackOnce();
    await inMemoryMySql.ensureSchemaLoaded();
    return {
      version: '8.0.36-inmemory',
      database: inMemoryMySql.getDatabaseName(),
    };
  }
  try {
    const [rows] = await getMySqlPool().query<RowDataPacket[]>('SELECT VERSION() AS version, DATABASE() AS database_name');
    return { version: String(rows[0]?.version ?? 'unknown'), database: String(rows[0]?.database_name ?? '') };
  } catch (error) {
    if (isMySqlConnectionFailure(error)) {
      enableInMemoryFallback(`MySQL at ${process.env.MYSQL_HOST}:${process.env.MYSQL_PORT || 3306} is unreachable`);
      await inMemoryMySql.ensureSchemaLoaded();
      return {
        version: '8.0.36-inmemory',
        database: inMemoryMySql.getDatabaseName(),
      };
    }
    throw error;
  }
}

export async function withMySqlTransaction<T>(work: (connection: MySqlDatabase) => Promise<T>): Promise<T> {
  if (isInMemoryFallbackActive()) {
    logFallbackOnce();
    await inMemoryMySql.ensureSchemaLoaded();
    const snap = inMemoryMySql.snapshot();
    try {
      return await work(new MySqlDatabase(null));
    } catch (error) {
      inMemoryMySql.restore(snap);
      throw error;
    }
  }
  const connection = await getMySqlPool().getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(new MySqlDatabase(connection));
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function closeMySqlPool(): Promise<void> {
  if (!pool) return;
  const current = pool;
  pool = undefined;
  await current.end();
}

export type MySqlResult = ResultSetHeader;
