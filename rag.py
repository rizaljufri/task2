"""Document loader, chunker, and BM25 retriever with page and chapter/section metadata."""

from __future__ import annotations

import csv
import io
import json
import math
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

from docx import Document as DocxDocument
from pypdf import PdfReader

SUPPORTED_EXTENSIONS = {".txt", ".md", ".pdf", ".docx", ".csv", ".json"}
TOKEN_PATTERN = re.compile(r"[0-9a-zA-ZÀ-ÿ]+", re.UNICODE)
MD_HEADING_PATTERN = re.compile(r"^#{1,4}\s+(.+?)\s*#*$")
CHAPTER_HEADING_PATTERN = re.compile(
    r"^(?:BAB\s+[IVXLCDM0-9]+(?:\s*[:.\-]?\s*.*)?|"
    r"BAGIAN\s+[IVXLCDM0-9A-Z]+(?:\s*[:.\-]?\s*.*)?|"
    r"PASAL\s+[0-9]+(?:\s*[:.\-]?\s*.*)?|"
    r"CHAPTER\s+[0-9IVXLCDM]+(?:\s*[:.\-]?\s*.*)?)$",
    re.IGNORECASE,
)

STOPWORDS = {
    "yang", "dan", "di", "ke", "dari", "untuk", "pada", "dengan", "adalah",
    "ini", "itu", "atau", "juga", "akan", "bisa", "dapat", "ada", "tidak",
    "dalam", "oleh", "sebagai", "agar", "karena", "jika", "bila", "saat",
    "the", "and", "is", "are", "was", "were", "for", "with", "that", "this",
    "from", "into", "about", "what", "how", "when", "where", "who", "which",
    "apa", "bagaimana", "kapan", "dimana", "siapa", "berapa", "mengapa", "kenapa",
}


@dataclass(frozen=True)
class DocumentSegment:
    """Extracted text segment tagged with optional page number and chapter/section heading."""

    page: int | None
    section: str | None
    text: str


@dataclass(frozen=True)
class DocumentChunk:
    """Represents a single searchable text chunk with source location metadata."""

    source: str
    chunk_index: int
    text: str
    tokens: tuple[str, ...]
    page: int | None = None
    section: str | None = None


@dataclass(frozen=True)
class DocumentInfo:
    """Summary metadata for a loaded source file."""

    filename: str
    extension: str
    size_bytes: int
    chunk_count: int


@dataclass(frozen=True)
class SearchResult:
    """Scored chunk returned by BM25 search."""

    chunk: DocumentChunk
    score: float


def tokenize(text: str) -> list[str]:
    """Tokenize text into lowercase searchable terms without common stopwords."""
    raw_tokens = TOKEN_PATTERN.findall(text.lower())
    filtered = [t for t in raw_tokens if len(t) > 1 and t not in STOPWORDS]
    return filtered if filtered else [t for t in raw_tokens if len(t) > 1]


def _normalize_heading(title: str) -> str:
    compact = re.sub(r"\s+", " ", title).strip()
    if len(compact) > 90:
        return compact[:87].rstrip() + "..."
    return compact


def _detect_heading(line: str) -> str | None:
    stripped = line.strip()
    if not stripped:
        return None
    md_match = MD_HEADING_PATTERN.match(stripped)
    if md_match:
        return _normalize_heading(md_match.group(1))
    if len(stripped) <= 100 and CHAPTER_HEADING_PATTERN.match(stripped):
        return _normalize_heading(stripped)
    return None


def _split_lines_by_headings(
    lines: Iterable[str],
    page: int | None,
    initial_section: str | None = None,
) -> tuple[list[DocumentSegment], str | None]:
    """Group lines into segments whenever a new heading/chapter is encountered."""
    segments: list[DocumentSegment] = []
    current_section = initial_section
    buffer: list[str] = []

    def flush() -> None:
        content = "\n".join(buffer).strip()
        if content:
            segments.append(DocumentSegment(page=page, section=current_section, text=content))
        buffer.clear()

    for raw_line in lines:
        line = raw_line.rstrip()
        heading = _detect_heading(line)
        if heading:
            flush()
            current_section = heading
            buffer.append(line.strip())
        else:
            buffer.append(line)

    flush()
    return segments, current_section


