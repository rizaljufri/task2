"""Public document-grounded chatbot server (no sign-in required)."""

from __future__ import annotations

import os
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from rag import (
    DocumentKnowledgeBase,
    SearchResult,
    build_local_answer,
    format_location,
    tokenize,
)

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")


def _resolve_documents_dir() -> Path:
    raw = os.getenv("DOCUMENTS_DIR", "documents").strip() or "documents"
    candidate = Path(raw)
    return candidate if candidate.is_absolute() else (BASE_DIR / candidate)


BOT_TITLE = os.getenv("BOT_TITLE", "Asisten Dokumen Publik").strip() or "Asisten Dokumen Publik"
BOT_WELCOME = (
    os.getenv(
        "BOT_WELCOME",
        "Halo! Silakan ajukan pertanyaan seputar dokumen yang tersedia. Tidak perlu login.",
    ).strip()
    or "Halo! Silakan ajukan pertanyaan seputar dokumen yang tersedia. Tidak perlu login."
)
DOCUMENTS_DIR = _resolve_documents_dir()
STATIC_DIR = BASE_DIR / "static"

kb = DocumentKnowledgeBase(DOCUMENTS_DIR)

# Simple in-memory per-IP rate limiter for public access protection
RATE_LIMIT_WINDOW_SEC = 60
RATE_LIMIT_MAX_REQUESTS = 30
_ip_requests: dict[str, deque[float]] = defaultdict(deque)

app = FastAPI(title=BOT_TITLE, version="1.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


class ChatTurn(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(max_length=4000)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    history: list[ChatTurn] = Field(default_factory=list, max_length=20)


class SourceItem(BaseModel):
    filename: str
    page: int | None = None
    section: str | None = None
    location: str
    score: float
    excerpt: str


class ChatResponse(BaseModel):
    answer: str
    mode: str
    sources: list[SourceItem]


def _enforce_rate_limit(request: Request) -> None:
    client_ip = request.client.host if request.client else "unknown"
    now = time.monotonic()
    bucket = _ip_requests[client_ip]
    while bucket and now - bucket[0] > RATE_LIMIT_WINDOW_SEC:
        bucket.popleft()
    if len(bucket) >= RATE_LIMIT_MAX_REQUESTS:
        raise HTTPException(
            status_code=429,
            detail="Terlalu banyak permintaan dari IP ini. Silakan tunggu sebentar.",
        )
    bucket.append(now)


def _active_mode() -> str:
    if os.getenv("GEMINI_API_KEY", "").strip():
        return "gemini"
    if os.getenv("OPENAI_API_KEY", "").strip():
        return "openai"
    return "local"


def _build_search_query(query: str, history: list[ChatTurn]) -> str:
    """Enrich short follow-up queries (e.g. 'halaman berapa?') with recent user context."""
    follow_up_markers = ("halaman", "bab", "bagian", "pasal", "itu", "tersebut", "tadi", "maksudnya", "lanjut")
    lower = query.lower()
    prev_user_turns = [t.content.strip() for t in history if t.role == "user" and t.content.strip()]
    if prev_user_turns and (len(tokenize(query)) <= 3 or any(m in lower for m in follow_up_markers)):
        return f"{prev_user_turns[-1]} {query}"
    return query


def _build_grounded_prompt(query: str, results: list[SearchResult], history: list[ChatTurn]) -> str:
    context_blocks = []
    for idx, res in enumerate(results, start=1):
        loc = format_location(res.chunk.page, res.chunk.section, res.chunk.chunk_index)
        context_blocks.append(
            f"[Kutipan {idx} | File: {res.chunk.source} | Lokasi: {loc}]\n{res.chunk.text}"
        )
    context_text = "\n\n---\n\n".join(context_blocks) if context_blocks else "(Tidak ada kutipan yang cocok.)"

    history_lines = []
    for turn in history[-6:]:
        speaker = "Pengguna" if turn.role == "user" else "Asisten"
        history_lines.append(f"{speaker}: {turn.content}")
    history_text = "\n".join(history_lines) if history_lines else "(Belum ada riwayat)"

    return (
        "Anda adalah asisten layanan publik yang ramah dan akurat. "
        "Jawab pertanyaan pengguna dalam bahasa yang sama dengan pertanyaan (utamakan Bahasa Indonesia) "
        "HANYA berdasarkan kutipan dokumen sumber berikut.\n"
        "Aturan:\n"
        "1. Jangan mengarang fakta di luar kutipan dokumen.\n"
        "2. Jika informasi tidak ditemukan dalam kutipan dokumen, katakan dengan jujur bahwa informasi tersebut "
        "tidak ada di dokumen yang tersedia.\n"
        "3. Wajib cantumkan referensi sumber secara lengkap di setiap jawaban: nama file, nomor halaman (jika ada), "
        "dan bab/bagian (jika ada).\n\n"
        f"RIWAYAT PERCAKAPAN:\n{history_text}\n\n"
        f"DOKUMEN SUMBER:\n{context_text}\n\n"
        f"PERTANYAAN PENGGUNA:\n{query}"
    )


async def _ask_gemini(prompt: str) -> str:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    payload: dict[str, Any] = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.2},
    }
    headers = {"x-goog-api-key": api_key}
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(url, headers=headers, json=payload)
        resp.raise_for_status()
        data = resp.json()
    candidates = data.get("candidates") or []
    if not candidates:
        raise ValueError("Gemini tidak mengembalikan jawaban.")
    parts = candidates[0].get("content", {}).get("parts", [])
    text = "".join(p.get("text", "") for p in parts if not p.get("thought")).strip()
    if not text:
        raise ValueError("Respons Gemini kosong.")
    return text


