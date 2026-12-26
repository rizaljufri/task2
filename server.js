import express from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import { initializeApp, getApps, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { parseDocumentBuffer, ALLOWED_EXTENSIONS } from './lib/parser.js';
import { generateChatResponse } from './lib/rag.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfigPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'));

const adminApp =
  getApps().length > 0
    ? getApps()[0]
    : initializeApp({
        credential: applicationDefault(),
        projectId: firebaseConfig.projectId,
      });

const adminAuth = getAuth(adminApp);
const db = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const DEFAULT_ADMIN_EMAILS = (process.env.ADMIN_EMAILS || 'rizaljufri01@gmail.com')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

const DEFAULT_BOT_NAME = 'TanyaDok';
const DEFAULT_WELCOME =
  'Halo! Tanyakan apa saja tentang dokumen yang tersedia — tanpa perlu login. Jawaban dilengkapi referensi halaman & bagian dokumen.';

// In-memory cache for fast public chat retrieval (auto-invalidated on admin writes)
let cacheState = {
  loadedAt: 0,
  documents: [],
  chunks: [],
  config: null,
};
const CACHE_TTL_MS = 60_000;

function invalidateCache() {
  cacheState.loadedAt = 0;
}

let seedPromise = null;

async function seedInitialDocumentsIfNeeded(config) {
  if (config.seeded) return false;
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    const seedPath = path.join(__dirname, 'seed', 'initial-docs.json');
    if (!fs.existsSync(seedPath)) return false;

    const existingDocs = await db.collection('documents').limit(1).get();
    if (!existingDocs.empty) {
      await db.collection('app_config').doc('main').set({ seeded: true }, { merge: true });
      return false;
    }

    const items = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
    const now = new Date().toISOString();
    for (const parsed of items) {
      const docId = `doc_${crypto.randomBytes(8).toString('hex')}`;
      await db.collection('documents').doc(docId).set({
        title: parsed.title,
        originalFilename: parsed.originalFilename,
        fileType: parsed.fileType,
        fileSize: parsed.fileSize,
        chunkCount: parsed.chunkCount,
        charCount: parsed.charCount,
        pageOrSheetCount: parsed.pageOrSheetCount,
        summary: parsed.summary,
        suggestedQuestions: parsed.suggestedQuestions || [],
        isPublic: true,
        ownerId: 'initial-seed',
        createdAt: now,
        updatedAt: now,
      });
      await writeChunksBatched(docId, parsed, 'initial-seed');
    }

    await db.collection('app_config').doc('main').set({ seeded: true }, { merge: true });
    console.log(`[Seed] Auto-seeded ${items.length} initial documents into Firestore.`);
    return true;
  })().finally(() => {
    seedPromise = null;
  });

  return seedPromise;
}

const DEFAULT_GEMINI_MODEL = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();

async function getAppConfig() {
  const ref = db.collection('app_config').doc('main');
  const snap = await ref.get();
  if (!snap.exists) {
    const initial = {
      botName: DEFAULT_BOT_NAME,
      welcomeMessage: DEFAULT_WELCOME,
      adminEmails: DEFAULT_ADMIN_EMAILS,
      geminiApiKey: '',
      geminiModel: DEFAULT_GEMINI_MODEL,
      seeded: false,
      updatedAt: new Date().toISOString(),
    };
    await ref.set(initial);
    return initial;
  }
  const data = snap.data();
  const mergedAdmins = [
    ...new Set([
      ...DEFAULT_ADMIN_EMAILS,
      ...(Array.isArray(data.adminEmails) ? data.adminEmails.map((e) => String(e).toLowerCase()) : []),
    ]),
  ];
  return {
    botName: data.botName || DEFAULT_BOT_NAME,
    welcomeMessage: data.welcomeMessage || DEFAULT_WELCOME,
    adminEmails: mergedAdmins,
    geminiApiKey: data.geminiApiKey || '',
    geminiModel: (data.geminiModel || DEFAULT_GEMINI_MODEL).trim(),
    seeded: Boolean(data.seeded),
    updatedAt: data.updatedAt || new Date().toISOString(),
  };
}

async function loadKnowledgeBase() {
  const now = Date.now();
  if (cacheState.loadedAt && now - cacheState.loadedAt < CACHE_TTL_MS) {
    return cacheState;
  }

  let config = await getAppConfig();
  if (!config.seeded) {
    const didSeed = await seedInitialDocumentsIfNeeded(config);
    if (didSeed) {
      config = { ...config, seeded: true };
    }
  }

  const [docsSnap, chunksSnap] = await Promise.all([
    db.collection('documents').where('isPublic', '==', true).get(),
    db.collection('document_chunks').where('isPublic', '==', true).get(),
  ]);

  const documents = docsSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

  const chunks = chunksSnap.docs.map((c) => ({ id: c.id, ...c.data() }));

  cacheState = {
    loadedAt: now,
    documents,
    chunks,
    config,
  };
  return cacheState;
}

