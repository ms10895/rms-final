import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { enableInMemoryFallback, isInMemoryFallbackActive, isMySqlConnectionFailure } from './client.ts';
import { inMemoryMySql } from './inMemoryMysql.ts';

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export async function runMySqlMigrations(): Promise<void> {
  if (isInMemoryFallbackActive()) {
    await inMemoryMySql.ensureSchemaLoaded();
    return;
  }

  const database = requiredEnv('MYSQL_DATABASE');
  if (!/^[a-zA-Z0-9_]+$/.test(database)) {
    throw new Error('MYSQL_DATABASE may contain only letters, numbers, and underscores.');
  }

  const host = requiredEnv('MYSQL_HOST');
  const port = Number(process.env.MYSQL_PORT || 3306);
  let connection: mysql.Connection;
  try {
    connection = await mysql.createConnection({
      host,
      port,
      user: requiredEnv('MYSQL_USER'),
      password: process.env.MYSQL_PASSWORD || '',
      connectTimeout: 3000,
      charset: 'utf8mb4',
      timezone: 'Z',
      dateStrings: true,
      allowPublicKeyRetrieval: ['localhost', '127.0.0.1', '::1'].includes(host.toLowerCase()),
    });
  } catch (error) {
    if (isMySqlConnectionFailure(error)) {
      enableInMemoryFallback(`MySQL at ${host}:${port} is unreachable`);
      await inMemoryMySql.ensureSchemaLoaded();
      return;
    }
    throw error;
  }

  try {
    const schemaPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'schema.sql');
    const schema = (await fs.readFile(schemaPath, 'utf8'))
      .replace(/CREATE DATABASE IF NOT EXISTS emberplate\b/, `CREATE DATABASE IF NOT EXISTS \`${database}\``)
      .replace(/\bUSE emberplate;/, `USE \`${database}\`;`);

    for (const statement of schema.split(';').map((part) => part.trim()).filter(Boolean)) {
      await connection.query(statement);
    }

    await connection.query(
      `ALTER TABLE restaurant_tables
       MODIFY COLUMN status ENUM('AVAILABLE', 'OCCUPIED', 'RESERVED', 'BILLING', 'PAID', 'CLEANING') NOT NULL DEFAULT 'AVAILABLE'`
    );

    const existingOrderCols = (await connection.query(
      `SELECT COLUMN_NAME AS col_name
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'orders' AND COLUMN_NAME IN ('tendered_paisa', 'change_paisa')`,
      [database]
    )) as [{ col_name: string }[], unknown];
    const colSet = new Set(existingOrderCols[0].map((r) => String(r.col_name).toLowerCase()));
    if (!colSet.has('tendered_paisa')) {
      await connection.query(
        `ALTER TABLE orders ADD COLUMN tendered_paisa BIGINT NOT NULL DEFAULT 0 AFTER paid_paisa`
      );
    }
    if (!colSet.has('change_paisa')) {
      await connection.query(
        `ALTER TABLE orders ADD COLUMN change_paisa BIGINT NOT NULL DEFAULT 0 AFTER tendered_paisa`
      );
    }
  } finally {
    await connection.end();
  }
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (invokedDirectly) {
  runMySqlMigrations()
    .then(() => console.log('MySQL schema is up to date.'))
    .catch((error: unknown) => {
      console.error('MySQL migration failed:', error);
      process.exitCode = 1;
    });
}