async def _ask_openai(prompt: str) -> str:
    api_key = os.getenv("OPENAI_API_KEY", "").strip()
    base_url = (os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1").strip() or "https://api.openai.com/v1").rstrip("/")
    model = os.getenv("OPENAI_MODEL", "gpt-4o-mini").strip() or "gpt-4o-mini"
    payload = {
        "model": model,
        "temperature": 0.2,
        "messages": [
            {
                "role": "system",
                "content": "Jawab hanya berdasarkan dokumen sumber yang diberikan dan selalu cantumkan referensi file, halaman, serta bab/bagian.",
            },
            {"role": "user", "content": prompt},
        ],
    }
    headers = {"Authorization": f"Bearer {api_key}"}
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(f"{base_url}/chat/completions", headers=headers, json=payload)
        resp.raise_for_status()
        data = resp.json()
    choices = data.get("choices") or []
    if not choices:
        raise ValueError("OpenAI tidak mengembalikan jawaban.")
    return (choices[0].get("message", {}).get("content") or "").strip()


@app.get("/")
async def serve_index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/health")
async def health() -> dict[str, Any]:
    kb.ensure_fresh()
    return {
        "status": "ok",
        "title": BOT_TITLE,
        "welcome": BOT_WELCOME,
        "mode": _active_mode(),
        "document_count": len(kb.documents),
        "chunk_count": len(kb.chunks),
    }


@app.get("/api/documents")
async def list_documents() -> dict[str, Any]:
    kb.ensure_fresh()
    return {
        "documents": [
            {
                "filename": doc.filename,
                "extension": doc.extension,
                "size_bytes": doc.size_bytes,
                "chunk_count": doc.chunk_count,
            }
            for doc in kb.documents
        ],
        "mode": _active_mode(),
    }


@app.post("/api/reload")
async def reload_documents() -> dict[str, Any]:
    kb.reload()
    return {
        "reloaded": True,
        "document_count": len(kb.documents),
        "chunk_count": len(kb.chunks),
    }


@app.post("/api/chat", response_model=ChatResponse)
async def chat(req: ChatRequest, request: Request) -> ChatResponse:
    _enforce_rate_limit(request)
    query = req.message.strip()
    if not query:
        raise HTTPException(status_code=400, detail="Pertanyaan tidak boleh kosong.")

    if not kb.chunks:
        kb.ensure_fresh()

    if not kb.chunks:
        return ChatResponse(
            answer=(
                "Folder sumber dokumen saat ini masih kosong. Letakkan file "
                "(.txt, .md, .pdf, .docx, .csv, atau .json) ke dalam folder dokumen server."
            ),
            mode=_active_mode(),
            sources=[],
        )

    search_query = _build_search_query(query, req.history)
    results = kb.search(search_query, top_k=5)
    mode = _active_mode()

    if not results:
        answer = build_local_answer(query, [])
    elif mode == "gemini":
        try:
            answer = await _ask_gemini(_build_grounded_prompt(query, results, req.history))
        except Exception as exc:  # noqa: BLE001
            answer = (
                f"{build_local_answer(query, results)}\n\n"
                f"_(Fallback ke mode lokal karena panggilan Gemini gagal: {exc})_"
            )
            mode = "local"
    elif mode == "openai":
        try:
            answer = await _ask_openai(_build_grounded_prompt(query, results, req.history))
        except Exception as exc:  # noqa: BLE001
            answer = (
                f"{build_local_answer(query, results)}\n\n"
                f"_(Fallback ke mode lokal karena panggilan OpenAI gagal: {exc})_"
            )
            mode = "local"
    else:
        answer = build_local_answer(query, results)

    seen_locations: set[tuple[str, int | None, str | None]] = set()
    sources: list[SourceItem] = []
    for res in results:
        loc_key = (res.chunk.source, res.chunk.page, res.chunk.section)
        if loc_key in seen_locations:
            continue
        seen_locations.add(loc_key)
        loc_label = format_location(res.chunk.page, res.chunk.section, res.chunk.chunk_index)
        excerpt = res.chunk.text.strip().replace("\n", " ")
        if len(excerpt) > 160:
            excerpt = excerpt[:160].rsplit(" ", 1)[0] + "..."
        sources.append(
            SourceItem(
                filename=res.chunk.source,
                page=res.chunk.page,
                section=res.chunk.section,
                location=loc_label,
                score=round(res.score, 2),
                excerpt=excerpt,
            )
        )

    return ChatResponse(answer=answer, mode=mode, sources=sources)


if __name__ == "__main__":
    import uvicorn

    host = os.getenv("HOST", "0.0.0.0").strip() or "0.0.0.0"
    port = int(os.getenv("PORT", "8000"))
    uvicorn.run("app:app", host=host, port=port, reload=False)
