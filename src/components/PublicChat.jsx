import React, { useState, useRef, useEffect, useMemo } from 'react';
import { marked } from 'marked';
import {
  Sparkles,
  Send,
  FileText,
  FileSpreadsheet,
  FileCode2,
  Menu,
  X,
  Sun,
  Moon,
  Share2,
  Check,
  Shield,
  BookOpen,
  RotateCcw,
  Copy,
  ChevronDown,
  ChevronUp,
  Eye,
  Filter,
  MessageSquareText,
  Lock,
} from 'lucide-react';

marked.setOptions({ breaks: true, gfm: true });

function renderSafeMarkdown(md) {
  const raw = marked.parse(String(md || ''));
  return raw.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '');
}

function formatFileSize(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FileTypeBadge({ type }) {
  const styles = {
    pdf: 'bg-rose-500/12 text-rose-600 dark:text-rose-300 border-rose-500/20',
    docx: 'bg-sky-500/12 text-sky-600 dark:text-sky-300 border-sky-500/20',
    xlsx: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 border-emerald-500/20',
  };
  const Icon = type === 'xlsx' ? FileSpreadsheet : type === 'docx' ? FileCode2 : FileText;
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide rounded-full border ${
        styles[type] || styles.pdf
      }`}
    >
      <Icon className="w-3 h-3" />
      {type}
    </span>
  );
}

function SourcePills({ sources = [] }) {
  const [expandedIdx, setExpandedIdx] = useState(null);
  if (!sources || sources.length === 0) return null;

  return (
    <div className="mt-3 pt-3 border-t border-slate-200/70 dark:border-slate-700/60">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2 flex items-center gap-1.5">
        <BookOpen className="w-3.5 h-3.5" />
        Sumber Referensi ({sources.length})
      </div>
      <div className="flex flex-wrap gap-1.5">
        {sources.map((src, idx) => {
          const isOpen = expandedIdx === idx;
          return (
            <button
              key={`${src.docId}-${idx}`}
              type="button"
              onClick={() => setExpandedIdx(isOpen ? null : idx)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium transition-all cursor-pointer border ${
                isOpen
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                  : 'bg-white/80 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-700 hover:border-indigo-400'
              }`}
            >
              <span className="truncate max-w-[160px]">{src.docTitle}</span>
              <span className={`text-[10px] ${isOpen ? 'text-indigo-100' : 'text-slate-400'}`}>
                · {src.sectionLabel}
              </span>
              {isOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          );
        })}
      </div>
      {expandedIdx !== null && sources[expandedIdx] && (
        <div className="mt-2.5 p-3 rounded-xl bg-slate-50/90 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-700/80 text-xs text-slate-600 dark:text-slate-300 leading-relaxed animate-fade-up">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="font-semibold text-slate-800 dark:text-slate-100">
              {sources[expandedIdx].docTitle} — {sources[expandedIdx].sectionLabel}
            </span>
            <FileTypeBadge type={sources[expandedIdx].fileType} />
          </div>
          <p className="whitespace-pre-line">{sources[expandedIdx].snippet}</p>
        </div>
      )}
    </div>
  );
}

