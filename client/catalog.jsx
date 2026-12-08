import React, { useEffect, useRef, useState } from 'react';
import { fields, isFieldHiddenForKind, kinds, lockedNotice } from '../shared/catalog.js';
import { samples } from './samples.js';
import './catalog.css';

const styles = ['cream', 'sage', 'terracotta', 'burgundy', 'teal', 'archive'];
const normalize = value => String(value ?? '').toLocaleLowerCase('az').normalize('NFD')
  .replace(/\p{M}/gu, '').replace(/ə/g, 'e').replace(/ı/g, 'i');

function chooseStyle() {
  try {
    const last = localStorage.getItem('library_hero');
    const index = last !== null && styles[Number(last)] ? (Number(last) + 1) % styles.length : 0;
    localStorage.setItem('library_hero', index);
    return styles[index];
  } catch {
    return styles[Math.floor(Math.random() * styles.length)];
  }
}

function formatDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('az-AZ', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
}

const coverUrl = item => '/api/cover/' + encodeURIComponent(item.id) + (item.coverVersion ? '?v=' + item.coverVersion : '');

function Details({ record, close }) {
  const dialog = useRef(null);
  useEffect(() => { dialog.current.showModal(); }, []);
  const file = '/api/file/' + encodeURIComponent(record.id ?? '');
  return <dialog ref={dialog} id="details" aria-labelledby="detail-title" onClose={close}>
    <div className="dialog-head"><h2 id="detail-title">{record.title}</h2><button type="button" className="close" aria-label="Bağla" onClick={() => dialog.current.close()}>×</button></div>
    <div id="detail-body">
      {record.hasCover && (
        <div className="detail-cover-wrap">
          <img className="detail-cover" src={coverUrl(record)} alt={record.title} />
        </div>
      )}
      <dl>{Object.entries(fields).filter(([key]) => !isFieldHiddenForKind(record.type, key)).map(([key, label]) => <div key={key}><dt>{label}</dt><dd className={record[key]?.trim() ? undefined : 'missing-field'}>{record[key]?.trim() || 'Qeyd edilməyib'}</dd></div>)}</dl>
      <div className="detail-actions">
        {record.sample ? (
          <><button className="solid" disabled>Bax</button><button className="outline" disabled>Yüklə</button></>
        ) : record.locked ? (
          <><button type="button" className="solid" disabled>🔒 Bax</button><button type="button" className="outline" disabled>🔒 Yüklə</button></>
        ) : (
          <><a className="solid" href={file + '?view=1'} target="_blank" rel="noopener">Bax</a><a className="outline" href={file + '?download=1'}>Yüklə</a></>
        )}
      </div>
      {record.sample && <p className="detail-note">Nümunə qeydinə fayl əlavə edilməyib.</p>}
      {record.locked && !record.sample && (
        <p className="lock-notice" role="status">🔒 {lockedNotice(record.type)}</p>
      )}
    </div>
  </dialog>;
}

function AnnouncementDialog({ item, close }) {
  const dialog = useRef(null);
  useEffect(() => { dialog.current.showModal(); }, []);
  return <dialog ref={dialog} id="announcement-dialog" aria-labelledby="ann-title" onClose={close}>
    <div className="dialog-head">
      <div>
        <span className={`ann-kind ${item.kind}`}>{item.kind === 'news' ? 'Xəbər' : 'Bildiriş'} · {formatDate(item.created)}</span>
        <h2 id="ann-title">{item.title}</h2>
      </div>
      <button type="button" className="close" aria-label="Bağla" onClick={() => dialog.current.close()}>×</button>
    </div>
    <p className="ann-full">{item.body}</p>
  </dialog>;
}

