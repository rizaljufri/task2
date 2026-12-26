import { createRequire } from 'module';
import path from 'path';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';

const require = createRequire(import.meta.url);
const pdfParse = require('pdf-parse/lib/pdf-parse.js');

const CHUNK_SIZE = 1800;
const CHUNK_OVERLAP = 240;
const MAX_CHUNKS_PER_DOC = 300;

export const ALLOWED_EXTENSIONS = new Set(['.pdf', '.docx', '.xlsx', '.xls']);

export function detectFileType(filename = '') {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (ext === '.docx') return 'docx';
  if (ext === '.xlsx' || ext === '.xls') return 'xlsx';
  return null;
}

export function cleanTitle(filename = 'Dokumen') {
  const base = path.basename(filename, path.extname(filename));
  return base.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180) || 'Dokumen Tanpa Judul';
}

function normalizeText(text) {
  return (text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitIntoChunks(text, sectionLabel) {
  const cleaned = normalizeText(text);
  if (!cleaned) return [];

  const chunks = [];
  let start = 0;

  while (start < cleaned.length) {
    let end = Math.min(start + CHUNK_SIZE, cleaned.length);

    if (end < cleaned.length) {
      const slice = cleaned.slice(start, end);
      const lastParagraph = slice.lastIndexOf('\n\n');
      const lastSentence = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('.\n'));
      const lastNewline = slice.lastIndexOf('\n');

      if (lastParagraph > CHUNK_SIZE * 0.55) {
        end = start + lastParagraph + 2;
      } else if (lastSentence > CHUNK_SIZE * 0.55) {
        end = start + lastSentence + 2;
      } else if (lastNewline > CHUNK_SIZE * 0.65) {
        end = start + lastNewline + 1;
      }
    }

    const piece = cleaned.slice(start, end).trim();
    if (piece.length > 20) {
      chunks.push({
        sectionLabel,
        content: piece.slice(0, 3800),
      });
    }

    if (end >= cleaned.length) break;
    start = Math.max(end - CHUNK_OVERLAP, start + 1);
  }

  return chunks;
}

async function parsePdf(buffer) {
  const pages = [];
  const options = {
    pagerender: async (pageData) => {
      const textContent = await pageData.getTextContent({
        normalizeWhitespace: true,
        disableCombineTextItems: false,
      });
      let lastY = null;
      let pageText = '';
      for (const item of textContent.items) {
        if (lastY === item.transform[5] || lastY === null) {
          pageText += item.str;
        } else {
          pageText += '\n' + item.str;
        }
        lastY = item.transform[5];
      }
      pages.push(normalizeText(pageText));
      return pageText;
    },
  };

  const data = await pdfParse(buffer, options);
  const rawChunks = [];

  if (pages.length > 0) {
    pages.forEach((pageText, idx) => {
      if (!pageText || pageText.length < 15) return;
      const pageChunks = splitIntoChunks(pageText, `Halaman ${idx + 1}`);
      rawChunks.push(...pageChunks);
    });
  }

  if (rawChunks.length === 0 && data.text) {
    rawChunks.push(...splitIntoChunks(data.text, 'Isi Dokumen'));
  }

  const fullText = pages.join('\n\n') || normalizeText(data.text || '');
  return {
    pageOrSheetCount: data.numpages || pages.length || 1,
    fullText,
    chunks: rawChunks.slice(0, MAX_CHUNKS_PER_DOC),
  };
}

async function parseDocx(buffer) {
  const result = await mammoth.extractRawText({ buffer });
  const fullText = normalizeText(result.value || '');
  const paragraphs = fullText.split(/\n\n+/).filter((p) => p.trim().length > 0);
  const rawChunks = splitIntoChunks(fullText, 'Bagian Dokumen');
  const numberedChunks = rawChunks.map((c, idx) => ({
    sectionLabel: `Bagian ${idx + 1}`,
    content: c.content,
  }));

  return {
    pageOrSheetCount: Math.max(1, Math.ceil(paragraphs.length / 8)),
    fullText,
    chunks: numberedChunks.slice(0, MAX_CHUNKS_PER_DOC),
  };
}

async function parseXlsx(buffer) {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const sheetNames = workbook.SheetNames || [];
  const rawChunks = [];
  const fullParts = [];

  for (const sheetName of sheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    const nonEmptyRows = rows
      .map((row) => row.map((cell) => String(cell ?? '').trim()))
      .filter((row) => row.some((cell) => cell.length > 0));

    if (nonEmptyRows.length === 0) continue;

    const headers = nonEmptyRows[0];
    const lines = nonEmptyRows.map((row, rIdx) => {
      if (rIdx === 0) return `Header: ${row.filter(Boolean).join(' | ')}`;
      const pairs = row
        .map((val, cIdx) => {
          if (!val) return '';
          const col = headers[cIdx] ? `${headers[cIdx]}: ` : '';
          return `${col}${val}`;
        })
        .filter(Boolean);
      return `Baris ${rIdx}: ${pairs.join(' | ')}`;
    });

    const sheetText = `Sheet "${sheetName}"\n${lines.join('\n')}`;
    fullParts.push(sheetText);
    const sheetChunks = splitIntoChunks(sheetText, `Sheet: ${sheetName}`);
    rawChunks.push(...sheetChunks);
  }

  return {
    pageOrSheetCount: Math.max(1, sheetNames.length),
    fullText: fullParts.join('\n\n'),
    chunks: rawChunks.slice(0, MAX_CHUNKS_PER_DOC),
  };
}

function buildSummary(fullText) {
  const cleaned = normalizeText(fullText).replace(/\n+/g, ' ');
  if (!cleaned) return 'Dokumen berhasil diunggah.';
  return cleaned.length > 320 ? `${cleaned.slice(0, 317).trim()}...` : cleaned;
}

function buildSuggestedQuestions(title, fileType) {
  const lower = title.toLowerCase();
  if (lower.includes('otorisasi')) {
    return [
      `Apa saja jenis otorisasi yang diatur dalam ${title}?`,
      `Siapa pejabat berwenang dan batas kewenangan dalam ${title}?`,
    ];
  }
  if (lower.includes('pedoman')) {
    return [
      `Apa tujuan dan ruang lingkup utama dari ${title}?`,
      `Bagaimana tahapan atau prosedur utama dalam ${title}?`,
    ];
  }
  if (lower.includes('tko')) {
    return [
      `Unit kerja apa saja yang terlibat dalam ${title}?`,
      `Bagaimana alur tata kerja organisasi pada ${title}?`,
    ];
  }
  if (fileType === 'xlsx') {
    return [
      `Apa saja ringkasan data utama pada file ${title}?`,
      `Tampilkan poin atau angka penting dari ${title}.`,
    ];
  }
  return [
    `Apa poin-poin utama dari dokumen ${title}?`,
    `Jelaskan ketentuan atau prosedur penting di dalam ${title}.`,
  ];
}

export async function parseDocumentBuffer(buffer, originalFilename, customTitle = '') {
  const fileType = detectFileType(originalFilename);
  if (!fileType) {
    throw new Error('Format file tidak didukung. Gunakan file PDF (.pdf), Word (.docx), atau Excel (.xlsx).');
  }

  let parsed;
  if (fileType === 'pdf') {
    parsed = await parsePdf(buffer);
  } else if (fileType === 'docx') {
    parsed = await parseDocx(buffer);
  } else {
    parsed = await parseXlsx(buffer);
  }

  if (!parsed.chunks || parsed.chunks.length === 0) {
    throw new Error(
      'Tidak ada teks yang dapat diekstrak dari dokumen ini. Pastikan file tidak kosong atau bukan hasil scan gambar tanpa teks.'
    );
  }

  const title = (customTitle || '').trim().slice(0, 180) || cleanTitle(originalFilename);

  return {
    title,
    originalFilename: path.basename(originalFilename).slice(0, 250),
    fileType,
    fileSize: buffer.length,
    pageOrSheetCount: parsed.pageOrSheetCount,
    charCount: parsed.fullText.length,
    chunkCount: parsed.chunks.length,
    summary: buildSummary(parsed.fullText),
    suggestedQuestions: buildSuggestedQuestions(title, fileType),
    chunks: parsed.chunks,
  };
}
