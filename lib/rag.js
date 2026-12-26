import { GoogleGenAI } from '@google/genai';

const STOPWORDS = new Set([
  // Indonesian
  'yang', 'dan', 'di', 'ke', 'dari', 'pada', 'untuk', 'dengan', 'adalah', 'ini', 'itu',
  'atau', 'dalam', 'tidak', 'ada', 'juga', 'akan', 'oleh', 'sebagai', 'dapat', 'bisa',
  'harus', 'saya', 'anda', 'kami', 'kita', 'mereka', 'apa', 'siapa', 'bagaimana', 'kapan',
  'dimana', 'mengapa', 'kenapa', 'berapa', 'apakah', 'tolong', 'jelaskan', 'sebutkan',
  'berikan', 'tentang', 'mengenai', 'terkait', 'dalam', 'secara', 'antara', 'serta', 'agar',
  'supaya', 'karena', 'jika', 'bila', 'kalau', 'maka', 'lebih', 'kurang', 'sudah', 'telah',
  'belum', 'sedang', 'masih', 'hanya', 'saja', 'pun', 'tersebut', 'yaitu', 'yakni', 'bahwa',
  'nya', 'dong', 'nih', 'sih', 'ya', 'halo', 'hai', 'selamat', 'pagi', 'siang', 'sore', 'malam',
  // English
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'have', 'has',
  'had', 'not', 'but', 'what', 'who', 'how', 'when', 'where', 'why', 'which', 'can', 'could',
  'would', 'should', 'about', 'into', 'please', 'tell', 'explain', 'show',
]);

function tokenize(text) {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s/-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

function isGreeting(msg) {
  const cleaned = (msg || '').toLowerCase().replace(/[^a-z\s]/g, '').trim();
  const greetings = [
    'halo', 'hai', 'hello', 'hi', 'hey', 'pagi', 'siang', 'sore', 'malam',
    'selamat pagi', 'selamat siang', 'selamat sore', 'selamat malam', 'assalamualaikum', 'tes', 'test',
  ];
  return greetings.includes(cleaned) || cleaned.length <= 3;
}

function isDocListQuery(msg) {
  const lower = (msg || '').toLowerCase();
  return (
    (lower.includes('dokumen') || lower.includes('file')) &&
    (lower.includes('apa saja') ||
      lower.includes('daftar') ||
      lower.includes('tersedia') ||
      lower.includes('list') ||
      lower.includes('ada berapa'))
  );
}

export function retrieveTopChunks(query, chunks, { docId = null, topK = 8 } = {}) {
  const pool = docId ? chunks.filter((c) => c.docId === docId) : chunks;
  if (pool.length === 0) return [];

  const queryTokens = tokenize(query);
  const uniqueQueryTokens = [...new Set(queryTokens)];
  const lowerQuery = (query || '').toLowerCase().trim();

  if (uniqueQueryTokens.length === 0) {
    return pool.slice(0, Math.min(topK, pool.length)).map((chunk) => ({ chunk, score: 1 }));
  }

  // Compute document frequency across pool for IDF weighting
  const df = new Map();
  for (const token of uniqueQueryTokens) {
    let count = 0;
    for (const c of pool) {
      const hay = `${c.docTitle} ${c.sectionLabel} ${c.content}`.toLowerCase();
      if (hay.includes(token)) count++;
    }
    df.set(token, count);
  }

  const N = pool.length;
  const avgLen = pool.reduce((sum, c) => sum + (c.content?.length || 1), 0) / Math.max(1, N);
  const k1 = 1.4;
  const b = 0.65;

  const scored = pool.map((chunk) => {
    const contentLower = (chunk.content || '').toLowerCase();
    const titleLower = (chunk.docTitle || '').toLowerCase();
    const sectionLower = (chunk.sectionLabel || '').toLowerCase();
    const docLen = chunk.content?.length || 1;

    let score = 0;
    let matchedTerms = 0;

    for (const token of uniqueQueryTokens) {
      const docFreq = df.get(token) || 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));

      // Count occurrences in content
      let tf = 0;
      let idx = contentLower.indexOf(token);
      while (idx !== -1 && tf < 25) {
        tf++;
        idx = contentLower.indexOf(token, idx + token.length);
      }

      if (tf > 0) {
        matchedTerms++;
        const normTf = (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (docLen / avgLen)));
        score += idf * normTf;
      }

      // Strong boost if query term matches document title
      if (titleLower.includes(token)) {
        score += idf * 2.2;
        if (tf === 0) matchedTerms += 0.5;
      }

      if (sectionLower.includes(token)) {
        score += idf * 0.8;
      }
    }

    // Exact phrase bonus
    if (lowerQuery.length >= 6 && contentLower.includes(lowerQuery)) {
      score += 6.0;
    }

    // Coverage bonus (matching multiple distinct query terms)
    if (uniqueQueryTokens.length > 1) {
      const coverage = matchedTerms / uniqueQueryTokens.length;
      score *= 0.6 + 0.8 * coverage;
    }

    return { chunk, score };
  });

  scored.sort((a, bItem) => bItem.score - aItem.score);
  const positive = scored.filter((item) => item.score > 0.15);
  return (positive.length > 0 ? positive : scored.slice(0, 3)).slice(0, topK);
}