def _extract_txt_or_md_segments(path: Path) -> list[DocumentSegment]:
    raw = path.read_text(encoding="utf-8", errors="replace")
    segments, _ = _split_lines_by_headings(raw.splitlines(), page=None)
    return segments


def _extract_pdf_segments(path: Path) -> list[DocumentSegment]:
    reader = PdfReader(str(path))
    all_segments: list[DocumentSegment] = []
    current_section: str | None = None
    for page_num, page in enumerate(reader.pages, start=1):
        content = (page.extract_text() or "").strip()
        if not content:
            continue
        page_segments, current_section = _split_lines_by_headings(
            content.splitlines(),
            page=page_num,
            initial_section=current_section,
        )
        all_segments.extend(page_segments)
    return all_segments


def _extract_docx_segments(path: Path) -> list[DocumentSegment]:
    doc = DocxDocument(str(path))
    segments: list[DocumentSegment] = []
    current_section: str | None = None
    buffer: list[str] = []

    def flush() -> None:
        content = "\n".join(buffer).strip()
        if content:
            segments.append(DocumentSegment(page=None, section=current_section, text=content))
        buffer.clear()

    for para in doc.paragraphs:
        text = para.text.strip()
        if not text:
            continue
        style_name = (para.style.name if para.style else "") or ""
        heading = _detect_heading(text)
        if style_name.lower().startswith("heading") or heading:
            flush()
            current_section = _normalize_heading(heading or text)
            buffer.append(text)
        else:
            buffer.append(text)

    for table in doc.tables:
        for row in table.rows:
            cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
            if cells:
                buffer.append(" | ".join(cells))

    flush()
    return segments


def _extract_csv_segments(path: Path) -> list[DocumentSegment]:
    raw = path.read_text(encoding="utf-8", errors="replace")
    reader = csv.reader(io.StringIO(raw))
    rows = list(reader)
    if not rows:
        return []
    headers = rows[0]
    lines: list[str] = []
    for row in rows[1:]:
        pairs = [
            f"{headers[i] if i < len(headers) else f'Kolom {i + 1}'}: {val}"
            for i, val in enumerate(row)
            if val.strip()
        ]
        if pairs:
            lines.append(" | ".join(pairs))
    text = "\n".join(lines) if lines else raw
    return [DocumentSegment(page=None, section="Data Tabel CSV", text=text)] if text.strip() else []


def _extract_json_segments(path: Path) -> list[DocumentSegment]:
    raw = path.read_text(encoding="utf-8", errors="replace")
    try:
        parsed = json.loads(raw)
        text = json.dumps(parsed, ensure_ascii=False, indent=2)
    except json.JSONDecodeError:
        text = raw
    return [DocumentSegment(page=None, section="Data JSON", text=text)] if text.strip() else []


def extract_segments(path: Path) -> list[DocumentSegment]:
    """Extract text segments along with page and chapter/section metadata."""
    ext = path.suffix.lower()
    if ext in {".txt", ".md"}:
        return _extract_txt_or_md_segments(path)
    if ext == ".pdf":
        return _extract_pdf_segments(path)
    if ext == ".docx":
        return _extract_docx_segments(path)
    if ext == ".csv":
        return _extract_csv_segments(path)
    if ext == ".json":
        return _extract_json_segments(path)
    return []


