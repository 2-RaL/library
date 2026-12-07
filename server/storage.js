import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import mysql from 'mysql2/promise';

const chunkSize = 256 * 1024;

function mapUserRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
    institutionId: row.institution_id || null,
    institutionName: row.institution_name || null,
    active: Boolean(row.active),
    created: row.created
  };
}

function publicUser(user) {
  if (!user) return null;
  const { passwordHash: _ignored, ...rest } = user;
  return rest;
}

export async function openStorage(env) {
  if (!env.DB_HOST) {
    if (env.NODE_ENV === 'production') throw new Error('Set DB_HOST, DB_USER, DB_PASSWORD and DB_NAME.');
    return openLocalStorage();
  }
  if (!env.DB_USER || !env.DB_PASSWORD || !env.DB_NAME) throw new Error('Incomplete MySQL configuration.');
  const pool = mysql.createPool({
    host: env.DB_HOST, port: Number(env.DB_PORT || 3306), user: env.DB_USER,
    password: env.DB_PASSWORD, database: env.DB_NAME, charset: 'utf8mb4',
    connectionLimit: 5, queueLimit: 25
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
  await pool.query(`CREATE TABLE IF NOT EXISTS library_covers (
    document_id CHAR(36) NOT NULL PRIMARY KEY, mime VARCHAR(64) NOT NULL, contents MEDIUMBLOB NOT NULL,
    FOREIGN KEY (document_id) REFERENCES library_documents(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await pool.query(`CREATE TABLE IF NOT EXISTS library_institutions (
    id CHAR(36) NOT NULL PRIMARY KEY, name VARCHAR(255) NOT NULL,
    created CHAR(24) NOT NULL, UNIQUE KEY uniq_institution_name (name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await pool.query(`CREATE TABLE IF NOT EXISTS library_users (
    id CHAR(36) NOT NULL PRIMARY KEY, name VARCHAR(200) NOT NULL,
    email VARCHAR(255) NOT NULL, password_hash TEXT NOT NULL,
    role VARCHAR(32) NOT NULL DEFAULT 'editor',
    institution_id CHAR(36) NULL, active TINYINT(1) NOT NULL DEFAULT 1,
    created CHAR(24) NOT NULL,
    UNIQUE KEY uniq_user_email (email),
    INDEX idx_user_institution (institution_id),
    FOREIGN KEY (institution_id) REFERENCES library_institutions(id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await pool.query(`CREATE TABLE IF NOT EXISTS library_announcements (
    id CHAR(36) NOT NULL PRIMARY KEY, kind VARCHAR(32) NOT NULL,
    title VARCHAR(255) NOT NULL, body TEXT NOT NULL,
    created CHAR(24) NOT NULL, INDEX idx_announcement_created (created)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

  const userSelect = `SELECT u.id, u.name, u.email, u.password_hash, u.role, u.institution_id,
    u.active, u.created, i.name AS institution_name
    FROM library_users u LEFT JOIN library_institutions i ON i.id = u.institution_id`;

  return {
    async list() {
      const [records] = await pool.query('SELECT metadata FROM library_documents ORDER BY created DESC, id DESC');
      return records.map(row => JSON.parse(row.metadata));
    },
    async get(id) {
      const [records] = await pool.execute('SELECT metadata FROM library_documents WHERE id=?', [id]);
      if (!records.length) return null;
      const [chunks] = await pool.execute('SELECT contents FROM library_file_chunks WHERE document_id=? ORDER BY chunk_number', [id]);
      return { record: JSON.parse(records[0].metadata), bytes: Buffer.concat(chunks.map(chunk => chunk.contents)) };
    },
    async add(record, bytes, cover = null) {
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        await connection.execute('INSERT INTO library_documents (id,created,metadata) VALUES (?,?,?)',
          [record.id, record.created, JSON.stringify(record)]);
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
          await connection.execute('INSERT INTO library_file_chunks (document_id,chunk_number,contents) VALUES (?,?,?)',
            [record.id, offset / chunkSize, bytes.subarray(offset, offset + chunkSize)]);
        }
        if (cover) {
          await connection.execute('INSERT INTO library_covers (document_id,mime,contents) VALUES (?,?,?)',
            [record.id, cover.mime, cover.bytes]);
        }
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally { connection.release(); }
    },
    async updateDocument(id, record, bytes = null, cover = null, removeCover = false) {
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        await connection.execute('UPDATE library_documents SET metadata=? WHERE id=?', [JSON.stringify(record), id]);
        if (bytes) {
          await connection.execute('DELETE FROM library_file_chunks WHERE document_id=?', [id]);
          for (let offset = 0; offset < bytes.length; offset += chunkSize) {
            await connection.execute('INSERT INTO library_file_chunks (document_id,chunk_number,contents) VALUES (?,?,?)',
              [id, offset / chunkSize, bytes.subarray(offset, offset + chunkSize)]);
          }
        }
        if (removeCover) {
          await connection.execute('DELETE FROM library_covers WHERE document_id=?', [id]);
        } else if (cover) {
          await connection.execute('REPLACE INTO library_covers (document_id,mime,contents) VALUES (?,?,?)',
            [id, cover.mime, cover.bytes]);
        }
        await connection.commit();
        return record;
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally { connection.release(); }
    },
    async getCover(id) {
      const [rows] = await pool.execute('SELECT mime, contents FROM library_covers WHERE document_id=?', [id]);
      return rows[0] ? { mime: rows[0].mime, bytes: rows[0].contents } : null;
    },
    async deleteDocument(id) {
      const [result] = await pool.execute('DELETE FROM library_documents WHERE id=?', [id]);
      return result.affectedRows > 0;
    },
    async listInstitutions() {
      const [rows] = await pool.query('SELECT id, name, created FROM library_institutions ORDER BY name ASC');
      return rows;
    },
    async getInstitution(id) {
      const [rows] = await pool.execute('SELECT id, name, created FROM library_institutions WHERE id=?', [id]);
      return rows[0] || null;
    },
    async addInstitution(inst) {
      await pool.execute('INSERT INTO library_institutions (id, name, created) VALUES (?,?,?)',
        [inst.id, inst.name, inst.created]);
      return inst;
    },
    async deleteInstitution(id) {
      const [users] = await pool.execute('SELECT COUNT(*) AS cnt FROM library_users WHERE institution_id=?', [id]);
      if (users[0].cnt > 0) return { ok: false, reason: 'in_use' };
      const [result] = await pool.execute('DELETE FROM library_institutions WHERE id=?', [id]);
      return { ok: result.affectedRows > 0 };
    },
    async listUsers() {
      const [rows] = await pool.query(`${userSelect} ORDER BY u.created DESC, u.id DESC`);
      return rows.map(row => publicUser(mapUserRow(row)));
    },
    async getUserByEmail(email) {
      const [rows] = await pool.execute(`${userSelect} WHERE u.email=?`, [email]);
      return mapUserRow(rows[0]);
    },
    async getUserById(id) {
      const [rows] = await pool.execute(`${userSelect} WHERE u.id=?`, [id]);
      return publicUser(mapUserRow(rows[0]));
    },
    async addUser(user) {
      await pool.execute(
        'INSERT INTO library_users (id, name, email, password_hash, role, institution_id, active, created) VALUES (?,?,?,?,?,?,?,?)',
        [user.id, user.name, user.email, user.passwordHash, user.role, user.institutionId, user.active ? 1 : 0, user.created]
      );
      return this.getUserById(user.id);
    },
    async updateUser(id, patch) {
      const sets = [];
      const values = [];
      if (patch.name !== undefined) { sets.push('name=?'); values.push(patch.name); }
      if (patch.email !== undefined) { sets.push('email=?'); values.push(patch.email); }
      if (patch.institutionId !== undefined) { sets.push('institution_id=?'); values.push(patch.institutionId); }
      if (patch.active !== undefined) { sets.push('active=?'); values.push(patch.active ? 1 : 0); }
      if (patch.passwordHash !== undefined) { sets.push('password_hash=?'); values.push(patch.passwordHash); }
      if (!sets.length) return this.getUserById(id);
      values.push(id);
      await pool.execute(`UPDATE library_users SET ${sets.join(', ')} WHERE id=?`, values);
      return this.getUserById(id);
    },
    async deleteUser(id) {
      const [result] = await pool.execute('DELETE FROM library_users WHERE id=?', [id]);
      return result.affectedRows > 0;
    },
    async listAnnouncements() {
      const [rows] = await pool.query('SELECT id, kind, title, body, created FROM library_announcements ORDER BY created DESC, id DESC');
      return rows;
    },
    async addAnnouncement(item) {
      await pool.execute('INSERT INTO library_announcements (id, kind, title, body, created) VALUES (?,?,?,?,?)',
        [item.id, item.kind, item.title, item.body, item.created]);
      return item;
    },
    async deleteAnnouncement(id) {
      const [result] = await pool.execute('DELETE FROM library_announcements WHERE id=?', [id]);
      return result.affectedRows > 0;
    }
  };
}

async function openLocalStorage() {
  const { DatabaseSync } = await import('node:sqlite');
  const directory = resolve('.data');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(resolve(directory, 'library.sqlite'));
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`CREATE TABLE IF NOT EXISTS library_documents (
    id TEXT PRIMARY KEY, created TEXT NOT NULL, metadata TEXT NOT NULL, contents BLOB NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS library_covers (
    document_id TEXT PRIMARY KEY REFERENCES library_documents(id) ON DELETE CASCADE,
    mime TEXT NOT NULL, contents BLOB NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS library_institutions (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, created TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS library_users (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'editor',
    institution_id TEXT NULL REFERENCES library_institutions(id) ON DELETE SET NULL,
    active INTEGER NOT NULL DEFAULT 1, created TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS library_announcements (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, created TEXT NOT NULL
  )`);

  const list = db.prepare('SELECT metadata FROM library_documents ORDER BY created DESC,id DESC');
  const get = db.prepare('SELECT metadata, contents FROM library_documents WHERE id=?');
  const add = db.prepare('INSERT INTO library_documents (id,created,metadata,contents) VALUES (?,?,?,?)');
  const updateDocMeta = db.prepare('UPDATE library_documents SET metadata=? WHERE id=?');
  const updateDocFull = db.prepare('UPDATE library_documents SET metadata=?, contents=? WHERE id=?');
  const addCover = db.prepare('INSERT OR REPLACE INTO library_covers (document_id,mime,contents) VALUES (?,?,?)');
  const delCover = db.prepare('DELETE FROM library_covers WHERE document_id=?');
  const getCoverStmt = db.prepare('SELECT mime, contents FROM library_covers WHERE document_id=?');
  const delDoc = db.prepare('DELETE FROM library_documents WHERE id=?');

  const listInst = db.prepare('SELECT id, name, created FROM library_institutions ORDER BY name ASC');
  const getInst = db.prepare('SELECT id, name, created FROM library_institutions WHERE id=?');
  const addInst = db.prepare('INSERT INTO library_institutions (id, name, created) VALUES (?,?,?)');
  const countInstUsers = db.prepare('SELECT COUNT(*) AS cnt FROM library_users WHERE institution_id=?');
  const delInst = db.prepare('DELETE FROM library_institutions WHERE id=?');

  const userSelect = `SELECT u.id, u.name, u.email, u.password_hash, u.role, u.institution_id,
    u.active, u.created, i.name AS institution_name
    FROM library_users u LEFT JOIN library_institutions i ON i.id = u.institution_id`;
  const listUsers = db.prepare(`${userSelect} ORDER BY u.created DESC, u.id DESC`);
  const getUserByEmail = db.prepare(`${userSelect} WHERE u.email=?`);
  const getUserById = db.prepare(`${userSelect} WHERE u.id=?`);
  const addUser = db.prepare(
    'INSERT INTO library_users (id, name, email, password_hash, role, institution_id, active, created) VALUES (?,?,?,?,?,?,?,?)'
  );
  const delUser = db.prepare('DELETE FROM library_users WHERE id=?');

  const listAnn = db.prepare('SELECT id, kind, title, body, created FROM library_announcements ORDER BY created DESC, id DESC');
  const addAnn = db.prepare('INSERT INTO library_announcements (id, kind, title, body, created) VALUES (?,?,?,?,?)');
  const delAnn = db.prepare('DELETE FROM library_announcements WHERE id=?');

  return {
    list: () => list.all().map(row => JSON.parse(row.metadata)),
    get(id) {
      const entry = get.get(id);
      return entry ? { record: JSON.parse(entry.metadata), bytes: Buffer.from(entry.contents) } : null;
    },
    add(record, bytes, cover = null) {
      add.run(record.id, record.created, JSON.stringify(record), bytes);
      if (cover) addCover.run(record.id, cover.mime, cover.bytes);
    },
    updateDocument(id, record, bytes = null, cover = null, removeCover = false) {
      if (bytes) updateDocFull.run(JSON.stringify(record), bytes, id);
      else updateDocMeta.run(JSON.stringify(record), id);
      if (removeCover) delCover.run(id);
      else if (cover) addCover.run(id, cover.mime, cover.bytes);
      return record;
    },
    getCover(id) {
      const row = getCoverStmt.get(id);
      return row ? { mime: row.mime, bytes: Buffer.from(row.contents) } : null;
    },
    deleteDocument: id => delDoc.run(id).changes > 0,
    listInstitutions: () => listInst.all(),
    getInstitution: id => getInst.get(id) || null,
    addInstitution: inst => { addInst.run(inst.id, inst.name, inst.created); return inst; },
    deleteInstitution(id) {
      if (countInstUsers.get(id).cnt > 0) return { ok: false, reason: 'in_use' };
      return { ok: delInst.run(id).changes > 0 };
    },
    listUsers: () => listUsers.all().map(row => publicUser(mapUserRow(row))),
    getUserByEmail: email => mapUserRow(getUserByEmail.get(email)),
    getUserById: id => publicUser(mapUserRow(getUserById.get(id))),
    addUser(user) {
      addUser.run(user.id, user.name, user.email, user.passwordHash, user.role, user.institutionId, user.active ? 1 : 0, user.created);
      return publicUser(mapUserRow(getUserById.get(user.id)));
    },
    updateUser(id, patch) {
      const sets = [];
      const values = [];
      if (patch.name !== undefined) { sets.push('name=?'); values.push(patch.name); }
      if (patch.email !== undefined) { sets.push('email=?'); values.push(patch.email); }
      if (patch.institutionId !== undefined) { sets.push('institution_id=?'); values.push(patch.institutionId); }
      if (patch.active !== undefined) { sets.push('active=?'); values.push(patch.active ? 1 : 0); }
      if (patch.passwordHash !== undefined) { sets.push('password_hash=?'); values.push(patch.passwordHash); }
      if (sets.length) {
        values.push(id);
        db.prepare(`UPDATE library_users SET ${sets.join(', ')} WHERE id=?`).run(...values);
      }
      return publicUser(mapUserRow(getUserById.get(id)));
    },
    deleteUser: id => delUser.run(id).changes > 0,
    listAnnouncements: () => listAnn.all(),
    addAnnouncement: item => { addAnn.run(item.id, item.kind, item.title, item.body, item.created); return item; },
    deleteAnnouncement: id => delAnn.run(id).changes > 0
  };
}