async function writeChunksBatched(docId, parsedDoc, ownerId) {
  const BATCH_LIMIT = 400;
  for (let i = 0; i < parsedDoc.chunks.length; i += BATCH_LIMIT) {
    const batch = db.batch();
    const slice = parsedDoc.chunks.slice(i, i + BATCH_LIMIT);
    slice.forEach((chunk, offset) => {
      const chunkIndex = i + offset;
      const chunkRef = db.collection('document_chunks').doc(`${docId}_${String(chunkIndex).padStart(4, '0')}`);
      batch.set(chunkRef, {
        docId,
        docTitle: parsedDoc.title,
        fileType: parsedDoc.fileType,
        chunkIndex,
        sectionLabel: chunk.sectionLabel,
        content: chunk.content,
        ownerId,
        isPublic: true,
      });
    });
    await batch.commit();
  }
}

async function deleteChunksForDoc(docId) {
  const snap = await db.collection('document_chunks').where('docId', '==', docId).get();
  if (snap.empty) return;
  const BATCH_LIMIT = 400;
  for (let i = 0; i < snap.docs.length; i += BATCH_LIMIT) {
    const batch = db.batch();
    snap.docs.slice(i, i + BATCH_LIMIT).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

// Middleware: verify Firebase ID Token and Admin email
async function requireAdmin(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Token autentikasi diperlukan. Silakan masuk sebagai Admin.' });
    }
    const idToken = authHeader.slice(7).trim();
    const decoded = await adminAuth.verifyIdToken(idToken);
    const email = (decoded.email || '').toLowerCase();
    const config = await getAppConfig();

    if (!email || !config.adminEmails.includes(email)) {
      return res.status(403).json({
        error: `Akun ${email || 'ini'} tidak memiliki akses Admin untuk mengelola dokumen.`,
      });
    }

    req.adminUser = {
      uid: decoded.uid,
      email,
      name: decoded.name || email,
      picture: decoded.picture || '',
    };
    return next();
  } catch (err) {
    console.error('[Auth] verifyIdToken failed:', err?.message || err);
    return res.status(401).json({ error: 'Sesi tidak valid atau telah berakhir. Silakan masuk kembali.' });
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25 MB per file
    files: 10,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return cb(new Error('Format file tidak didukung. Hanya PDF (.pdf), Word (.docx), dan Excel (.xlsx).'));
    }
    cb(null, true);
  },
});