export default function PublicChat({
  documents,
  config,
  darkMode,
  onToggleDark,
  onOpenAdmin,
}) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [selectedDocId, setSelectedDocId] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState(null);
  const [previewDoc, setPreviewDoc] = useState(null);
  const [previewChunks, setPreviewChunks] = useState([]);
  const [previewLoading, setPreviewLoading] = useState(false);

  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const selectedDoc = useMemo(
    () => documents.find((d) => d.id === selectedDocId) || null,
    [documents, selectedDocId]
  );

  const starterPrompts = useMemo(() => {
    if (selectedDoc?.suggestedQuestions?.length) {
      return [
        ...selectedDoc.suggestedQuestions,
        `Ringkas isi utama dari ${selectedDoc.title}`,
      ];
    }
    const fromDocs = documents.flatMap((d) => d.suggestedQuestions || []).slice(0, 4);
    if (fromDocs.length > 0) return fromDocs;
    return [
      'Dokumen apa saja yang tersedia saat ini?',
      'Ringkas poin-poin penting dari dokumen yang ada',
    ];
  }, [documents, selectedDoc]);

  async function handleSend(textOverride) {
    const text = (textOverride ?? input).trim();
    if (!text || loading) return;

    const userMsg = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
      time: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    setLoading(true);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          docId: selectedDocId,
          history: nextHistory.slice(-6).map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal mendapatkan jawaban.');

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          content: data.answer,
          sources: data.sources || [],
          suggestedFollowUps: data.suggestedFollowUps || [],
          time: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          content: `Maaf, terjadi kendala saat memproses pertanyaan: ${err.message}`,
          isError: true,
          time: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  async function handlePreview(doc) {
    setPreviewDoc(doc);
    setPreviewChunks([]);
    setPreviewLoading(true);
    try {
      const res = await fetch(`/api/public/documents/${encodeURIComponent(doc.id)}/preview`);
      const data = await res.json();
      if (res.ok) {
        setPreviewChunks(data.previewChunks || []);
      }
    } catch {
      // ignore
    } finally {
      setPreviewLoading(false);
    }
  }

  function handleShareLink() {
    const publicUrl = `${window.location.origin}/`;
    navigator.clipboard?.writeText(publicUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2200);
  }

  function handleCopyMessage(msg) {
    navigator.clipboard?.writeText(msg.content);
    setCopiedMsgId(msg.id);
    setTimeout(() => setCopiedMsgId(null), 1800);
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  return (
    <div className="h-screen w-full flex overflow-hidden bg-slate-50 dark:bg-[#0b0f19] text-slate-800 dark:text-slate-100 aurora-bg">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/40 backdrop-blur-xs lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar — Knowledge Base (Read-only for Public) */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-[300px] shrink-0 flex flex-col bg-white/80 dark:bg-slate-900/75 backdrop-blur-xl border-r border-slate-200/70 dark:border-slate-800/80 transition-transform duration-300 ease-out ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Brand Header */}
        <div className="p-4 flex items-center justify-between border-b border-slate-200/60 dark:border-slate-800/70">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-500 via-violet-500 to-fuchsia-500 flex items-center justify-center text-white shadow-lg shadow-indigo-500/25">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-extrabold text-base tracking-tight leading-tight">
                {config.botName || 'TanyaDok'}
              </h1>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Akses Publik · Tanpa Login
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Tutup menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* New Chat Button */}
        <div className="p-3">
          <button
            type="button"
            onClick={() => {
              setMessages([]);
              setSidebarOpen(false);
            }}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold text-sm hover:opacity-90 transition cursor-pointer shadow-sm"
          >
            <RotateCcw className="w-4 h-4" />
            Mulai Obrolan Baru
          </button>
        </div>

        {/* Document Filter List */}
        <div className="px-4 pt-2 pb-1 flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Dokumen Aktif ({documents.length})
          </span>
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-400 dark:text-slate-500">
            <Lock className="w-3 h-3" />
            Hanya Baca
          </span>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-4 space-y-1.5">
          {/* All Docs Pill */}
          <button
            type="button"
            onClick={() => {
              setSelectedDocId(null);
              setSidebarOpen(false);
            }}
            className={`w-full text-left p-2.5 rounded-2xl transition-all flex items-center gap-2.5 cursor-pointer border ${
              selectedDocId === null
                ? 'bg-indigo-50/90 dark:bg-indigo-500/15 border-indigo-300/80 dark:border-indigo-500/40 text-indigo-700 dark:text-indigo-200 shadow-xs'
                : 'border-transparent hover:bg-slate-100/80 dark:hover:bg-slate-800/60 text-slate-600 dark:text-slate-300'
            }`}
          >
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                selectedDocId === null
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500'
              }`}
            >
              <MessageSquareText className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold truncate">Semua Dokumen</div>
              <div className="text-[11px] opacity-70">Cari lintas seluruh file aktif</div>
            </div>
          </button>

          {/* Individual Documents */}
          {documents.length === 0 ? (
            <div className="p-4 text-center rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500">
              Belum ada dokumen tersedia.
            </div>
          ) : (
            documents.map((doc) => {
              const active = selectedDocId === doc.id;
              return (
                <div
                  key={doc.id}
                  className={`group rounded-2xl border transition-all ${
                    active
                      ? 'bg-indigo-50/90 dark:bg-indigo-500/15 border-indigo-300/80 dark:border-indigo-500/40 shadow-xs'
                      : 'bg-white/60 dark:bg-slate-800/40 border-slate-200/60 dark:border-slate-800 hover:border-indigo-300/60 dark:hover:border-indigo-500/30'
                  }`}
                >
                  <div className="p-2.5 flex items-start gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDocId(active ? null : doc.id);
                        setSidebarOpen(false);
                      }}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="text-[13px] font-semibold leading-snug line-clamp-2 text-slate-800 dark:text-slate-100">
                        {doc.title}
                      </div>
                      <div className="mt-1.5 flex items-center flex-wrap gap-1.5">
                        <FileTypeBadge type={doc.fileType} />
                        <span className="text-[11px] text-slate-400 dark:text-slate-500">
                          {doc.pageOrSheetCount || 1} {doc.fileType === 'xlsx' ? 'sheet' : 'hal'} ·{' '}
                          {formatFileSize(doc.fileSize)}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePreview(doc)}
                      title="Intip isi dokumen"
                      className="p-1.5 rounded-xl text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 transition cursor-pointer shrink-0"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Info & Admin Entry */}
        <div className="p-3 border-t border-slate-200/60 dark:border-slate-800/70 space-y-2">
          <button
            type="button"
            onClick={onOpenAdmin}
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-slate-100/80 dark:bg-slate-800/70 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-300 transition cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Shield className="w-4 h-4" />
              Panel Admin Dokumen
            </span>
            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/80 text-slate-500">
              Login
            </span>
          </button>
        </div>
      </aside>

      {/* Main Chat Column */}
      <main className="flex-1 flex flex-col min-w-0 relative">
        {/* Top Bar */}
        <header className="h-16 px-4 sm:px-6 flex items-center justify-between bg-white/60 dark:bg-slate-900/50 backdrop-blur-xl border-b border-slate-200/60 dark:border-slate-800/70 shrink-0 z-10">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-xl bg-white/80 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700"
              aria-label="Buka daftar dokumen"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm sm:text-base truncate">
                  {selectedDoc ? `Fokus: ${selectedDoc.title}` : 'Tanya Semua Dokumen'}
                </span>
                {selectedDoc && (
                  <button
                    type="button"
                    onClick={() => setSelectedDocId(null)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-full bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 hover:opacity-80 cursor-pointer"
                  >
                    Reset <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:block">
                {documents.length} dokumen aktif siap dijawab · PDF, Word, Excel
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleShareLink}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white/85 dark:bg-slate-800/85 border border-slate-200/80 dark:border-slate-700 hover:border-indigo-400 transition cursor-pointer shadow-2xs"
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  <span className="text-emerald-600 dark:text-emerald-400">Tersalin!</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Bagikan Link</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onToggleDark}
              className="p-2 rounded-xl bg-white/85 dark:bg-slate-800/85 border border-slate-200/80 dark:border-slate-700 hover:border-indigo-400 transition cursor-pointer"
              aria-label="Ubah tema"
            >
              {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-600" />}
            </button>
          </div>
        </header>

        {/* Chat Messages Area */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
          <div className="max-w-3xl mx-auto">
            {messages.length === 0 ? (
              /* Modern Welcoming Empty State */
              <div className="py-6 sm:py-12 flex flex-col items-center text-center animate-fade-up">
                <div className="w-16 h-16 rounded-3xl bg-gradient-to-tr from-indigo-500 via-violet-500 to-fuchsia-500 flex items-center justify-center text-white shadow-2xl shadow-indigo-500/30 mb-5 animate-float">
                  <Sparkles className="w-8 h-8" />
                </div>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border border-indigo-500/20 mb-3">
                  Asisten Dokumen Interaktif
                </span>
                <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white max-w-xl">
                  Mau cari info apa dari dokumen hari ini?
                </h2>
                <p className="mt-2.5 text-sm sm:text-base text-slate-500 dark:text-slate-400 max-w-lg leading-relaxed">
                  {config.welcomeMessage}
                </p>

                {/* Active docs mini pills on mobile */}
                {documents.length > 0 && (
                  <div className="mt-5 flex flex-wrap justify-center gap-2 max-w-xl">
                    {documents.map((doc) => (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() => setSelectedDocId(selectedDocId === doc.id ? null : doc.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition cursor-pointer ${
                          selectedDocId === doc.id
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                            : 'bg-white/80 dark:bg-slate-800/80 border-slate-200/80 dark:border-slate-700 hover:border-indigo-400'
                        }`}
                      >
                        <FileText className="w-3.5 h-3.5 opacity-75" />
                        <span className="truncate max-w-[180px]">{doc.title}</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Starter Prompt Cards */}
                <div className="mt-8 w-full grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
                  {starterPrompts.slice(0, 4).map((prompt, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => handleSend(prompt)}
                      className="group p-4 rounded-2xl bg-white/80 dark:bg-slate-800/70 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/80 hover:border-indigo-400 dark:hover:border-indigo-400 hover:shadow-md hover:-translate-y-0.5 transition-all cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-medium text-slate-700 dark:text-slate-200 leading-snug">
                          {prompt}
                        </span>
                        <Send className="w-4 h-4 text-slate-300 group-hover:text-indigo-500 shrink-0 mt-0.5 transition-colors" />
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              /* Message List */
              <div className="space-y-5 pb-4">
                {messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={msg.id}
                      className={`flex gap-3 animate-fade-up ${isUser ? 'justify-end' : 'justify-start'}`}
                    >
                      {!isUser && (
                        <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500 to-fuchsia-500 flex items-center justify-center text-white shrink-0 mt-1 shadow-md shadow-indigo-500/20">
                          <Sparkles className="w-4 h-4" />
                        </div>
                      )}
                      <div
                        className={`max-w-[88%] sm:max-w-[82%] rounded-3xl px-4 py-3.5 ${
                          isUser
                            ? 'bg-gradient-to-br from-indigo-600 to-violet-600 text-white rounded-br-lg shadow-lg shadow-indigo-500/20'
                            : msg.isError
                            ? 'bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 rounded-bl-lg'
                            : 'bg-white/88 dark:bg-slate-800/80 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/80 rounded-bl-lg shadow-sm'
                        }`}
                      >
                        {isUser ? (
                          <p className="text-[15px] leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                        ) : (
                          <>
                            <div
                              className="chat-prose text-slate-800 dark:text-slate-100"
                              dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(msg.content) }}
                            />
                            <SourcePills sources={msg.sources} />
                            {msg.suggestedFollowUps?.length > 0 && (
                              <div className="mt-3 flex flex-wrap gap-1.5">
                                {msg.suggestedFollowUps.slice(0, 2).map((q, idx) => (
                                  <button
                                    key={idx}
                                    type="button"
                                    onClick={() => handleSend(q)}
                                    className="text-xs px-2.5 py-1 rounded-full bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 transition cursor-pointer"
                                  >
                                    ✨ {q}
                                  </button>
                                ))}
                              </div>
                            )}
                          </>
                        )}
                        <div
                          className={`mt-2 flex items-center justify-between gap-3 text-[10px] ${
                            isUser ? 'text-indigo-100/80' : 'text-slate-400'
                          }`}
                        >
                          <span>{msg.time}</span>
                          {!isUser && !msg.isError && (
                            <button
                              type="button"
                              onClick={() => handleCopyMessage(msg)}
                              className="inline-flex items-center gap-1 hover:text-indigo-500 transition cursor-pointer"
                            >
                              {copiedMsgId === msg.id ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-500" /> Disalin
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" /> Salin
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {loading && (
                  <div className="flex gap-3 animate-fade-up">
                    <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500 to-fuchsia-500 flex items-center justify-center text-white shrink-0">
                      <Sparkles className="w-4 h-4 animate-spin" />
                    </div>
                    <div className="px-4 py-3.5 rounded-3xl rounded-bl-lg bg-white/85 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 flex items-center gap-2 text-sm text-slate-500 dark:text-slate-300">
                      <span className="flex gap-1">
                        <span className="w-2 h-2 rounded-full bg-indigo-500 animate-bounce [animation-delay:-0.2s]" />
                        <span className="w-2 h-2 rounded-full bg-violet-500 animate-bounce [animation-delay:-0.1s]" />
                        <span className="w-2 h-2 rounded-full bg-fuchsia-500 animate-bounce" />
                      </span>
                      <span>Membaca dokumen & menyusun jawaban...</span>
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>
        </div>

        {/* Floating Bottom Composer */}
        <div className="px-4 sm:px-6 pb-4 pt-2 shrink-0">
          <div className="max-w-3xl mx-auto">
            <div className="rounded-3xl bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl border border-slate-200/90 dark:border-slate-700/90 shadow-xl shadow-slate-900/5 dark:shadow-black/30 p-2 focus-within:border-indigo-500 focus-within:ring-4 focus-within:ring-indigo-500/10 transition-all">
              {selectedDoc && (
                <div className="px-3 pt-1 pb-1.5 flex items-center gap-1.5 text-[11px] text-indigo-600 dark:text-indigo-300 font-medium">
                  <Filter className="w-3 h-3" />
                  <span>Mencari khusus di: {selectedDoc.title}</span>
                </div>
              )}
              <div className="flex items-end gap-2">
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    e.target.style.height = 'auto';
                    e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`;
                  }}
                  onKeyDown={handleKeyDown}
                  placeholder="Tanyakan sesuatu tentang dokumen... (Tekan Enter untuk kirim)"
                  className="flex-1 resize-none bg-transparent px-3.5 py-2.5 text-sm sm:text-[15px] text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none max-h-36"
                />
                <button
                  type="button"
                  disabled={!input.trim() || loading}
                  onClick={() => handleSend()}
                  className="h-10 w-10 sm:w-auto sm:px-4 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold text-sm flex items-center justify-center gap-1.5 shadow-md shadow-indigo-500/25 transition cursor-pointer shrink-0"
                >
                  <Send className="w-4 h-4" />
                  <span className="hidden sm:inline">Kirim</span>
                </button>
              </div>
            </div>
            <p className="mt-2 text-center text-[11px] text-slate-400 dark:text-slate-500">
              Jawaban disusun berdasarkan isi dokumen aktif. Verifikasi detail penting pada referensi halaman yang dikutip.
            </p>
          </div>
        </div>
      </main>

      {/* Quick Document Preview Modal */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 border-b border-slate-200/80 dark:border-slate-800 flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <FileTypeBadge type={previewDoc.fileType} />
                  <span className="text-xs text-slate-400">
                    {previewDoc.pageOrSheetCount || 1} {previewDoc.fileType === 'xlsx' ? 'sheet' : 'halaman'} ·{' '}
                    {formatFileSize(previewDoc.fileSize)}
                  </span>
                </div>
                <h3 className="font-bold text-lg text-slate-900 dark:text-white">{previewDoc.title}</h3>
                <p className="text-xs text-slate-400 mt-0.5">{previewDoc.originalFilename}</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {previewLoading ? (
                <p className="text-sm text-slate-500">Memuat cuplikan dokumen...</p>
              ) : previewChunks.length === 0 ? (
                <p className="text-sm text-slate-500">{previewDoc.summary}</p>
              ) : (
                previewChunks.map((ch, idx) => (
                  <div
                    key={idx}
                    className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70"
                  >
                    <div className="text-xs font-bold text-indigo-600 dark:text-indigo-300 mb-1.5">
                      {ch.sectionLabel}
                    </div>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                      {ch.content}
                    </p>
                  </div>
                ))
              )}
            </div>
            <div className="p-4 border-t border-slate-200/80 dark:border-slate-800 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedDocId(previewDoc.id);
                  setPreviewDoc(null);
                }}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold cursor-pointer"
              >
                Tanya Dokumen Ini
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
