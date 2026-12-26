import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { initializeApp, getApps, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { parseDocumentBuffer } from '../lib/parser.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const firebaseConfig = JSON.parse(fs.readFileSync(path.join(rootDir, 'firebase-applet-config.json'), 'utf8'));

const adminApp =
  getApps().length > 0
    ? getApps()[0]
    : initializeApp({
        credential: applicationDefault(),
        projectId: firebaseConfig.projectId,
      });

const db = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const SEED_FILES = [
  {
    filePath: '/home/antigravity/upload/a962838e-640f-4abd-80dd-b278a3e8f419/TKO.pdf',
    title: 'TKO Pengadaan Barang & Jasa',
  },
  {
    filePath: '/home/antigravity/upload/a962838e-640f-4abd-80dd-b278a3e8f419/PEDOMAN.pdf',
    title: 'Pedoman Pengadaan Barang & Jasa (SCM)',
  },
  {
    filePath: '/home/antigravity/upload/a962838e-640f-4abd-80dd-b278a3e8f419/OTORISASI.pdf',
    title: 'SK Otorisasi Investasi, Pengeluaran & Komitmen',
  },
];

async function run() {
  const existingSnap = await db.collection('documents').get();
  const existingNames = new Set(existingSnap.docs.map((d) => d.data().originalFilename));

  for (const item of SEED_FILES) {
    if (!fs.existsSync(item.filePath)) {
      console.warn(`File tidak ditemukan, dilewati: ${item.filePath}`);
      continue;
    }
    const originalFilename = path.basename(item.filePath);
    if (existingNames.has(originalFilename) && !process.argv.includes('--force')) {
      console.log(`Sudah ada di database, dilewati: ${originalFilename}`);
      continue;
    }

    console.log(`Memproses ${originalFilename}...`);
    const buffer = fs.readFileSync(item.filePath);
    const parsed = await parseDocumentBuffer(buffer, originalFilename, item.title);
    const docId = `doc_${crypto.randomBytes(8).toString('hex')}`;
    const now = new Date().toISOString();

    await db.collection('documents').doc(docId).set({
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
      ownerId: 'seed-admin',
      createdAt: now,
      updatedAt: now,
    });

    const BATCH_LIMIT = 400;
    for (let i = 0; i < parsed.chunks.length; i += BATCH_LIMIT) {
      const batch = db.batch();
      parsed.chunks.slice(i, i + BATCH_LIMIT).forEach((chunk, offset) => {
        const chunkIndex = i + offset;
        const ref = db.collection('document_chunks').doc(`${docId}_${String(chunkIndex).padStart(4, '0')}`);
        batch.set(ref, {
          docId,
          docTitle: parsed.title,
          fileType: parsed.fileType,
          chunkIndex,
          sectionLabel: chunk.sectionLabel,
          content: chunk.content,
          ownerId: 'seed-admin',
          isPublic: true,
        });
      });
      await batch.commit();
    }

    console.log(`Selesai: ${parsed.title} (${parsed.chunkCount} bagian, ${parsed.pageOrSheetCount} halaman)`);
  }

  console.log('Seeding selesai!');
  process.exit(0);
}

run().catch((err) => {
  console.error('Seed error:', err);
  process.exit(1);
});