const app = express();
app.use(express.json({ limit: '2mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// ================= PUBLIC ENDPOINTS (NO SIGN-IN REQUIRED) =================

app.get('/api/public/config', async (_req, res) => {
  try {
    const kb = await loadKnowledgeBase();
    const hasGemini = Boolean((kb.config.geminiApiKey || process.env.GEMINI_API_KEY || '').trim());
    res.json({
      botName: kb.config.botName,
      welcomeMessage: kb.config.welcomeMessage,
      aiMode: hasGemini ? 'gemini' : 'smart-search',
      docCount: kb.documents.length,
    });
  } catch (err) {
    console.error('[GET /api/public/config]', err);
    res.status(500).json({ error: 'Gagal memuat konfigurasi chatbot.' });
  }
});

app.get('/api/public/documents', async (_req, res) => {
  try {
    const kb = await loadKnowledgeBase();
    res.json({ documents: kb.documents });
  } catch (err) {
    console.error('[GET /api/public/documents]', err);
    res.status(500).json({ error: 'Gagal memuat daftar dokumen.' });
  }
});

app.get('/api/public/documents/:id/preview', async (req, res) => {
  try {
    const kb = await loadKnowledgeBase();
    const doc = kb.documents.find((d) => d.id === req.params.id);
    if (!doc) {
      return res.status(404).json({ error: 'Dokumen tidak ditemukan.' });
    }
    const previewChunks = kb.chunks
      .filter((c) => c.docId === doc.id)
      .sort((a, b) => a.chunkIndex - b.chunkIndex)
      .slice(0, 4)
      .map((c) => ({ sectionLabel: c.sectionLabel, content: c.content }));

    res.json({ document: doc, previewChunks });
  } catch (err) {
    console.error('[GET /api/public/documents/:id/preview]', err);
    res.status(500).json({ error: 'Gagal memuat pratinjau dokumen.' });
  }
});

app.post('/api/chat', async (req, res) => {
  try {
    const message = String(req.body?.message || '').trim();
    const docId = req.body?.docId ? String(req.body.docId).trim() : null;
    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-8) : [];

    if (!message) {
      return res.status(400).json({ error: 'Pertanyaan tidak boleh kosong.' });
    }
    if (message.length > 1500) {
      return res.status(400).json({ error: 'Pertanyaan terlalu panjang (maksimal 1500 karakter).' });
    }

    const kb = await loadKnowledgeBase();
    const result = await generateChatResponse({
      query: message,
      history,
      docId,
      chunks: kb.chunks,
      documents: kb.documents,
      geminiApiKey: kb.config.geminiApiKey,
      geminiModel: kb.config.geminiModel,
    });

    // Best-effort log to chat_logs
    db.collection('chat_logs')
      .add({
        question: message.slice(0, 1000),
        answerPreview: String(result.answer || '').slice(0, 480),
        mode: result.mode,
        sourceCount: (result.sources || []).length,
        createdAt: new Date().toISOString(),
      })
      .catch((e) => console.warn('[chat_logs] write skipped:', e?.message));

    res.json(result);
  } catch (err) {
    console.error('[POST /api/chat]', err);
    res.status(500).json({ error: 'Terjadi kesalahan saat memproses pertanyaan Anda.' });
  }
});

// ================= ADMIN ENDPOINTS (FIREBASE AUTH + ADMIN CHECK) =================

app.get('/api/admin/me', requireAdmin, async (req, res) => {
  try {
    const config = await getAppConfig();
    const kb = await loadKnowledgeBase();
    const logsSnap = await db.collection('chat_logs').orderBy('createdAt', 'desc').limit(15).get();
    const recentLogs = logsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    res.json({
      isAdmin: true,
      user: req.adminUser,
      config: {
        botName: config.botName,
        welcomeMessage: config.welcomeMessage,
        geminiModel: config.geminiModel || DEFAULT_GEMINI_MODEL,
        hasGeminiKey: Boolean((config.geminiApiKey || process.env.GEMINI_API_KEY || '').trim()),
        geminiKeySource: config.geminiApiKey ? 'admin' : process.env.GEMINI_API_KEY ? 'env' : 'none',
      },
      stats: {
        documentCount: kb.documents.length,
        chunkCount: kb.chunks.length,
        recentQuestions: recentLogs.length,
      },
      recentLogs,
    });
  } catch (err) {
    console.error('[GET /api/admin/me]', err);
    res.status(500).json({ error: 'Gagal memuat data admin.' });
  }
});

app.post('/api/admin/documents', requireAdmin, upload.array('files', 10), async (req, res) => {
  try {
    const files = req.files || [];
    if (files.length === 0) {
      return res.status(400).json({ error: 'Pilih minimal satu file (PDF, DOCX, atau XLSX).' });
    }

    const customTitle = files.length === 1 ? String(req.body?.title || '').trim() : '';
    const uploadedDocs = [];
    const errors = [];

    for (const file of files) {
      try {
        const parsed = await parseDocumentBuffer(file.buffer, file.originalname, customTitle);
        const docId = `doc_${crypto.randomBytes(8).toString('hex')}`;
        const now = new Date().toISOString();

        const docMeta = {
          title: parsed.title,
          originalFilename: parsed.originalFilename,
          fileType: parsed.fileType,
          fileSize: parsed.fileSize,
          chunkCount: parsed.chunkCount,
          charCount: parsed.charCount,
          pageOrSheetCount: parsed.pageOrSheetCount,
          summary: parsed.summary,
          suggestedQuestions: parsed.suggestedQuestions,
          isPublic: true,
          ownerId: req.adminUser.uid,
          createdAt: now,
          updatedAt: now,
        };

        await db.collection('documents').doc(docId).set(docMeta);
        await writeChunksBatched(docId, parsed, req.adminUser.uid);

        uploadedDocs.push({ id: docId, ...docMeta });
      } catch (fileErr) {
        errors.push({ filename: file.originalname, error: fileErr.message });
      }
    }

    invalidateCache();

    if (uploadedDocs.length === 0 && errors.length > 0) {
      return res.status(400).json({ error: errors[0].error, errors });
    }

    res.status(201).json({
      uploaded: uploadedDocs,
      errors,
    });
  } catch (err) {
    console.error('[POST /api/admin/documents]', err);
    res.status(500).json({ error: err.message || 'Gagal mengunggah dokumen.' });
  }
});

app.put('/api/admin/documents/:id', requireAdmin, upload.single('file'), async (req, res) => {
  try {
    const docId = req.params.id;
    const docRef = db.collection('documents').doc(docId);
    const existingSnap = await docRef.get();

    if (!existingSnap.exists) {
      return res.status(404).json({ error: 'Dokumen yang akan diganti tidak ditemukan.' });
    }

    const existing = existingSnap.data();
    const customTitle = String(req.body?.title || '').trim();

    if (!req.file) {
      // Allow title-only update if no new file is provided
      if (!customTitle) {
        return res.status(400).json({ error: 'Unggah file pengganti atau masukkan judul baru.' });
      }
      const updatedAt = new Date().toISOString();
      await docRef.update({ title: customTitle.slice(0, 180), updatedAt });
      invalidateCache();
      return res.json({ document: { id: docId, ...existing, title: customTitle.slice(0, 180), updatedAt } });
    }

    const parsed = await parseDocumentBuffer(req.file.buffer, req.file.originalname, customTitle);
    const now = new Date().toISOString();

    await deleteChunksForDoc(docId);

    const updatedMeta = {
      title: parsed.title,
      originalFilename: parsed.originalFilename,
      fileType: parsed.fileType,
      fileSize: parsed.fileSize,
      chunkCount: parsed.chunkCount,
      charCount: parsed.charCount,
      pageOrSheetCount: parsed.pageOrSheetCount,
      summary: parsed.summary,
      suggestedQuestions: parsed.suggestedQuestions,
      isPublic: true,
      ownerId: req.adminUser.uid,
      createdAt: existing.createdAt || now,
      updatedAt: now,
    };

    await docRef.set(updatedMeta);
    await writeChunksBatched(docId, parsed, req.adminUser.uid);
    invalidateCache();

    res.json({ document: { id: docId, ...updatedMeta } });
  } catch (err) {
    console.error('[PUT /api/admin/documents/:id]', err);
    res.status(500).json({ error: err.message || 'Gagal mengganti dokumen.' });
  }
});

app.delete('/api/admin/documents/:id', requireAdmin, async (req, res) => {
  try {
    const docId = req.params.id;
    const docRef = db.collection('documents').doc(docId);
    const snap = await docRef.get();
    if (!snap.exists) {
      return res.status(404).json({ error: 'Dokumen tidak ditemukan.' });
    }

    await deleteChunksForDoc(docId);
    await docRef.delete();
    invalidateCache();

    res.json({ deleted: true, id: docId });
  } catch (err) {
    console.error('[DELETE /api/admin/documents/:id]', err);
    res.status(500).json({ error: 'Gagal menghapus dokumen.' });
  }
});

app.put('/api/admin/settings', requireAdmin, async (req, res) => {
  try {
    const config = await getAppConfig();
    const botName = String(req.body?.botName || config.botName).trim().slice(0, 80) || DEFAULT_BOT_NAME;
    const welcomeMessage =
      String(req.body?.welcomeMessage || config.welcomeMessage).trim().slice(0, 500) || DEFAULT_WELCOME;
    const geminiModel =
      String(req.body?.geminiModel || config.geminiModel || DEFAULT_GEMINI_MODEL)
        .trim()
        .slice(0, 80) || DEFAULT_GEMINI_MODEL;

    const updates = {
      botName,
      welcomeMessage,
      geminiModel,
      adminEmails: config.adminEmails,
      updatedAt: new Date().toISOString(),
    };

    if (typeof req.body?.geminiApiKey === 'string') {
      updates.geminiApiKey = req.body.geminiApiKey.trim().slice(0, 256);
    } else {
      updates.geminiApiKey = config.geminiApiKey || '';
    }

    await db.collection('app_config').doc('main').set(updates, { merge: true });
    invalidateCache();

    res.json({
      botName: updates.botName,
      welcomeMessage: updates.welcomeMessage,
      geminiModel: updates.geminiModel,
      hasGeminiKey: Boolean((updates.geminiApiKey || process.env.GEMINI_API_KEY || '').trim()),
    });
  } catch (err) {
    console.error('[PUT /api/admin/settings]', err);
    res.status(500).json({ error: 'Gagal menyimpan pengaturan.' });
  }
});

// Multer error handler
app.use((err, _req, res, next) => {
  if (err instanceof multer.MulterError || err) {
    return res.status(400).json({ error: err.message || 'Gagal memproses file unggahan.' });
  }
  return next();
});

// Serve static Vite build in production
const distDir = path.join(__dirname, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