export function Catalog() {
  const [style] = useState(chooseStyle);
  const [records, setRecords] = useState(null);
  const [announcements, setAnnouncements] = useState([]);
  const [sidebarFeed, setSidebarFeed] = useState('news');
  const [activeAnnouncement, setActiveAnnouncement] = useState(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('');
  const [kind, setKind] = useState('');
  const [yearFilter, setYearFilter] = useState('');
  const [record, setRecord] = useState(null);
  const [menu, setMenu] = useState(false);
  const search = useRef(null);
  const filter = useRef(null);
  const searchInput = useRef(null);
  const catalog = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/documents', { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error();
      return response.json();
    }).then(data => setRecords(data.records)).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    fetch('/api/announcements', { signal: controller.signal }).then(response => {
      if (!response.ok) return { items: [] };
      return response.json();
    }).then(data => setAnnouncements(data.items || [])).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!menu) return;
    const dismiss = event => { if (!search.current.contains(event.target)) setMenu(false); };
    document.addEventListener('pointerdown', dismiss);
    search.current.querySelector('[aria-pressed="true"]').focus();
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [menu]);

  const terms = normalize(query).split(/\s+/u).filter(Boolean);
  const sourceRecords = records?.length ? records : records ? samples : [];
  const years = [...new Set(sourceRecords.map(item => item.year?.trim()).filter(Boolean))]
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const matches = sourceRecords.filter(item => {
    const text = normalize(scope ? item[scope] : [...Object.keys(fields).map(key => item[key]), item.type].join(' '));
    return (!kind || item.type === kind) && (!yearFilter || item.year?.trim() === yearFilter) && terms.every(term => text.includes(term));
  });

  const newsItems = announcements.filter(item => item.kind === 'news');
  const notificationItems = announcements.filter(item => item.kind === 'notification');
  const feedItems = sidebarFeed === 'news' ? newsItems : notificationItems;
  const showSidebar = terms.length === 0 && !yearFilter;

  return <>
    <header><div className="wrap"><a className="brand" href="/"><span className="mark" aria-hidden="true">▥</span>Kitabxana</a></div></header>
    <main><section className="hero" data-style={style}>
      <div className="wrap"><h1>Elektron kitabxana</h1><p>Kitabları, tezisləri, jurnalları və məqalələri bir kataloqda axtarın.</p>
        <form ref={search} className="search" role="search" onSubmit={event => { event.preventDefault(); catalog.current.scrollIntoView(); }}
          onKeyDown={event => { if (event.key === 'Escape' && menu) { setMenu(false); filter.current.focus(); } }}>
          <input ref={searchInput} type="search" aria-label="Kataloqda axtar" placeholder="Kataloqda axtar…" value={query} onChange={event => setQuery(event.target.value)} />
          <button className="solid">Axtar</button><button ref={filter} type="button" className="outline" aria-expanded={menu} aria-controls="filters" onClick={() => setMenu(!menu)}>☷ Filtr</button>
          <div id="filters" className="menu" hidden={!menu}>{Object.entries({ '': 'Hamısı', ...fields }).map(([key, label]) =>
            <button type="button" key={key} aria-pressed={scope === key} onClick={() => { setScope(key); setMenu(false); searchInput.current.focus(); }}>{label}</button>)}</div>
        </form>
        <div className="scope" aria-live="polite">Axtarış sahəsi · {fields[scope] || 'Hamısı'}</div></div>
      <div className="hero-art" aria-hidden="true"><div className="covers">
        <img className="first" src="/cover-2025-1.webp" alt="" width="794" height="1117" />
        <img className="second" src="/cover-2025-2.webp" alt="" width="781" height="1116" />
        <img className="featured" src="/cover-2026.webp" alt="" width="788" height="1118" />
      </div></div>
    </section>
      <section ref={catalog} className="catalog wrap" id="catalog">
        <div className={showSidebar ? 'catalog-layout' : 'catalog-layout no-sidebar'}>
          <div className="catalog-main">
            <div className="heading"><h2>Kataloq</h2><span className="count" aria-live="polite">{records && matches.length + (records.length ? ' sənəd' : ' nümunə')}</span></div>
            <div className="tabs-row">
              <div className="tabs" aria-label="Sənəd növü">{['', ...kinds].map(type => <button className="tab" type="button" key={type} aria-pressed={kind === type} onClick={() => setKind(type)}>{type || 'Hamısı'}</button>)}</div>
              <select className="year-select" aria-label="İl üzrə filtr" value={yearFilter} onChange={event => setYearFilter(event.target.value)}>
                <option value="">Bütün illər</option>
                {years.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
            {failed && <p role="alert">Kataloqu yükləmək mümkün olmadı.</p>}
            {!failed && !matches.length && <p className="empty">{records ? 'Axtarışa uyğun sənəd tapılmadı.' : 'Kataloq yüklənir…'}</p>}
            <div className="grid">{matches.map(item => {
              const index = kinds.indexOf(item.type);
              return <button type="button" className="card" key={item.id || item.title} onClick={() => setRecord(item)}>
                <div className="cover" aria-hidden="true">
                  {item.hasCover
                    ? <img className="cover-img" src={coverUrl(item)} alt="" loading="lazy" />
                    : <span className="book" style={{ '--book': ['#793c32', '#344e43', '#76532c', '#514159', '#4e4945'][index] }}>{['◇', '✦', '❖', '✧', '◈'][index]}</span>}
                  {item.locked && <span className="lock-badge" title="Baxış və endirmə kilidlidir">🔒</span>}
                </div>
                <div className="card-body"><span className="type">{item.type}{item.year ? ` · ${item.year}` : ''}{item.locked ? ' · 🔒' : ''}{item.sample ? ' · Nümunə' : ''}</span><h3>{item.title}</h3><p>{(!isFieldHiddenForKind(item.type, 'author') && item.author) || item.topic || item.institution}</p></div>
              </button>;
            })}</div>
          </div>

          {showSidebar && (
            <aside className="sidebar" aria-label="Xəbərlər və bildirişlər">
              <div className="sidebar-box">
                <div className="sidebar-buttons" role="tablist" aria-label="Məlumat bölmələri">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sidebarFeed === 'news'}
                    aria-pressed={sidebarFeed === 'news'}
                    className="sidebar-btn"
                    onClick={() => setSidebarFeed('news')}
                  >
                    Xəbərlər <span>{newsItems.length}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sidebarFeed === 'notification'}
                    aria-pressed={sidebarFeed === 'notification'}
                    className="sidebar-btn"
                    onClick={() => setSidebarFeed('notification')}
                  >
                    Bildirişlər <span>{notificationItems.length}</span>
                  </button>
                </div>
                <div className="sidebar-feed" role="tabpanel">
                  {feedItems.length ? (
                    <ul className="sidebar-list">
                      {feedItems.map(item => (
                        <li key={item.id}>
                          <button type="button" className="sidebar-item" onClick={() => setActiveAnnouncement(item)}>
                            <span className="sidebar-date">{formatDate(item.created)}</span>
                            <strong>{item.title}</strong>
                            <p>{item.body}</p>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="sidebar-empty">
                      {sidebarFeed === 'news' ? 'Hazırda xəbər yoxdur.' : 'Hazırda bildiriş yoxdur.'}
                    </p>
                  )}
                </div>
              </div>
            </aside>
          )}
        </div>
      </section></main>
    <footer><div className="wrap">Kitabxana · Elektron sənəd kataloqu</div></footer>
    {record && <Details record={record} close={() => setRecord(null)} />}
    {activeAnnouncement && <AnnouncementDialog item={activeAnnouncement} close={() => setActiveAnnouncement(null)} />}
  </>;
}
