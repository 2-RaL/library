import React, { useEffect, useState } from 'react';
import { fields, kinds } from '../shared/catalog.js';
import './admin.css';

async function api(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Əməliyyat alınmadı.');
  return data;
}

export function Admin() {
  const [authenticated, setAuthenticated] = useState(null);
  const [records, setRecords] = useState([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => setRecords((await api('/api/documents')).records);
  useEffect(() => {
    api('/api/admin/session').then(({authenticated}) => setAuthenticated(authenticated))
      .catch(() => { setAuthenticated(false); setStatus('Serverlə əlaqə qurulmadı.'); });
  }, []);
  useEffect(() => { if (authenticated) load().catch(error => setStatus(error.message)); }, [authenticated]);

  async function submit(event, login) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    if (!login && data.get('file').size > 20 * 1024 * 1024) {
      setStatus('Fayl 20 MB-dan böyükdür.');
      return;
    }
    setBusy(true);
    setStatus('');
    try {
      if (login) {
        await api('/api/admin/login', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(data))});
        setAuthenticated(true);
      } else {
        const result = await api('/api/admin/documents', {method:'POST',body:data});
        setRecords(previous => [result, ...previous]);
        setStatus('Sənəd kataloqa əlavə edildi.');
      }
      form.reset();
    } catch (error) { setStatus(error.message); }
    finally { setBusy(false); }
  }

  async function logout() {
    try {
      await api('/api/admin/logout', {method:'POST'});
      setAuthenticated(false);
      setStatus('');
    } catch (error) { setStatus(error.message); }
  }

  return <><header><div className="wrap"><a className="brand" href="/">Kitabxana</a><a className="back" href="/">Kataloqa qayıt</a></div></header>
    <main className="wrap"><h1>Admin panel</h1>
      {authenticated === null ? <p>Yüklənir…</p> : authenticated ? <div className="columns">
        <section className="panel"><h2>Yeni sənəd</h2><form onSubmit={event => submit(event, false)}>
          <div className="fields"><label>Sənəd növü<select name="type">{kinds.map(kind => <option key={kind}>{kind}</option>)}</select></label>
            {Object.entries(fields).map(([key, label]) => key === 'summary'
              ? <label key={key} className="wide">{label}<textarea name={key} maxLength={4000} /></label>
              : <label key={key}>{key === 'title' ? 'Sənədin adı' : label}<input name={key} maxLength={500} required={key === 'title'} /></label>)}
            <label className="wide">Fayl · maksimum 20 MB<input type="file" name="file" required /></label>
          </div><p role="status">{status}</p><button disabled={busy}>Kataloqa əlavə et</button>
        </form></section>
        <section className="panel"><h2>Kataloqdakı sənədlər</h2><p>{records.length} sənəd</p><ul>{records.map(record => <li key={record.id}>
          <a href={'/api/file/'+encodeURIComponent(record.id)+'?view=1'} target="_blank" rel="noopener">{record.title}</a>
          <span>{[record.type, record.author].filter(Boolean).join(' · ')}</span>
        </li>)}</ul><p><button onClick={logout}>Çıxış</button></p></section>
      </div> : <section className="panel" style={{maxWidth:480}}><h2>Daxil olun</h2>
        <form onSubmit={event => submit(event, true)}><div className="fields">
          <label className="wide">E-poçt<input name="email" type="email" autoComplete="username" required /></label>
          <label className="wide">Şifrə<input name="password" type="password" autoComplete="current-password" required /></label>
        </div><p role="status">{status}</p><button disabled={busy}>Daxil ol</button></form>
      </section>}
    </main></>;
}