def chunk_text(text: str, chunk_size: int = 900, overlap: int = 180) -> list[str]:
    """Split text into overlapping chunks along paragraph boundaries."""
    cleaned = re.sub(r"\r\n?", "\n", text).strip()
    if not cleaned:
        return []

    paragraphs = [p.strip() for p in re.split(r"\n{2,}", cleaned) if p.strip()]
    chunks: list[str] = []
    current = ""

    for para in paragraphs:
        if len(para) > chunk_size:
            if current:
                chunks.append(current.strip())
                current = ""
            start = 0
            while start < len(para):
                end = start + chunk_size
                piece = para[start:end].strip()
                if piece:
                    chunks.append(piece)
                if end >= len(para):
                    break
                start = max(end - overlap, start + 1)
            continue

        candidate = f"{current}\n\n{para}".strip() if current else para
        if len(candidate) <= chunk_size:
            current = candidate
        else:
            chunks.append(current.strip())
            tail = current[-overlap:] if overlap > 0 and len(current) > overlap else ""
            current = f"{tail}\n\n{para}".strip() if tail else para

    if current.strip():
        chunks.append(current.strip())
    return chunks


def format_location(
    page: int | None,
    section: str | None,
    chunk_index: int | None = None,
) -> str:
    """Format a human-readable location label from page and section metadata."""
    parts: list[str] = []
    if page is not None:
        parts.append(f"Halaman {page}")
    if section:
        parts.append(section)
    if parts:
        return " · ".join(parts)
    if chunk_index is not None:
        return f"Bagian {chunk_index + 1}"
    return "Dokumen utama"


class DocumentKnowledgeBase:
    """In-memory BM25 index synced with a single folder on disk."""

    def __init__(self, documents_dir: Path) -> None:
        self.documents_dir = documents_dir
        self.documents_dir.mkdir(parents=True, exist_ok=True)
        self.chunks: list[DocumentChunk] = []
        self.documents: list[DocumentInfo] = []
        self._doc_freqs: Counter[str] = Counter()
        self._avg_len: float = 0.0
        self._snapshot: tuple[tuple[str, int, int], ...] = ()
        self.reload()

    def _scan_files(self) -> list[Path]:
        files: list[Path] = []
        for path in sorted(self.documents_dir.rglob("*")):
            if path.is_file() and path.suffix.lower() in SUPPORTED_EXTENSIONS:
                if not path.name.startswith("~$"):
                    files.append(path)
        return files

    def _compute_snapshot(self, files: Iterable[Path]) -> tuple[tuple[str, int, int], ...]:
        items: list[tuple[str, int, int]] = []
        for f in files:
            stat = f.stat()
            rel = str(f.relative_to(self.documents_dir))
            items.append((rel, stat.st_mtime_ns, stat.st_size))
        return tuple(items)

    def ensure_fresh(self) -> bool:
        """Reload index automatically if files in the folder changed."""
        files = self._scan_files()
        current_snapshot = self._compute_snapshot(files)
        if current_snapshot != self._snapshot:
            self.reload(files=files, snapshot=current_snapshot)
            return True
        return False

    def reload(
        self,
        files: list[Path] | None = None,
        snapshot: tuple[tuple[str, int, int], ...] | None = None,
    ) -> None:
        """Rebuild the chunk index from all supported files in documents_dir."""
        if files is None:
            files = self._scan_files()
        if snapshot is None:
            snapshot = self._compute_snapshot(files)

        new_chunks: list[DocumentChunk] = []
        new_docs: list[DocumentInfo] = []
        doc_freqs: Counter[str] = Counter()

        for file_path in files:
            rel_name = str(file_path.relative_to(self.documents_dir)).replace("\\", "/")
            try:
                segments = extract_segments(file_path)
            except Exception as exc:  # noqa: BLE001
                segments = [
                    DocumentSegment(
                        page=None,
                        section=None,
                        text=f"[Gagal membaca dokumen {rel_name}: {exc}]",
                    )
                ]

            doc_chunk_idx = 0
            for seg in segments:
                for piece in chunk_text(seg.text):
                    toks = tuple(tokenize(piece))
                    new_chunks.append(
                        DocumentChunk(
                            source=rel_name,
                            chunk_index=doc_chunk_idx,
                            text=piece,
                            tokens=toks,
                            page=seg.page,
                            section=seg.section,
                        )
                    )
                    doc_freqs.update(set(toks))
                    doc_chunk_idx += 1

            new_docs.append(
                DocumentInfo(
                    filename=rel_name,
                    extension=file_path.suffix.lower(),
                    size_bytes=file_path.stat().st_size,
                    chunk_count=doc_chunk_idx,
                )
            )

        self.chunks = new_chunks
        self.documents = new_docs
        self._doc_freqs = doc_freqs
        self._avg_len = (
            sum(len(c.tokens) for c in new_chunks) / len(new_chunks)
            if new_chunks
            else 0.0
        )
        self._snapshot = snapshot

    def search(self, query: str, top_k: int = 5) -> list[SearchResult]:
        """Search indexed chunks using BM25 plus phrase/substring boost."""
        self.ensure_fresh()
        if not self.chunks:
            return []

        query_tokens = tokenize(query)
        query_lower = query.strip().lower()
        n_docs = len(self.chunks)
        k1 = 1.5
        b = 0.75

        scored: list[SearchResult] = []
        for chunk in self.chunks:
            score = 0.0
            if query_tokens and chunk.tokens:
                tf_map = Counter(chunk.tokens)
                doc_len = len(chunk.tokens)
                avg_len = self._avg_len or 1.0
                for term in query_tokens:
                    tf = tf_map.get(term, 0)
                    if tf == 0:
                        continue
                    df = self._doc_freqs.get(term, 0)
                    idf = math.log(1.0 + (n_docs - df + 0.5) / (df + 0.5))
                    denom = tf + k1 * (1.0 - b + b * (doc_len / avg_len))
                    score += idf * ((tf * (k1 + 1.0)) / denom)

            text_lower = chunk.text.lower()
            if query_lower and len(query_lower) >= 4 and query_lower in text_lower:
                score += 2.5

            if score > 0.0:
                scored.append(SearchResult(chunk=chunk, score=score))

        scored.sort(key=lambda r: r.score, reverse=True)
        return scored[:top_k]


