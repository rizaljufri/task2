import React, { useState, useEffect, useCallback } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase.js';
import PublicChat from './components/PublicChat.jsx';
import AdminPanel from './components/AdminPanel.jsx';

export default function App() {
  const [route, setRoute] = useState(() =>
    window.location.pathname.startsWith('/admin') ? 'admin' : 'public'
  );
  const [user, setUser] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [config, setConfig] = useState({
    botName: 'TanyaDok',
    welcomeMessage:
      'Halo! Tanyakan apa saja tentang dokumen yang tersedia — tanpa perlu login. Jawaban dilengkapi referensi halaman & bagian dokumen.',
    aiMode: 'smart-search',
  });
  const [darkMode, setDarkMode] = useState(() => {
    try {
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches || false;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    const onPop = () => {
      setRoute(window.location.pathname.startsWith('/admin') ? 'admin' : 'public');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((nextRoute) => {
    const targetPath = nextRoute === 'admin' ? '/admin' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setRoute(nextRoute);
  }, []);

  const fetchPublicConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/public/config');
      if (res.ok) {
        const data = await res.json();
        setConfig(data);
        if (data.botName) document.title = `${data.botName} — Asisten Interaktif Dokumen`;
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  const fetchPublicDocuments = useCallback(async () => {
    try {
      const res = await fetch('/api/public/documents');
      if (res.ok) {
        const data = await res.json();
        setDocuments(data.documents || []);
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    fetchPublicConfig();
    fetchPublicDocuments();
  }, [fetchPublicConfig, fetchPublicDocuments]);

  // Real-time Firestore listener for public documents so admin updates appear live
  useEffect(() => {
    const q = query(collection(db, 'documents'), where('isPublic', '==', true));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
        setDocuments(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'documents');
        } catch {
          // Fallback to REST fetch if realtime rules/network are still propagating
          fetchPublicDocuments();
        }
      }
    );
    return () => unsub();
  }, [fetchPublicDocuments]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });
    return () => unsub();
  }, []);

  if (route === 'admin') {
    return (
      <AdminPanel
        user={user}
        documents={documents}
        onDocumentsChanged={fetchPublicDocuments}
        onConfigChanged={fetchPublicConfig}
        onBackToChat={() => navigate('public')}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
      />
    );
  }

  return (
    <PublicChat
      documents={documents}
      config={config}
      darkMode={darkMode}
      onToggleDark={() => setDarkMode((d) => !d)}
      onOpenAdmin={() => navigate('admin')}
    />
  );
}
