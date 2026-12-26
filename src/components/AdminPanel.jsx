import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  Upload,
  RefreshCw,
  Trash2,
  Shield,
  LogOut,
  Check,
  Copy,
  Sparkles,
  FileText,
  KeyRound,
  Save,
  AlertCircle,
  ExternalLink,
  Sun,
  Moon,
  Layers,
  MessageCircle,
} from 'lucide-react';
import {
  auth,
  signInWithGoogle,
  signOutUser,
  isEmbeddedPreview,
  getStandaloneUrl,
} from '../firebase.js';
import { FileTypeBadge } from './PublicChat.jsx';

function formatFileSize(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso) {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export default function AdminPanel({
  user,
  documents,
  onDocumentsChanged,
  onConfigChanged,
  onBackToChat,
  darkMode,
  onToggleDark,
}) {
  const [adminState, setAdminState] = useState({ loading: false, isAdmin: false, error: '', data: null });
  const [authError, setAuthError] = useState('');
  const [showOpenBrowserHint, setShowOpenBrowserHint] = useState(isEmbeddedPreview());
  const [uploading, setUploading] = useState(false);
  const [replacingId, setReplacingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  const [toast, setToast] = useState(null);
  const [copiedPublic, setCopiedPublic] = useState(false);

  // Settings form
  const [botName, setBotName] = useState('TanyaDok');
  const [welcomeMessage, setWelcomeMessage] = useState('');
  const [geminiModel, setGeminiModel] = useState('gemini-3.5-flash-lite');
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  const fileInputRef = useRef(null);
  const replaceInputRef = useRef(null);
  const replaceTargetRef = useRef(null);

  function showToast(type, message) {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4000);
  }

  async function getAuthHeaders() {
    if (!auth.currentUser) throw new Error('Belum masuk.');
    const token = await auth.currentUser.getIdToken();
    return { Authorization: `Bearer ${token}` };
  }

  async function verifyAdminSession() {
    if (!user) {
      setAdminState({ loading: false, isAdmin: false, error: '', data: null });
      return;
    }
    setAdminState((s) => ({ ...s, loading: true, error: '' }));
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/me', { headers });
      const data = await res.json();
      if (!res.ok) {
        setAdminState({ loading: false, isAdmin: false, error: data.error || 'Akses ditolak.', data: null });
        return;
      }
      setAdminState({ loading: false, isAdmin: true, error: '', data });
      setBotName(data.config?.botName || 'TanyaDok');
      setWelcomeMessage(data.config?.welcomeMessage || '');
      setGeminiModel(data.config?.geminiModel || 'gemini-3.5-flash-lite');
    } catch (err) {
      setAdminState({ loading: false, isAdmin: false, error: err.message, data: null });
    }
  }

  useEffect(() => {
    verifyAdminSession();
  }, [user]);

  async function handleLogin() {
    setAuthError('');
    try {
      await signInWithGoogle();
    } catch (err) {
      const code = err?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        code === 'auth/unauthorized-domain'
      ) {
        setShowOpenBrowserHint(true);
      }
      setAuthError(err?.message || 'Gagal masuk dengan Google.');
    }
  }

  async function handleUploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    setUploading(true);
    try {
      const headers = await getAuthHeaders();
      const formData = new FormData();
      files.forEach((f) => formData.append('files', f));

      const res = await fetch('/api/admin/documents', {
        method: 'POST',
        headers,
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal mengunggah dokumen.');

      const count = data.uploaded?.length || 0;
      showToast('success', `${count} dokumen berhasil ditambahkan & langsung aktif di chatbot!`);
      await onDocumentsChanged();
      await verifyAdminSession();
    } catch (err) {
      showToast('error', err.message);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function triggerReplace(doc) {
    replaceTargetRef.current = doc;
    replaceInputRef.current?.click();
  }

  async function handleReplaceFileChange(e) {
    const file = e.target.files?.[0];
    const targetDoc = replaceTargetRef.current;
    if (!file || !targetDoc) return;

    setReplacingId(targetDoc.id);
    try {
      const headers = await getAuthHeaders();
      const formData = new FormData();
      formData.append('file', file);

      const res = await fetch(`/api/admin/documents/${encodeURIComponent(targetDoc.id)}`, {
        method: 'PUT',
        headers,
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal mengganti dokumen.');

      showToast('success', `Dokumen "${targetDoc.title}" berhasil diganti dengan ${file.name}!`);
      await onDocumentsChanged();
      await verifyAdminSession();
    } catch (err) {
      showToast('error', err.message);
    } finally {
      setReplacingId(null);
      replaceTargetRef.current = null;
      if (replaceInputRef.current) replaceInputRef.current.value = '';
    }
  }

  async function handleDelete(doc) {
    if (!window.confirm(`Hapus dokumen "${doc.title}" dari chatbot publik?`)) return;
    setDeletingId(doc.id);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/documents/${encodeURIComponent(doc.id)}`, {
        method: 'DELETE',
        headers,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menghapus dokumen.');

      showToast('success', `Dokumen "${doc.title}" berhasil dihapus.`);
      await onDocumentsChanged();
      await verifyAdminSession();
    } catch (err) {
      showToast('error', err.message);
    } finally {
      setDeletingId(null);
    }
  }

  async function handleSaveSettings(e) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const headers = {
        ...(await getAuthHeaders()),
        'Content-Type': 'application/json',
      };
      const payload = { botName, welcomeMessage, geminiModel };
      if (geminiApiKey.trim()) {
        payload.geminiApiKey = geminiApiKey.trim();
      }

      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan pengaturan.');

      setGeminiApiKey('');
      showToast('success', 'Pengaturan chatbot berhasil disimpan!');
      await onConfigChanged();
      await verifyAdminSession();
    } catch (err) {
      showToast('error', err.message);
    } finally {
      setSavingSettings(false);
    }
  }

  function copyPublicUrl() {
    navigator.clipboard?.writeText(`${window.location.origin}/`);
    setCopiedPublic(true);
    setTimeout(() => setCopiedPublic(false), 2000);
  }

  // Gate 1: Not signed in
  if (!user) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center p-4 bg-slate-50 dark:bg-[#0b0f19] text-slate-800 dark:text-slate-100 aurora-bg">
        <div className="w-full max-w-md rounded-3xl bg-white/85 dark:bg-slate-900/85 backdrop-blur-xl border border-slate-200/80 dark:border-slate-800 shadow-2xl p-7 text-center animate-fade-up">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 flex items-center justify-center text-white shadow-lg shadow-indigo-500/25 mb-4">
            <Shield className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-extrabold tracking-tight">Panel Admin Dokumen</h1>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
            Hanya pemilik/admin yang dapat menambah, mengganti, atau menghapus dokumen PDF, Word, dan Excel. Pengunjung publik tetap bisa chat tanpa login.
          </p>

          {authError && (
            <div className="mt-4 p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-200 text-left flex gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleLogin}
            className="mt-6 w-full py-3 px-4 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold text-sm flex items-center justify-center gap-2.5 hover:opacity-90 transition cursor-pointer shadow-md"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24">
              <path
                fill="currentColor"
                d="M21.35 11.1H12v2.92h5.35c-.23 1.48-1.69 4.34-5.35 4.34-3.22 0-5.85-2.67-5.85-5.96s2.63-5.96 5.85-5.96c1.83 0 3.06.78 3.76 1.45l2.56-2.47C16.68 3.9 14.54 3 12 3 6.98 3 2.9 7.08 2.9 12.1S6.98 21.2 12 21.2c6.93 0 8.65-4.86 8.65-7.38 0-.5-.05-.88-.12-1.26l.82-1.46Z"
              />
            </svg>
            Sign in with Google
          </button>

          {showOpenBrowserHint && (
            <a
              href={getStandaloneUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 w-full py-2.5 px-4 rounded-2xl border border-indigo-300 dark:border-indigo-700 text-indigo-600 dark:text-indigo-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open in Browser to Sign In
            </a>
          )}

          <button
            type="button"
            onClick={onBackToChat}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-indigo-600 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Kembali ke Chatbot Publik
          </button>
        </div>
      </div>
    );
  }

  // Gate 2: Checking admin authorization or access denied
  if (adminState.loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0b0f19] text-slate-600 dark:text-slate-300">
        <div className="flex items-center gap-2 text-sm font-medium">
          <RefreshCw className="w-4 h-4 animate-spin text-indigo-500" />
          Memverifikasi akses admin...
        </div>
      </div>
    );
  }

  if (!adminState.isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-slate-50 dark:bg-[#0b0f19] text-slate-800 dark:text-slate-100 aurora-bg">
        <div className="w-full max-w-md rounded-3xl bg-white/90 dark:bg-slate-900/90 border border-rose-200 dark:border-rose-800 p-7 text-center shadow-xl">
          <AlertCircle className="w-12 h-12 text-rose-500 mx-auto mb-3" />
          <h2 className="text-lg font-bold">Akses Admin Ditolak</h2>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            {adminState.error || `Akun ${user.email} tidak terdaftar sebagai Admin.`}
          </p>
          <div className="mt-6 flex flex-col gap-2">
            <button
              type="button"
              onClick={onBackToChat}
              className="w-full py-2.5 rounded-2xl bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Kembali ke Chatbot Publik
            </button>
            <button
              type="button"
              onClick={signOutUser}
              className="w-full py-2.5 rounded-2xl border border-slate-200 dark:border-slate-700 text-sm font-semibold cursor-pointer"
            >
              Keluar ({user.email})
            </button>
          </div>
        </div>
      </div>
    );
  }

  const stats = adminState.data?.stats || { documentCount: documents.length, chunkCount: 0 };
  const hasGeminiKey = adminState.data?.config?.hasGeminiKey;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0b0f19] text-slate-800 dark:text-slate-100 aurora-bg pb-12">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed top-5 right-5 z-50 px-4 py-3 rounded-2xl shadow-xl text-sm font-semibold flex items-center gap-2 animate-fade-up ${
            toast.type === 'error'
              ? 'bg-rose-600 text-white'
              : 'bg-emerald-600 text-white'
          }`}
        >
          {toast.type === 'error' ? <AlertCircle className="w-4 h-4" /> : <Check className="w-4 h-4" />}
          {toast.message}
        </div>
      )}

      {/* Hidden Replace File Input */}
      <input
        ref={replaceInputRef}
        type="file"
        accept=".pdf,.docx,.xlsx,.xls"
        className="hidden"
        onChange={handleReplaceFileChange}
      />

      {/* Top Navigation */}
      <header className="sticky top-0 z-20 bg-white/75 dark:bg-slate-900/75 backdrop-blur-xl border-b border-slate-200/70 dark:border-slate-800/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToChat}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 text-xs font-semibold transition cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Chat Publik
            </button>
            <div>
              <h1 className="font-extrabold text-sm sm:text-base flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-indigo-500" />
                Studio Admin Dokumen
              </h1>
              <p className="text-[11px] text-slate-400 hidden sm:block">{user.email}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyPublicUrl}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-sm cursor-pointer"
            >
              {copiedPublic ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedPublic ? 'Link Tersalin!' : 'Salin Link Publik'}
            </button>
            <button
              type="button"
              onClick={onToggleDark}
              className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-600" />}
            </button>
            <button
              type="button"
              onClick={signOutUser}
              title="Keluar"
              className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:text-rose-500 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* Bento Stats Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-5 rounded-3xl bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex items-center justify-between text-slate-400 mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider">Dokumen Aktif</span>
              <FileText className="w-4 h-4 text-indigo-500" />
            </div>
            <div className="text-3xl font-extrabold">{documents.length}</div>
            <p className="text-xs text-slate-400 mt-1">PDF, Word (.docx), Excel (.xlsx)</p>
          </div>
          <div className="p-5 rounded-3xl bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex items-center justify-between text-slate-400 mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider">Bagian Terindeks</span>
              <Layers className="w-4 h-4 text-violet-500" />
            </div>
            <div className="text-3xl font-extrabold">{stats.chunkCount}</div>
            <p className="text-xs text-slate-400 mt-1">Siap dicari & dikutip secara instan</p>
          </div>
          <div className="p-5 rounded-3xl bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex items-center justify-between text-slate-400 mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider">Mesin Penjawab</span>
              <Sparkles className="w-4 h-4 text-emerald-500" />
            </div>
            <div className="text-lg font-extrabold mt-1">
              {hasGeminiKey ? 'Gemini AI + Smart Search' : 'Smart Document Q&A'}
            </div>
            <p className="text-xs text-slate-400 mt-1">
              {hasGeminiKey
                ? 'Jawaban generatif AI aktif'
                : 'Tambahkan Gemini API Key di bawah untuk mode generatif'}
            </p>
          </div>
        </div>

        {/* Upload Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            handleUploadFiles(e.dataTransfer.files);
          }}
          className={`rounded-3xl border-2 border-dashed p-8 text-center transition-all ${
            dragActive
              ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-500/10'
              : 'border-slate-300 dark:border-slate-700 bg-white/75 dark:bg-slate-900/60 hover:border-indigo-400'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.xlsx,.xls"
            className="hidden"
            onChange={(e) => handleUploadFiles(e.target.files)}
          />
          <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-300 flex items-center justify-center mb-3">
            {uploading ? <RefreshCw className="w-6 h-6 animate-spin" /> : <Upload className="w-6 h-6" />}
          </div>
          <h2 className="text-base font-bold">
            {uploading ? 'Sedang mengekstrak & mengindeks dokumen...' : 'Tambah Dokumen Baru'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Seret & lepas file ke sini atau klik tombol di bawah. Mendukung <strong>PDF</strong>,{' '}
            <strong>Word (.docx)</strong>, dan <strong>Excel (.xlsx)</strong> hingga 25 MB.
          </p>
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="mt-4 px-5 py-2.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50 text-white text-sm font-semibold shadow-md shadow-indigo-500/20 cursor-pointer"
          >
            Pilih File dari Perangkat
          </button>
        </div>

        {/* Document Management Grid */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold">Daftar Dokumen ({documents.length})</h2>
            <span className="text-xs text-slate-400">Klik "Ganti File" untuk memperbarui isi dokumen</span>
          </div>

          {documents.length === 0 ? (
            <div className="p-8 rounded-3xl bg-white/70 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 text-center text-sm text-slate-500">
              Belum ada dokumen. Unggah file PDF, DOCX, atau XLSX di atas.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {documents.map((doc) => (
                <div
                  key={doc.id}
                  className="p-5 rounded-3xl bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <FileTypeBadge type={doc.fileType} />
                      <span className="text-[11px] text-slate-400">
                        Update: {formatDate(doc.updatedAt)}
                      </span>
                    </div>
                    <h3 className="font-bold text-base text-slate-900 dark:text-white leading-snug">
                      {doc.title}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5 truncate">{doc.originalFilename}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 line-clamp-2 leading-relaxed">
                      {doc.summary}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-medium text-slate-400">
                      {doc.pageOrSheetCount || 1} {doc.fileType === 'xlsx' ? 'sheet' : 'hal'} · {doc.chunkCount} bagian ·{' '}
                      {formatFileSize(doc.fileSize)}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={replacingId === doc.id}
                        onClick={() => triggerReplace(doc)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-xs font-semibold transition cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${replacingId === doc.id ? 'animate-spin' : ''}`} />
                        {replacingId === doc.id ? 'Mengganti...' : 'Ganti File'}
                      </button>
                      <button
                        type="button"
                        disabled={deletingId === doc.id}
                        onClick={() => handleDelete(doc)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/25 text-xs font-semibold transition cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Hapus
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Bottom 2-column: Settings & Recent Questions */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Chatbot & AI Settings */}
          <form
            onSubmit={handleSaveSettings}
            className="p-6 rounded-3xl bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-4"
          >
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-indigo-500" />
              Pengaturan Chatbot & AI
            </h2>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                Nama Chatbot
              </label>
              <input
                type="text"
                value={botName}
                onChange={(e) => setBotName(e.target.value)}
                maxLength={80}
                className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                Pesan Sambutan Publik
              </label>
              <textarea
                rows={3}
                value={welcomeMessage}
                onChange={(e) => setWelcomeMessage(e.target.value)}
                maxLength={500}
                className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:border-indigo-500 resize-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                Model Gemini
              </label>
              <input
                type="text"
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
                maxLength={80}
                placeholder="gemini-3.5-flash-lite"
                className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                Gemini API Key (Opsional — untuk jawaban AI generatif)
              </label>
              <input
                type="password"
                value={geminiApiKey}
                onChange={(e) => setGeminiApiKey(e.target.value)}
                placeholder={hasGeminiKey ? '•••••••• (Sudah terpasang — isi untuk mengganti)' : 'AIza... (kosongkan untuk Smart Search bawaan)'}
                className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:border-indigo-500"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                Disimpan aman di server dan tidak pernah terekspos ke browser publik.
              </p>
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-semibold hover:opacity-90 transition cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan'}
            </button>
          </form>

          {/* Recent Public Questions */}
          <div className="p-6 rounded-3xl bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-3">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <MessageCircle className="w-4 h-4 text-violet-500" />
              Pertanyaan Publik Terbaru
            </h2>
            {(adminState.data?.recentLogs || []).length === 0 ? (
              <p className="text-sm text-slate-400 py-6 text-center">
                Belum ada pertanyaan dari pengunjung publik.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {adminState.data.recentLogs.map((log) => (
                  <div
                    key={log.id}
                    className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60"
                  >
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 line-clamp-2">
                      "{log.question}"
                    </p>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                      <span>{log.sourceCount || 0} sumber dikutip</span>
                      <span>{formatDate(log.createdAt)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
