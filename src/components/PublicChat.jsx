import React, { useState, useRef, useEffect } from 'react';
import { marked } from 'marked';
import {
  Sparkles,
  Send,
  FileText,
  FileSpreadsheet,
  FileCode2,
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
} from 'lucide-react';

marked.setOptions({ breaks: true, gfm: true });

function renderSafeMarkdown(md) {
  const raw = marked.parse(String(md || ''));
  return raw.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '');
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
  config,
  darkMode,
  onToggleDark,
  onOpenAdmin,
}) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState(null);

  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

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
    <div className="h-screen w-full flex flex-col overflow-hidden bg-slate-50 dark:bg-[#0b0f19] text-slate-800 dark:text-slate-100 aurora-bg">
      {/* Clean Top Bar */}
      <header className="h-16 px-4 sm:px-6 flex items-center justify-between bg-white/60 dark:bg-slate-900/50 backdrop-blur-xl border-b border-slate-200/60 dark:border-slate-800/70 shrink-0 z-10">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-indigo-500 via-violet-500 to-fuchsia-500 flex items-center justify-center text-white shadow-lg shadow-indigo-500/25 shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <h1 className="font-extrabold text-base tracking-tight truncate">
            {config.botName || 'TanyaDok'}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white/85 dark:bg-slate-800/85 border border-slate-200/80 dark:border-slate-700 hover:border-indigo-400 transition cursor-pointer shadow-2xs"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Obrolan Baru</span>
            </button>
          )}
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
          <button
            type="button"
            onClick={onOpenAdmin}
            title="Panel Admin"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-100/90 dark:bg-slate-800/90 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-300 border border-slate-200/70 dark:border-slate-700/80 transition cursor-pointer"
          >
            <Shield className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Admin</span>
          </button>
        </div>
      </header>

      {/* Main Chat Area */}
      <main className="flex-1 flex flex-col min-h-0">
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
          <div className="max-w-3xl mx-auto h-full">
            {messages.length === 0 ? (
              /* Clean Minimal Empty State — no document list, no intro greeting */
              <div className="h-full min-h-[52vh] flex flex-col items-center justify-center text-center animate-fade-up">
                <div className="w-16 h-16 rounded-3xl bg-gradient-to-tr from-indigo-500 via-violet-500 to-fuchsia-500 flex items-center justify-center text-white shadow-2xl shadow-indigo-500/30 mb-5 animate-float">
                  <Sparkles className="w-8 h-8" />
                </div>
                <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white max-w-xl">
                  Mau cari info apa hari ini?
                </h2>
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
                  placeholder="Ketik pertanyaan Anda di sini... (Tekan Enter untuk kirim)"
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
          </div>
        </div>
      </main>
    </div>
  );
}
