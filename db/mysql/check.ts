import { checkMySqlConnection, closeMySqlPool } from './client.ts';

try {
  const result = await checkMySqlConnection();
  console.log(`Connected to MySQL ${result.version} (database: ${result.database}).`);
} catch (error) {
  console.error('MySQL connection check failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await closeMySqlPool();
}