function buildSmartFallbackAnswer(query, rankedChunks, documents) {
  if (isGreeting(query)) {
    const docNames = documents.map((d) => `**${d.title}** (${d.fileType.toUpperCase()})`).join(', ');
    return {
      answer:
        `Halo! 👋 Saya siap membantu Anda mencari informasi dan menjawab pertanyaan dari dokumen yang tersedia.\n\n` +
        (documents.length > 0
          ? `Saat ini ada **${documents.length} dokumen** yang siap ditanyakan: ${docNames}.\n\nSilakan ketik pertanyaan spesifik Anda, misalnya tentang prosedur, kewenangan, tujuan, atau data tertentu!`
          : `Belum ada dokumen yang diunggah saat ini. Silakan hubungi admin untuk mengunggah dokumen PDF, Word, atau Excel.`),
      sources: [],
      suggestedFollowUps: documents.flatMap((d) => d.suggestedQuestions || []).slice(0, 3),
    };
  }

  if (isDocListQuery(query)) {
    if (documents.length === 0) {
      return {
        answer: 'Saat ini belum ada dokumen yang tersedia di knowledge base.',
        sources: [],
        suggestedFollowUps: [],
      };
    }
    const lines = documents.map(
      (d, idx) =>
        `${idx + 1}. **${d.title}** (\`${d.fileType.toUpperCase()}\`, ${d.pageOrSheetCount || 1} ${
          d.fileType === 'xlsx' ? 'sheet' : 'halaman'
        })\n   ${d.summary || ''}`
    );
    return {
      answer: `Berikut adalah **${documents.length} dokumen** yang aktif dan dapat Anda tanyakan:\n\n${lines.join('\n\n')}`,
      sources: documents.map((d) => ({
        docId: d.id,
        docTitle: d.title,
        fileType: d.fileType,
        sectionLabel: 'Ringkasan Dokumen',
        snippet: d.summary || '',
      })),
      suggestedFollowUps: documents.flatMap((d) => d.suggestedQuestions || []).slice(0, 3),
    };
  }

  if (!rankedChunks || rankedChunks.length === 0 || rankedChunks[0].score < 0.25) {
    return {
      answer:
        `Maaf, saya belum menemukan bagian yang cocok persis dengan **"${query}"** di dalam dokumen yang tersedia.\n\n` +
        `Coba gunakan kata kunci yang lebih spesifik sesuai isi dokumen (misalnya nomor dokumen, istilah fungsi/unit kerja, jenis otorisasi, atau tahapan pengadaan).`,
      sources: [],
      suggestedFollowUps: documents.flatMap((d) => d.suggestedQuestions || []).slice(0, 3),
    };
  }

  const queryTokens = [...new Set(tokenize(query))];
  const topHits = rankedChunks.slice(0, 4);

  const sections = topHits.map(({ chunk }) => {
    // Pick the most relevant sentences from the chunk
    const sentences = chunk.content
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 20);

    const scoredSentences = sentences.map((s, idx) => {
      const lower = s.toLowerCase();
      let hits = 0;
      for (const t of queryTokens) {
        if (lower.includes(t)) hits++;
      }
      return { s, hits, idx };
    });

    scoredSentences.sort((a, bItem) => bItem.hits - a.hits || a.idx - bItem.idx);
    const picked = scoredSentences
      .slice(0, 3)
      .sort((a, bItem) => a.idx - bItem.idx)
      .map((item) => item.s)
      .join(' ');

    const excerpt = picked || chunk.content.slice(0, 380);
    return `### 📄 ${chunk.docTitle} — *${chunk.sectionLabel}*\n${excerpt}`;
  });

  const answer =
    `Berikut informasi paling relevan yang ditemukan dari dokumen:\n\n` +
    sections.join('\n\n') +
    `\n\n> 💡 *Klik badge sumber di bawah untuk melihat kutipan lengkapnya, atau ajukan pertanyaan lanjutan yang lebih spesifik.*`;

  const sources = topHits.map(({ chunk }) => ({
    docId: chunk.docId,
    docTitle: chunk.docTitle,
    fileType: chunk.fileType,
    sectionLabel: chunk.sectionLabel,
    snippet: chunk.content.slice(0, 420) + (chunk.content.length > 420 ? '...' : ''),
  }));

  const relatedDocs = [...new Set(topHits.map((h) => h.chunk.docTitle))];
  const suggestedFollowUps = [
    `Jelaskan lebih detail bagian dari ${relatedDocs[0]}`,
    `Apa syarat atau ketentuan lain yang terkait di ${relatedDocs[0]}?`,
  ];

  return { answer, sources, suggestedFollowUps };
}

