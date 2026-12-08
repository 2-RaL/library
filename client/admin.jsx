import React, { useEffect, useRef, useState } from 'react';
import { fields, isFieldHiddenForKind, kinds } from '../shared/catalog.js';
import { fitA4Cover, inspectDocumentFile } from './cover.js';
import './admin.css';

const normalize = value => String(value ?? '').toLocaleLowerCase('az').normalize('NFD')
  .replace(/\p{M}/gu, '').replace(/ə/g, 'e').replace(/ı/g, 'i').trim();

const emptyDocValues = () => Object.fromEntries(Object.keys(fields).map(key => [key, '']));

const coverUrl = item => '/api/cover/' + encodeURIComponent(item.id) + (item.coverVersion ? '?v=' + item.coverVersion : '');

async function api(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Əməliyyat alınmadı.');
  return data;
}

const formatDate = iso => {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('az-AZ', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
};

export function Admin() {
  const [session, setSession] = useState(null);
  const [tab, setTab] = useState('documents');
  const [records, setRecords] = useState([]);
  const [institutions, setInstitutions] = useState([]);
  const [users, setUsers] = useState([]);
  const [announcements, setAnnouncements] = useState([]);
  const [selectedInstId, setSelectedInstId] = useState('');
  const [institutionText, setInstitutionText] = useState('');
  const [instMenuOpen, setInstMenuOpen] = useState(false);
  const [docType, setDocType] = useState(kinds[0]);
  const [docValues, setDocValues] = useState(emptyDocValues);
  const [touchedFields, setTouchedFields] = useState({});
  const [docLocked, setDocLocked] = useState(false);
  const [autoCover, setAutoCover] = useState(true);
  const [coverFile, setCoverFile] = useState(null);
  const [coverPreview, setCoverPreview] = useState('');
  const [coverSource, setCoverSource] = useState('');
  const [coverBusy, setCoverBusy] = useState(false);
  const [removeCover, setRemoveCover] = useState(false);
  const [editingDoc, setEditingDoc] = useState(null);
  const [editingUser, setEditingUser] = useState(null);
  const [annFilter, setAnnFilter] = useState('all');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const instBoxRef = useRef(null);
  const docInputRef = useRef(null);
  const coverInputRef = useRef(null);
  const coverJobRef = useRef(0);

  const user = session?.user || null;
  const isAdmin = user?.role === 'admin';

  async function loadAll(currentUser) {
    const requests = [
      api('/api/admin/documents').then(d => setRecords(d.records)),
      api('/api/admin/institutions').then(d => setInstitutions(d.institutions))
    ];
    if (currentUser?.role === 'admin') {
      requests.push(
        api('/api/admin/users').then(d => setUsers(d.users)),
        api('/api/announcements').then(d => setAnnouncements(d.items))
      );
    }
    await Promise.all(requests);
  }

  useEffect(() => {
    api('/api/admin/session')
      .then(data => setSession({ authenticated: data.authenticated, user: data.user || null }))
      .catch(() => {
        setSession({ authenticated: false, user: null });
        setStatus('Serverlə əlaqə qurulmadı.');
      });
  }, []);

  useEffect(() => {
    if (session?.authenticated && user) {
      loadAll(user).catch(error => setStatus(error.message));
    }
  }, [session?.authenticated, user?.id]);

  useEffect(() => {
    if (!instMenuOpen) return;
    const dismiss = event => {
      if (instBoxRef.current && !instBoxRef.current.contains(event.target)) setInstMenuOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [instMenuOpen]);

  async function runAction(_title, _subtitle, fn) {
    setBusy(true);
    setStatus('');
    try {
      await fn();
    } catch (error) {
      setStatus(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function login(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    await runAction('Daxil olunur...', 'Sessiya yoxlanılır', async () => {
      const result = await api('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      setSession({ authenticated: true, user: result.user });
      setTab('documents');
      form.reset();
    });
  }

  useEffect(() => () => {
    if (coverPreview) URL.revokeObjectURL(coverPreview);
  }, [coverPreview]);

  function clearCover() {
    coverJobRef.current += 1;
    setCoverBusy(false);
    setCoverFile(null);
    setCoverPreview('');
    setCoverSource('');
    if (coverInputRef.current) coverInputRef.current.value = '';
  }

  function updateDocField(key, value) {
    setDocValues(prev => ({ ...prev, [key]: value }));
    setTouchedFields(prev => ({ ...prev, [key]: true }));
  }

  function resetDocForm() {
    setEditingDoc(null);
    setDocType(kinds[0]);
    setDocValues(emptyDocValues());
    setTouchedFields({});
    setDocLocked(false);
    setAutoCover(true);
    setSelectedInstId('');
    setInstitutionText('');
    setInstMenuOpen(false);
    setRemoveCover(false);
    clearCover();
  }

  function startEditDoc(item) {
    const nextValues = emptyDocValues();
    const touched = {};
    for (const key of Object.keys(fields)) {
      nextValues[key] = item[key] || '';
      touched[key] = true;
    }
    setEditingDoc(item);
    setDocType(item.type || kinds[0]);
    setDocValues(nextValues);
    setTouchedFields(touched);
    setDocLocked(Boolean(item.locked));
    setAutoCover(false);
    setSelectedInstId(item.institutionId || '');
    setInstitutionText(item.institution || '');
    setInstMenuOpen(false);
    setRemoveCover(false);
    clearCover();
    setStatus('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function runFileInspection(docFile, { extractCover, extractMeta }) {
    const jobId = ++coverJobRef.current;
    setCoverBusy(true);
    try {
      const { cover, metadata } = await inspectDocumentFile(docFile, { needCover: extractCover, institutions });
      if (coverJobRef.current !== jobId) return;
      if (extractCover && cover) {
        setCoverFile(cover);
        setCoverPreview(URL.createObjectURL(cover));
        setCoverSource('auto');
        setRemoveCover(false);
      }
      if (extractMeta && metadata) {
        let filledAny = false;
        setDocValues(prev => {
          const next = { ...prev };
          for (const key of Object.keys(fields)) {
            if (key === 'institution') continue;
            if (!touchedFields[key] && metadata[key]) {
              next[key] = metadata[key];
              filledAny = true;
            }
          }
          return next;
        });
        if (isAdmin && !touchedFields.institution && metadata.institution) {
          setInstitutionText(metadata.institution);
          setSelectedInstId(metadata.institutionId || '');
          filledAny = true;
        }
        if (filledAny) {
          setStatus('Fayldan məlumatlar avtomatik dolduruldu; istənilən sahəni əllə düzəldə bilərsiniz.');
        }
      }
    } catch (error) {
      console.error('File inspect error:', error);
      if (coverJobRef.current !== jobId) return;
      if (extractCover && coverSource === 'auto') clearCover();
      if (extractCover) {
        setStatus('1-ci səhifədən avtomatik üz qabığı çıxarıla bilmədi; istəsəniz şəkli əllə seçin.');
      }
    } finally {
      if (coverJobRef.current === jobId) setCoverBusy(false);
    }
  }

  function handleDocFileChange(event) {
    const docFile = event.target.files?.[0];
    if (!docFile) {
      if (coverSource === 'auto') clearCover();
      return;
    }
    runFileInspection(docFile, {
      extractCover: autoCover && coverSource !== 'manual',
      extractMeta: !editingDoc
    });
  }

  function handleAutoCoverToggle(event) {
    const checked = event.target.checked;
    setAutoCover(checked);
    if (checked) {
      const docFile = docInputRef.current?.files?.[0];
      if (docFile && coverSource !== 'manual') {
        runFileInspection(docFile, { extractCover: true, extractMeta: false });
      }
    } else {
      coverJobRef.current += 1;
      setCoverBusy(false);
      if (coverSource === 'auto') clearCover();
    }
  }

  async function handleCoverChange(event) {
    const raw = event.target.files?.[0];
    if (!raw) {
      clearCover();
      const docFile = docInputRef.current?.files?.[0];
      if (autoCover && docFile) runFileInspection(docFile, { extractCover: true, extractMeta: false });
      return;
    }
    coverJobRef.current += 1;
    setCoverBusy(false);
    setStatus('');
    try {
      const fitted = await fitA4Cover(raw);
      setCoverFile(fitted);
      setCoverPreview(URL.createObjectURL(fitted));
      setCoverSource('manual');
      setRemoveCover(false);
    } catch {
      clearCover();
      setStatus('Üz qabığı şəkli oxuna bilmədi. PNG, JPG və ya WebP seçin.');
    }
  }

  async function submitDocument(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const pickedFile = data.get('file');
    if (pickedFile instanceof File && pickedFile.size > 20 * 1024 * 1024) {
      setStatus('Fayl 20 MB-dan böyükdür.');
      return;
    }
    data.delete('cover');
    if (coverFile) data.set('cover', coverFile, coverFile.name);
    if (editingDoc && removeCover && !coverFile) data.set('removeCover', '1');
    data.set('locked', docLocked ? '1' : '0');
    await runAction(
      editingDoc ? 'Dəyişikliklər saxlanılır...' : 'Sənəd yüklənir...',
      'Kataloq yenilənir',
      async () => {
        if (editingDoc) {
          const updated = await api(`/api/admin/documents/${encodeURIComponent(editingDoc.id)}`, { method: 'PUT', body: data });
          setRecords(previous => previous.map(item => (item.id === updated.id ? updated : item)));
          setStatus('Sənəd məlumatları yeniləndi.');
          resetDocForm();
        } else {
          const result = await api('/api/admin/documents', { method: 'POST', body: data });
          setRecords(previous => [result, ...previous]);
          setStatus('Sənəd kataloqa əlavə edildi.');
          form.reset();
          resetDocForm();
        }
      }
    );
  }

  async function deleteDocument(id) {
    if (!window.confirm('Bu sənədi kataloqdan silmək istəyirsiniz?')) return;
    await runAction('Sənəd silinir...', 'Kataloq yenilənir', async () => {
      await api(`/api/admin/documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setRecords(previous => previous.filter(item => item.id !== id));
      if (editingDoc?.id === id) resetDocForm();
      setStatus('Sənəd silindi.');
    });
  }

  async function submitInstitution(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = new FormData(form).get('name');
    await runAction('Qurum əlavə edilir...', 'Siyahı yenilənir', async () => {
      const created = await api('/api/admin/institutions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      setInstitutions(previous => [...previous, created].sort((a, b) => a.name.localeCompare(b.name, 'az')));
      setStatus('Qurum əlavə edildi.');
      form.reset();
    });
  }

  async function deleteInstitution(id) {
    if (!window.confirm('Bu qurumu silmək istəyirsiniz?')) return;
    await runAction('Qurum silinir...', 'Siyahı yenilənir', async () => {
      await api(`/api/admin/institutions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setInstitutions(previous => previous.filter(item => item.id !== id));
      setStatus('Qurum silindi.');
    });
  }

  async function submitUser(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = Object.fromEntries(new FormData(form));
    if (editingUser && !payload.password) delete payload.password;
    await runAction(
      editingUser ? 'Redaktor yenilənir...' : 'Redaktor yaradılır...',
      'İstifadəçilər yenilənir',
      async () => {
        if (editingUser) {
          const updated = await api(`/api/admin/users/${encodeURIComponent(editingUser.id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          setUsers(previous => previous.map(item => (item.id === updated.id ? updated : item)));
          setEditingUser(null);
          setStatus('Redaktor məlumatları yeniləndi.');
        } else {
          const created = await api('/api/admin/users', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          setUsers(previous => [created, ...previous]);
          setStatus('Redaktor istifadəçi yaradıldı.');
          form.reset();
        }
      }
    );
  }

  async function updateUser(id, patch, message) {
    await runAction('Redaktor yenilənir...', 'Məlumatlar yadda saxlanılır', async () => {
      const updated = await api(`/api/admin/users/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      setUsers(previous => previous.map(item => (item.id === id ? updated : item)));
      if (editingUser?.id === id) setEditingUser(updated);
      setStatus(message);
    });
  }

  async function deleteUser(id) {
    if (!window.confirm('Bu redaktor istifadəçini silmək istəyirsiniz?')) return;
    await runAction('İstifadəçi silinir...', 'Siyahı yenilənir', async () => {
      await api(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setUsers(previous => previous.filter(item => item.id !== id));
      if (editingUser?.id === id) setEditingUser(null);
      setStatus('İstifadəçi silindi.');
    });
  }

  async function submitAnnouncement(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = Object.fromEntries(new FormData(form));
    await runAction('Yayımlanır...', 'Elanlar yenilənir', async () => {
      const created = await api('/api/admin/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      setAnnouncements(previous => [created, ...previous]);
      setStatus(created.kind === 'news' ? 'Xəbər əlavə edildi.' : 'Bildiriş əlavə edildi.');
      form.reset();
    });
  }

  async function deleteAnnouncement(id) {
    if (!window.confirm('Bu qeydi silmək istəyirsiniz?')) return;
    await runAction('Qeyd silinir...', 'Elanlar yenilənir', async () => {
      await api(`/api/admin/announcements/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setAnnouncements(previous => previous.filter(item => item.id !== id));
      setStatus('Qeyd silindi.');
    });
  }

  async function logout() {
    try {
      await api('/api/admin/logout', { method: 'POST' });
      setSession({ authenticated: false, user: null });
      setStatus('');
    } catch (error) {
      setStatus(error.message);
    }
  }

  const visibleAnnouncements = announcements.filter(item => annFilter === 'all' || item.kind === annFilter);

  return (
    <>
      <header>
        <div className="wrap">
          <a className="brand" href="/">Kitabxana</a>
          <a className="back" href="/">Kataloqa qayıt</a>
        </div>
      </header>
      <main className="wrap">
        <div className="top-row">
          <h1>{isAdmin ? 'Admin panel' : user ? 'Redaktor paneli' : 'Admin panel'}</h1>
          {session?.authenticated && user && (
            <div className="user-bar">
              <span className="badge">{isAdmin ? 'Baş admin' : 'Redaktor'}</span>
              <span>{user.name} ({user.email})</span>
              {user.institutionName && <span className="badge inst">{user.institutionName}</span>}
              <button type="button" className="btn-secondary" onClick={logout}>Çıxış</button>
            </div>
          )}
        </div>

        {session === null ? (
          <p>Yüklənir…</p>
        ) : session.authenticated ? (
          <>
            {isAdmin && (
              <nav className="admin-tabs" aria-label="Panel bölmələri">
                <button type="button" aria-pressed={tab === 'documents'} onClick={() => { setTab('documents'); setStatus(''); }}>
                  Sənədlər ({records.length})
                </button>
                <button type="button" aria-pressed={tab === 'institutions'} onClick={() => { setTab('institutions'); setStatus(''); }}>
                  Qurumlar ({institutions.length})
                </button>
                <button type="button" aria-pressed={tab === 'users'} onClick={() => { setTab('users'); setStatus(''); }}>
                  Redaktorlar ({users.length})
                </button>
                <button type="button" aria-pressed={tab === 'announcements'} onClick={() => { setTab('announcements'); setStatus(''); }}>
                  Xəbərlər və Bildirişlər ({announcements.length})
                </button>
              </nav>
            )}

            {status && <p className="status-banner" role="status">{status}</p>}

            {(tab === 'documents' || !isAdmin) && (
              <div className="columns">
                <section className="panel">
                  <div className="panel-head">
                    <h2>{editingDoc ? 'Sənədi redaktə et' : 'Yeni sənəd'}</h2>
                    {editingDoc && (
                      <button type="button" className="btn-secondary" onClick={resetDocForm}>Ləğv et</button>
                    )}
                  </div>
                  {!isAdmin && !user?.institutionId && (
                    <p className="warn-box">Sizə qurum təhkim olunmayıb. Sənəd əlavə etmək üçün adminlə əlaqə saxlayın.</p>
                  )}
                  <form key={editingDoc?.id || 'new-doc'} onSubmit={submitDocument}>
                    <div className="fields">
                      <label>
                        Sənəd növü
                        <select name="type" value={docType} onChange={event => setDocType(event.target.value)}>
                          {kinds.map(kind => <option key={kind}>{kind}</option>)}
                        </select>
                      </label>
                      {Object.entries(fields).map(([key, label]) => {
                        if (isFieldHiddenForKind(docType, key)) return null;
                        if (key === 'summary') {
                          return (
                            <label key={key} className="wide">
                              {label}
                              <textarea
                                name={key}
                                maxLength={4000}
                                value={docValues[key]}
                                onChange={event => updateDocField(key, event.target.value)}
                              />
                            </label>
                          );
                        }
                        if (key === 'institution') {
                          if (!isAdmin) {
                            return (
                              <label key={key}>
                                {label} (təhkim olunmuş)
                                <input value={user?.institutionName || 'Təyin edilməyib'} disabled readOnly />
                              </label>
                            );
                          }
                          const needle = normalize(institutionText);
                          const filteredInstitutions = needle
                            ? institutions.filter(inst => normalize(inst.name).includes(needle))
                            : institutions;
                          return (
                            <div key={key} className="combo-field" ref={instBoxRef}>
                              <label htmlFor="admin-institution-input">{label} (yazın və ya seçin)</label>
                              <input type="hidden" name="institutionId" value={selectedInstId} />
                              <div className="combo-input">
                                <input
                                  id="admin-institution-input"
                                  name="institution"
                                  maxLength={500}
                                  autoComplete="off"
                                  placeholder="Qurumun adını yazın və ya seçin…"
                                  value={institutionText}
                                  onFocus={() => setInstMenuOpen(true)}
                                  onKeyDown={event => { if (event.key === 'Escape') setInstMenuOpen(false); }}
                                  onChange={event => {
                                    const nextText = event.target.value;
                                    setInstitutionText(nextText);
                                    setTouchedFields(prev => ({ ...prev, institution: true }));
                                    const exact = institutions.find(inst => normalize(inst.name) === normalize(nextText));
                                    setSelectedInstId(exact ? exact.id : '');
                                    setInstMenuOpen(true);
                                  }}
                                />
                                <button
                                  type="button"
                                  className="combo-toggle"
                                  aria-label="Qurum siyahısını aç"
                                  aria-expanded={instMenuOpen}
                                  onClick={() => setInstMenuOpen(open => !open)}
                                >
                                  ▾
                                </button>
                              </div>
                              {instMenuOpen && (
                                <div className="combo-menu" role="listbox" aria-label="Qurumlar">
                                  {filteredInstitutions.length ? filteredInstitutions.map(inst => (
                                    <button
                                      type="button"
                                      role="option"
                                      aria-selected={selectedInstId === inst.id}
                                      key={inst.id}
                                      onClick={() => {
                                        setInstitutionText(inst.name);
                                        setSelectedInstId(inst.id);
                                        setTouchedFields(prev => ({ ...prev, institution: true }));
                                        setInstMenuOpen(false);
                                      }}
                                    >
                                      {inst.name}
                                    </button>
                                  )) : (
                                    <div className="combo-empty">
                                      {institutions.length ? 'Siyahıda uyğun qurum yoxdur — yazılan adla əlavə olunacaq.' : 'Hələ qurum əlavə edilməyib.'}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        }
                        return (
                          <label key={key}>
                            {key === 'title' ? 'Sənədin adı' : label}
                            <input
                              name={key}
                              maxLength={key === 'year' || key === 'issn' ? 24 : 500}
                              inputMode={key === 'year' ? 'numeric' : undefined}
                              placeholder={key === 'year' ? 'Məs: 2025' : key === 'issn' ? 'Məs: 2708-1234' : undefined}
                              required={key === 'title'}
                              value={docValues[key]}
                              onChange={event => updateDocField(key, event.target.value)}
                            />
                          </label>
                        );
                      })}
                      <label className="wide">
                        {editingDoc ? `Fayl · dəyişmək üçün seçin (mövcud: ${editingDoc.filename})` : 'Fayl · maksimum 20 MB'}
                        <input ref={docInputRef} type="file" name="file" required={!editingDoc} onChange={handleDocFileChange} />
                      </label>
                      <div className="wide cover-upload">
                        <label htmlFor="admin-cover-input">Üz qabığı · şaquli A4 (istəyə bağlı)</label>
                        <label className="check-row">
                          <input type="checkbox" checked={autoCover} onChange={handleAutoCoverToggle} />
                          <span>Avtomatik üz qabığı (sənədin 1-ci səhifəsindən)</span>
                        </label>
                        <input id="admin-cover-input" ref={coverInputRef} type="file" name="cover" accept="image/png,image/jpeg,image/webp,image/gif" onChange={handleCoverChange} />
                        {coverBusy && <p className="cover-busy">Fayl oxunur və avtomatik doldurulur…</p>}
                        {coverPreview ? (
                          <div className="cover-preview-row">
                            <img className="cover-preview-img" src={coverPreview} alt="Üz qabığı önizləməsi" />
                            <div>
                              <span>
                                {coverSource === 'auto'
                                  ? '1-ci səhifədən avtomatik A4 (420×594) üz qabığı yaradıldı'
                                  : 'Standart A4 ölçüsünə (420×594) uyğunlaşdırıldı'}
                              </span>
                              <button type="button" className="btn-secondary" onClick={() => { clearCover(); setAutoCover(false); }}>Üz qabığını sil</button>
                            </div>
                          </div>
                        ) : editingDoc?.hasCover && !removeCover ? (
                          <div className="cover-preview-row">
                            <img className="cover-preview-img" src={coverUrl(editingDoc)} alt="Mövcud üz qabığı" />
                            <div>
                              <span>Mövcud üz qabığı</span>
                              <button type="button" className="btn-secondary" onClick={() => setRemoveCover(true)}>Mövcud üz qabığını sil</button>
                            </div>
                          </div>
                        ) : editingDoc?.hasCover && removeCover ? (
                          <div className="cover-preview-row">
                            <div>
                              <span>Yadda saxlandıqda mövcud üz qabığı silinəcək.</span>
                              <button type="button" className="btn-secondary" onClick={() => setRemoveCover(false)}>Silinməni ləğv et</button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                      <label className="wide check-row">
                        <input type="checkbox" checked={docLocked} onChange={event => setDocLocked(event.target.checked)} />
                        <span>🔒 Baxılması və endirilməsi kilidli olsun (saytda görünsün, fayl bağlı qalsın)</span>
                      </label>
                    </div>
                    <div className="inline-actions">
                      <button disabled={busy || coverBusy || (!isAdmin && !user?.institutionId)}>
                        {editingDoc ? 'Dəyişiklikləri yadda saxla' : 'Kataloqa əlavə et'}
                      </button>
                      {editingDoc && (
                        <button type="button" className="btn-secondary" onClick={resetDocForm}>Ləğv et</button>
                      )}
                    </div>
                  </form>
                </section>
                <section className="panel">
                  <h2>{isAdmin ? 'Kataloqdakı sənədlər' : 'Qurumunuzun sənədləri'}</h2>
                  <p className="muted-count">{records.length} sənəd</p>
                  <ul>
                    {records.map(item => (
                      <li key={item.id} className="list-row">
                        <div className="doc-row-info">
                          {item.hasCover && (
                            <img className="doc-thumb" src={coverUrl(item)} alt="" loading="lazy" />
                          )}
                          <div>
                            <a href={(item.locked ? '/api/admin/file/' : '/api/file/') + encodeURIComponent(item.id) + '?view=1'} target="_blank" rel="noopener">
                              {item.locked ? '🔒 ' : ''}{item.title}
                            </a>
                            <span>{[item.type, item.year, item.issn ? `ISSN ${item.issn}` : '', !isFieldHiddenForKind(item.type, 'author') ? item.author : '', item.institution, item.locked ? 'Kilidli' : ''].filter(Boolean).join(' · ')}</span>
                          </div>
                        </div>
                        <div className="inline-actions">
                          <button type="button" className="btn-secondary" disabled={busy} onClick={() => startEditDoc(item)}>Redaktə et</button>
                          <button type="button" className="btn-danger" disabled={busy} onClick={() => deleteDocument(item.id)}>Sil</button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>
            )}

            {isAdmin && tab === 'institutions' && (
              <div className="columns">
                <section className="panel">
                  <h2>Yeni qurum</h2>
                  <form onSubmit={submitInstitution}>
                    <div className="fields">
                      <label className="wide">
                        Qurumun adı
                        <input name="name" minLength={2} maxLength={200} placeholder="Məs: Aqrar Tədqiqatlar Mərkəzi" required />
                      </label>
                    </div>
                    <button disabled={busy}>Qurum əlavə et</button>
                  </form>
                </section>
                <section className="panel">
                  <h2>Qurumlar siyahısı</h2>
                  <p className="muted-count">{institutions.length} qurum</p>
                  <ul>
                    {institutions.map(inst => (
                      <li key={inst.id} className="list-row">
                        <div>
                          <strong>{inst.name}</strong>
                          <span>Əlavə edilib: {formatDate(inst.created)}</span>
                        </div>
                        <button type="button" className="btn-danger" disabled={busy} onClick={() => deleteInstitution(inst.id)}>Sil</button>
                      </li>
                    ))}
                    {!institutions.length && <li className="muted-empty">Hələ qurum əlavə edilməyib.</li>}
                  </ul>
                </section>
              </div>
            )}

            {isAdmin && tab === 'users' && (
              <div className="columns">
                <section className="panel">
                  <div className="panel-head">
                    <h2>{editingUser ? 'Redaktoru redaktə et' : 'Yeni redaktor istifadəçi'}</h2>
                    {editingUser && (
                      <button type="button" className="btn-secondary" onClick={() => setEditingUser(null)}>Ləğv et</button>
                    )}
                  </div>
                  {!institutions.length && (
                    <p className="warn-box">Redaktor yaratmaq üçün əvvəlcə &ldquo;Qurumlar&rdquo; bölməsindən ən azı bir qurum əlavə edin.</p>
                  )}
                  <form key={editingUser?.id || 'new-user'} onSubmit={submitUser}>
                    <div className="fields">
                      <label>
                        Ad və soyad
                        <input name="name" minLength={2} maxLength={150} required defaultValue={editingUser?.name || ''} />
                      </label>
                      <label>
                        E-poçt
                        <input name="email" type="email" maxLength={250} required defaultValue={editingUser?.email || ''} />
                      </label>
                      <label>
                        {editingUser ? 'Yeni şifrə (dəyişmirsinizsə boş qoyun)' : 'Şifrə (ən azı 8 simvol)'}
                        <input name="password" type="password" minLength={8} maxLength={256} required={!editingUser} />
                      </label>
                      <label>
                        Təhkim olunan qurum
                        <select name="institutionId" required defaultValue={editingUser?.institutionId || ''}>
                          <option value="" disabled>Qurum seçin…</option>
                          {institutions.map(inst => <option key={inst.id} value={inst.id}>{inst.name}</option>)}
                        </select>
                      </label>
                    </div>
                    <div className="inline-actions">
                      <button disabled={busy || !institutions.length}>
                        {editingUser ? 'Dəyişiklikləri yadda saxla' : 'Redaktor əlavə et'}
                      </button>
                      {editingUser && (
                        <button type="button" className="btn-secondary" onClick={() => setEditingUser(null)}>Ləğv et</button>
                      )}
                    </div>
                  </form>
                </section>
                <section className="panel">
                  <h2>Redaktorlar</h2>
                  <p className="muted-count">{users.length} istifadəçi</p>
                  <ul>
                    {users.map(u => (
                      <li key={u.id} className="user-item">
                        <div className="user-head">
                          <div>
                            <strong>{u.name}</strong>
                            <span>{u.email} · {u.active ? 'Aktiv' : 'Deaktiv'}</span>
                          </div>
                          <div className="inline-actions">
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={busy}
                              onClick={() => { setEditingUser(u); setStatus(''); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                            >
                              Redaktə et
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={busy}
                              onClick={() => updateUser(u.id, { active: !u.active }, u.active ? 'İstifadəçi deaktiv edildi.' : 'İstifadəçi aktiv edildi.')}
                            >
                              {u.active ? 'Deaktiv et' : 'Aktiv et'}
                            </button>
                            <button type="button" className="btn-danger" disabled={busy} onClick={() => deleteUser(u.id)}>Sil</button>
                          </div>
                        </div>
                        <label className="assign-row">
                          Təhkim olunan qurum:
                          <select
                            value={u.institutionId || ''}
                            disabled={busy || !institutions.length}
                            onChange={event => updateUser(u.id, { institutionId: event.target.value }, 'Redaktorun qurumu yeniləndi.')}
                          >
                            {!u.institutionId && <option value="" disabled>Qurum seçin…</option>}
                            {institutions.map(inst => <option key={inst.id} value={inst.id}>{inst.name}</option>)}
                          </select>
                        </label>
                      </li>
                    ))}
                    {!users.length && <li className="muted-empty">Hələ redaktor istifadəçi yaradılmayıb.</li>}
                  </ul>
                </section>
              </div>
            )}

            {isAdmin && tab === 'announcements' && (
              <div className="columns">
                <section className="panel">
                  <h2>Yeni xəbər və ya bildiriş</h2>
                  <form onSubmit={submitAnnouncement}>
                    <div className="fields">
                      <label className="wide">
                        Növ
                        <select name="kind" defaultValue="news">
                          <option value="news">Xəbər</option>
                          <option value="notification">Bildiriş</option>
                        </select>
                      </label>
                      <label className="wide">
                        Başlıq
                        <input name="title" maxLength={250} required />
                      </label>
                      <label className="wide">
                        Mətn
                        <textarea name="body" maxLength={4000} required />
                      </label>
                    </div>
                    <button disabled={busy}>Yayımla</button>
                  </form>
                </section>
                <section className="panel">
                  <h2>Paylaşılanlar</h2>
                  <div className="filter-pills">
                    <button type="button" aria-pressed={annFilter === 'all'} onClick={() => setAnnFilter('all')}>Hamısı ({announcements.length})</button>
                    <button type="button" aria-pressed={annFilter === 'news'} onClick={() => setAnnFilter('news')}>
                      Xəbərlər ({announcements.filter(i => i.kind === 'news').length})
                    </button>
                    <button type="button" aria-pressed={annFilter === 'notification'} onClick={() => setAnnFilter('notification')}>
                      Bildirişlər ({announcements.filter(i => i.kind === 'notification').length})
                    </button>
                  </div>
                  <ul>
                    {visibleAnnouncements.map(item => (
                      <li key={item.id} className="list-row">
                        <div>
                          <span className={`kind-tag ${item.kind}`}>{item.kind === 'news' ? 'Xəbər' : 'Bildiriş'} · {formatDate(item.created)}</span>
                          <strong>{item.title}</strong>
                          <span>{item.body}</span>
                        </div>
                        <button type="button" className="btn-danger" disabled={busy} onClick={() => deleteAnnouncement(item.id)}>Sil</button>
                      </li>
                    ))}
                    {!visibleAnnouncements.length && <li className="muted-empty">Bu kateqoriyada qeyd yoxdur.</li>}
                  </ul>
                </section>
              </div>
            )}
          </>
        ) : (
          <section className="panel" style={{ maxWidth: 480 }}>
            <h2>Daxil olun</h2>
            <form onSubmit={login}>
              <div className="fields">
                <label className="wide">E-poçt<input name="email" type="email" autoComplete="username" required /></label>
                <label className="wide">Şifrə<input name="password" type="password" autoComplete="current-password" required /></label>
              </div>
              <p role="status">{status}</p>
              <button disabled={busy}>Daxil ol</button>
            </form>
          </section>
        )}
      </main>
    </>
  );
}