def build_local_answer(query: str, results: list[SearchResult]) -> str:
    """Create a grounded answer with explicit page and chapter/section references."""
    if not results:
        return (
            "Maaf, saya tidak menemukan informasi yang cocok di dalam folder dokumen untuk "
            f"pertanyaan \"{query}\". Coba gunakan kata kunci lain atau pastikan dokumen terkait "
            "sudah diletakkan di folder sumber dokumen."
        )

    lines = ["Berdasarkan dokumen yang tersedia, berikut informasi yang paling relevan:\n"]
    seen_texts: set[str] = set()
    ref_labels: list[str] = []

    for res in results[:3]:
        snippet = res.chunk.text.strip()
        if snippet in seen_texts:
            continue
        seen_texts.add(snippet)
        loc = format_location(res.chunk.page, res.chunk.section, res.chunk.chunk_index)
        ref_label = f"{res.chunk.source} ({loc})"
        if ref_label not in ref_labels:
            ref_labels.append(ref_label)

        if len(snippet) > 600:
            snippet = snippet[:600].rsplit(" ", 1)[0] + "..."
        lines.append(f"**Sumber: `{res.chunk.source}` — {loc}**\n{snippet}\n")

    if ref_labels:
        lines.append("**Referensi:** " + "; ".join(ref_labels))

    lines.append(
        "\n_Catatan: Mode pencarian lokal aktif (tanpa API Key AI). "
        "Tambahkan `GEMINI_API_KEY` atau `OPENAI_API_KEY` di `.env` jika ingin jawaban dirangkum oleh AI._"
    )
    return "\n".join(lines)
