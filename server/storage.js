import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import mysql from 'mysql2/promise';

const chunkSize = 256 * 1024;

export async function openStorage(env) {
  if (!env.DB_HOST) {
    if (env.NODE_ENV === 'production') throw new Error('Set DB_HOST, DB_USER, DB_PASSWORD and DB_NAME.');
    return openLocalStorage();
  }
  if (!env.DB_USER || !env.DB_PASSWORD || !env.DB_NAME) throw new Error('Incomplete MySQL configuration.');
  const pool = mysql.createPool({
    host:env.DB_HOST, port:Number(env.DB_PORT || 3306), user:env.DB_USER,
    password:env.DB_PASSWORD, database:env.DB_NAME, charset:'utf8mb4',
    connectionLimit:5, queueLimit:25
  });
  await pool.query(`CREATE TABLE IF NOT EXISTS library_documents (
    id CHAR(36) NOT NULL PRIMARY KEY, created CHAR(24) NOT NULL,
    metadata MEDIUMTEXT NOT NULL, INDEX (created)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await pool.query(`CREATE TABLE IF NOT EXISTS library_file_chunks (
    document_id CHAR(36) NOT NULL, chunk_number INT UNSIGNED NOT NULL, contents MEDIUMBLOB NOT NULL,
    PRIMARY KEY (document_id, chunk_number),
    FOREIGN KEY (document_id) REFERENCES library_documents(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  return {
    async list() {
      const [records] = await pool.query('SELECT metadata FROM library_documents ORDER BY created DESC, id DESC');
      return records.map(row => JSON.parse(row.metadata));
    },
    async get(id) {
      const [records] = await pool.execute('SELECT metadata FROM library_documents WHERE id=?', [id]);
      if (!records.length) return null;
      const [chunks] = await pool.execute('SELECT contents FROM library_file_chunks WHERE document_id=? ORDER BY chunk_number', [id]);
      return {record:JSON.parse(records[0].metadata), bytes:Buffer.concat(chunks.map(chunk => chunk.contents))};
    },
    async add(record, bytes) {
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        await connection.execute('INSERT INTO library_documents (id,created,metadata) VALUES (?,?,?)',
          [record.id, record.created, JSON.stringify(record)]);
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
          await connection.execute('INSERT INTO library_file_chunks (document_id,chunk_number,contents) VALUES (?,?,?)',
            [record.id, offset / chunkSize, bytes.subarray(offset, offset + chunkSize)]);
        }
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally { connection.release(); }
    }
  };
}

async function openLocalStorage() {
  const { DatabaseSync } = await import('node:sqlite');
  const directory = resolve('.data');
  mkdirSync(directory, {recursive:true, mode:0o700});
  const db = new DatabaseSync(resolve(directory, 'library.sqlite'));
  db.exec(`CREATE TABLE IF NOT EXISTS library_documents (
    id TEXT PRIMARY KEY, created TEXT NOT NULL, metadata TEXT NOT NULL, contents BLOB NOT NULL
  )`);
  const list = db.prepare('SELECT metadata FROM library_documents ORDER BY created DESC,id DESC');
  const get = db.prepare('SELECT metadata, contents FROM library_documents WHERE id=?');
  const add = db.prepare('INSERT INTO library_documents (id,created,metadata,contents) VALUES (?,?,?,?)');
  return {
    list: () => list.all().map(row => JSON.parse(row.metadata)),
    get(id) {
      const entry = get.get(id);
      return entry ? {record:JSON.parse(entry.metadata), bytes:Buffer.from(entry.contents)} : null;
    },
    add: (record, bytes) => add.run(record.id, record.created, JSON.stringify(record), bytes)
  };
}
