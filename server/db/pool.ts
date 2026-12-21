import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

export interface DbClient {
  query<R extends QueryResultRow = QueryResultRow>(text: string, values?: any[]): Promise<QueryResult<R>>;
}

export interface TransactionRunner {
  run<T>(work: (client: DbClient) => Promise<T>): Promise<T>;
}

export class PgTransactionRunner implements TransactionRunner {
  constructor(private readonly pool: Pool) {}

  async run<T>(work: (client: DbClient) => Promise<T>): Promise<T> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

let sharedPool: Pool | undefined;

export function getPool(): Pool {
  if (sharedPool) return sharedPool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");
  sharedPool = new Pool({ connectionString });
  return sharedPool;
}

export function getTransactionRunner(): TransactionRunner {
  return new PgTransactionRunner(getPool());
}