export async function generateChatResponse({
  query,
  history = [],
  docId = null,
  chunks = [],
  documents = [],
  geminiApiKey = '',
  geminiModel = '',
}) {
  const effectiveKey = (geminiApiKey || process.env.GEMINI_API_KEY || '').trim();
  const effectiveModel = (geminiModel || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const ranked = retrieveTopChunks(query, chunks, { docId, topK: 8 });

  // Fast path for greetings or doc listing when no LLM is needed or no chunks exist
  if (!effectiveKey || chunks.length === 0) {
    const fallback = buildSmartFallbackAnswer(query, ranked, documents);
    return {
      ...fallback,
      mode: 'smart-search',
    };
  }

  try {
    const ai = new GoogleGenAI({ apiKey: effectiveKey });

    const docOverview = documents
      .map((d) => `- ${d.title} (${d.fileType.toUpperCase()}, ${d.pageOrSheetCount || 1} hal/sheet)`)
      .join('\n');

    const contextBlocks = ranked
      .map(
        ({ chunk }, i) =>
          `[SUMBER ${i + 1}: ${chunk.docTitle} | ${chunk.sectionLabel}]\n${chunk.content}`
      )
      .join('\n\n---\n\n');

    const recentHistory = (history || [])
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'Pengguna' : 'Asisten'}: ${String(m.content || '').slice(0, 600)}`)
      .join('\n');

    const systemInstruction = `Kamu adalah asisten AI dokumen yang ramah, modern, jelas, dan akurat dalam Bahasa Indonesia.
Aturan penting:
1. Jawab pertanyaan pengguna HANYA berdasarkan konteks dokumen yang diberikan di bawah.
2. Selalu sertakan rujukan sumber secara natural, misalnya: *(Sumber: Nama Dokumen, Halaman X)*.
3. Jika informasi tidak ditemukan di konteks dokumen, katakan dengan jujur dan sopan bahwa informasi tersebut tidak tercantum di dokumen yang tersedia, lalu sarankan topik terkait yang ada.
4. Gunakan format Markdown yang rapi (poin-poin, penebalan kata kunci, atau tabel jika cocok) agar enak dibaca dan tidak kaku.
5. Jangan pernah mengarang angka, pasal, atau nama pejabat yang tidak ada di dokumen.

Daftar dokumen aktif:
${docOverview || '(Belum ada dokumen)'}`;

    const prompt = `${recentHistory ? `Riwayat percakapan sebelumnya:\n${recentHistory}\n\n` : ''}Konteks Dokumen Relevan:\n${contextBlocks}\n\nPertanyaan Pengguna:\n${query}`;

    const response = await ai.models.generateContent({
      model: effectiveModel,
      contents: prompt,
      config: {
        systemInstruction,
        temperature: 0.25,
      },
    });

    const answerText = (response.text || '').trim();
    if (!answerText) {
      throw new Error('Empty Gemini response');
    }

    const sources = ranked.slice(0, 5).map(({ chunk }) => ({
      docId: chunk.docId,
      docTitle: chunk.docTitle,
      fileType: chunk.fileType,
      sectionLabel: chunk.sectionLabel,
      snippet: chunk.content.slice(0, 420) + (chunk.content.length > 420 ? '...' : ''),
    }));

    return {
      answer: answerText,
      sources,
      mode: 'gemini',
      suggestedFollowUps: documents.flatMap((d) => d.suggestedQuestions || []).slice(0, 3),
    };
  } catch (err) {
    console.error('[RAG] Gemini call failed, falling back to smart-search:', err?.message || err);
    const fallback = buildSmartFallbackAnswer(query, ranked, documents);
    return {
      ...fallback,
      mode: 'smart-search',
    };
  }
}
