# MySQL 8

The server, authentication layer, seed routines, and API routes use MySQL through
`mysql2/promise`. There is no embedded database fallback.

## Configure MySQL

1. Install MySQL Server 8.0 or newer and make sure the service is running.
2. Create the database and an application user:

```sql
CREATE DATABASE IF NOT EXISTS emberplate CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'rms_user'@'localhost' IDENTIFIED BY 'replace_with_a_strong_password';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
ON emberplate.* TO 'rms_user'@'localhost';
FLUSH PRIVILEGES;
```

3. Copy `.env.example` to `.env` and set `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`,
   `MYSQL_PASSWORD`, and `MYSQL_DATABASE`.
4. Install dependencies with `npm install`.
5. Apply the idempotent schema and demo seed data:

```powershell
npm run db:migrate
npm run db:seed
```

The server also ensures the schema and initial seed records exist at startup.
The application health endpoint is `GET /api/health`.

Application MySQL sessions use UTC so timestamp columns remain consistent even
when the MySQL server runs in a different local time zone.
