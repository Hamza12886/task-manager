// server.js
// خادم Node.js بسيط (باستخدام وحدة http المدمجة فقط، بدون Express أو أي حزمة خارجية)
// يوفر REST API لإدارة المهام + يقدم ملفات الواجهة الأمامية (Frontend) بشكل ثابت

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const db = require('./db');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// ---------- أدوات مساعدة ----------

function sendJSON(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1e6) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const VALID_PRIORITIES = ['low', 'medium', 'high'];
const VALID_STATUSES = ['new', 'in_progress', 'completed'];

// التحقق من صحة بيانات المهمة (Validation)
function validateTask(payload, { partial = false } = {}) {
  const errors = [];
  const data = {};

  if (!partial || payload.title !== undefined) {
    const title = (payload.title || '').toString().trim();
    if (!title) errors.push('عنوان المهمة مطلوب ولا يمكن أن يكون فارغاً');
    else if (title.length > 200) errors.push('عنوان المهمة طويل جداً (الحد الأقصى 200 حرف)');
    data.title = title;
  }

  if (!partial || payload.description !== undefined) {
    const description = (payload.description || '').toString().trim();
    if (description.length > 2000) errors.push('الوصف طويل جداً (الحد الأقصى 2000 حرف)');
    data.description = description;
  }

  if (!partial || payload.due_date !== undefined) {
    const dueDate = (payload.due_date || '').toString().trim();
    if (dueDate && isNaN(Date.parse(dueDate))) {
      errors.push('تاريخ الاستحقاق غير صحيح');
    }
    data.due_date = dueDate || null;
  }

  if (!partial || payload.priority !== undefined) {
    const priority = (payload.priority || '').toString().trim();
    if (!VALID_PRIORITIES.includes(priority)) {
      errors.push('مستوى الأولوية يجب أن يكون: low أو medium أو high');
    }
    data.priority = priority;
  }

  if (!partial || payload.status !== undefined) {
    const status = (payload.status || '').toString().trim();
    if (!VALID_STATUSES.includes(status)) {
      errors.push('حالة المهمة يجب أن تكون: new أو in_progress أو completed');
    }
    data.status = status;
  }

  return { errors, data };
}

function rowToTask(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    due_date: row.due_date,
    priority: row.priority,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// ---------- منطق REST API ----------

async function handleApi(req, res, pathname, query) {
  try {
    // GET /api/tasks?search=&status=&priority=&sort=
    if (pathname === '/api/tasks' && req.method === 'GET') {
      let sql = 'SELECT * FROM tasks WHERE 1=1';
      const params = [];

      if (query.get('search')) {
        sql += ' AND title LIKE ?';
        params.push(`%${query.get('search')}%`);
      }
      if (query.get('status') && VALID_STATUSES.includes(query.get('status'))) {
        sql += ' AND status = ?';
        params.push(query.get('status'));
      }
      if (query.get('priority') && VALID_PRIORITIES.includes(query.get('priority'))) {
        sql += ' AND priority = ?';
        params.push(query.get('priority'));
      }

      const sortMap = {
        due_date: 'due_date',
        priority: "CASE priority WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END",
        created_at: 'created_at',
      };
      const sortKey = query.get('sort');
      if (sortKey && sortMap[sortKey]) {
        const dir = query.get('dir') === 'asc' ? 'ASC' : 'DESC';
        sql += ` ORDER BY ${sortMap[sortKey]} ${dir}`;
      } else {
        sql += ' ORDER BY created_at DESC';
      }

      const stmt = db.prepare(sql);
      const rows = stmt.all(...params);
      return sendJSON(res, 200, { tasks: rows.map(rowToTask) });
    }

    // GET /api/stats
    if (pathname === '/api/stats' && req.method === 'GET') {
      const all = db.prepare('SELECT * FROM tasks').all();
      const now = new Date();
      const total = all.length;
      const completed = all.filter((t) => t.status === 'completed').length;
      const inProgress = all.filter((t) => t.status === 'in_progress').length;
      const overdue = all.filter(
        (t) => t.due_date && t.status !== 'completed' && new Date(t.due_date) < now
      ).length;
      return sendJSON(res, 200, { total, completed, in_progress: inProgress, overdue });
    }

    // POST /api/tasks
    if (pathname === '/api/tasks' && req.method === 'POST') {
      const payload = await readBody(req);
      const { errors, data } = validateTask(payload);
      if (errors.length) return sendJSON(res, 400, { errors });

      const now = new Date().toISOString();
      const stmt = db.prepare(
        `INSERT INTO tasks (title, description, due_date, priority, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      const info = stmt.run(
        data.title,
        data.description || '',
        data.due_date,
        data.priority,
        data.status,
        now,
        now
      );
      const created = db.prepare('SELECT * FROM tasks WHERE id = ?').get(info.lastInsertRowid);
      return sendJSON(res, 201, { task: rowToTask(created) });
    }

    // PUT /api/tasks/:id
    const idMatch = pathname.match(/^\/api\/tasks\/(\d+)$/);
    if (idMatch && req.method === 'PUT') {
      const id = Number(idMatch[1]);
      const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
      if (!existing) return sendJSON(res, 404, { errors: ['المهمة غير موجودة'] });

      const payload = await readBody(req);
      const { errors, data } = validateTask(payload, { partial: true });
      if (errors.length) return sendJSON(res, 400, { errors });

      const merged = { ...existing, ...data };
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE tasks SET title = ?, description = ?, due_date = ?, priority = ?, status = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        merged.title,
        merged.description || '',
        merged.due_date,
        merged.priority,
        merged.status,
        now,
        id
      );
      const updated = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
      return sendJSON(res, 200, { task: rowToTask(updated) });
    }

    // DELETE /api/tasks/:id
    if (idMatch && req.method === 'DELETE') {
      const id = Number(idMatch[1]);
      const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
      if (!existing) return sendJSON(res, 404, { errors: ['المهمة غير موجودة'] });
      db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
      return sendJSON(res, 200, { success: true });
    }

    return sendJSON(res, 404, { errors: ['المسار غير موجود'] });
  } catch (err) {
    console.error(err);
    return sendJSON(res, 500, { errors: ['حدث خطأ في الخادم، الرجاء المحاولة لاحقاً'] });
  }
}

// ---------- تقديم الملفات الثابتة (Frontend) ----------

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

function serveStatic(req, res, pathname) {
  let filePath = pathname === '/' ? '/index.html' : pathname;
  filePath = path.join(PUBLIC_DIR, filePath);

  // منع الخروج من مجلد public (Path Traversal)
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('404 - الصفحة غير موجودة');
      }
      res.writeHead(500);
      return res.end('Server error');
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

// ---------- الخادم الرئيسي ----------

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
  const pathname = parsedUrl.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }

  if (pathname.startsWith('/api/')) {
    return handleApi(req, res, pathname, parsedUrl.searchParams);
  }

  return serveStatic(req, res, pathname);
});

server.listen(PORT, () => {
  console.log(`✅ الخادم يعمل على المنفذ ${PORT} -> http://localhost:${PORT}`);
});
