import React, { useEffect, useState } from 'react';
import './loader.css';

const defaultTitle = 'Səhifələr vərəqlənir...';
const defaultSubtitle = 'Mütaliə mühiti hazırlanır';

const listeners = new Set();
let pendingCount = 0;
let immediateCount = 0;
let visible = false;
let currentTitle = defaultTitle;
let currentSubtitle = defaultSubtitle;
let showTimer = null;
let hideTimer = null;
let fetchInstalled = false;

function emit() {
  const snapshot = { visible, title: currentTitle, subtitle: currentSubtitle };
  listeners.forEach(fn => fn(snapshot));
}

function scheduleUpdate() {
  const active = pendingCount + immediateCount;
  if (active > 0) {
    clearTimeout(hideTimer);
    hideTimer = null;
    if (immediateCount > 0) {
      clearTimeout(showTimer);
      showTimer = null;
      if (!visible) {
        visible = true;
        emit();
      }
    } else if (!visible && !showTimer) {
      showTimer = setTimeout(() => {
        showTimer = null;
        if (pendingCount > 0 && !visible) {
          visible = true;
          emit();
        }
      }, 180);
    }
  } else {
    clearTimeout(showTimer);
    showTimer = null;
    if (visible && !hideTimer) {
      hideTimer = setTimeout(() => {
        hideTimer = null;
        if (pendingCount + immediateCount === 0 && visible) {
          visible = false;
          currentTitle = defaultTitle;
          currentSubtitle = defaultSubtitle;
          emit();
        }
      }, 120);
    }
  }
}

export function startLoading({ immediate = false, title = defaultTitle, subtitle = defaultSubtitle } = {}) {
  if (title) currentTitle = title;
  if (subtitle) currentSubtitle = subtitle;
  if (immediate) immediateCount += 1;
  else pendingCount += 1;
  scheduleUpdate();

  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (immediate) immediateCount = Math.max(0, immediateCount - 1);
    else pendingCount = Math.max(0, pendingCount - 1);
    scheduleUpdate();
  };
}

export function resetLoading() {
  pendingCount = 0;
  immediateCount = 0;
  clearTimeout(showTimer);
  clearTimeout(hideTimer);
  showTimer = null;
  hideTimer = null;
  visible = false;
  currentTitle = defaultTitle;
  currentSubtitle = defaultSubtitle;
  emit();
}

export function installGlobalLoaders() {
  if (fetchInstalled || typeof window === 'undefined') return;
  fetchInstalled = true;

  const nativeFetch = window.fetch.bind(window);
  window.fetch = (...args) => {
    const init = args[1];
    if (init?.signal?.aborted) return nativeFetch(...args);
    const stop = startLoading({ immediate: false });
    return nativeFetch(...args).finally(stop);
  };

  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    const anchor = event.target?.closest?.('a[href]');
    if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
    const href = anchor.getAttribute('href');
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
    let url;
    try {
      url = new URL(anchor.href, window.location.href);
    } catch {
      return;
    }
    if (url.origin !== window.location.origin) return;
    if (url.pathname.startsWith('/api/')) return;
    startLoading({ immediate: true, title: 'Səhifə açılır...', subtitle: 'Mütaliə mühiti hazırlanır' });
  });

  window.addEventListener('pageshow', () => {
    resetLoading();
  });
}

export function BookLoader({ title = defaultTitle, subtitle = defaultSubtitle }) {
  return (
    <div className="book-loader-overlay" role="status" aria-live="polite">
      <div className="book-loader-glow" aria-hidden="true" />
      <div className="book-loader-stage-wrap">
        <div className="book-stage" aria-hidden="true">
          <div className="book-ground-shadow" />
          <div className="book-cover">
            <div className="book-ribbon" />
            <div className="book-spine" />
            <div className="page-stack left">
              <div className="page-lines">
                <div className="page-line header" />
                <div className="page-line" />
                <div className="page-line w-11" />
                <div className="page-line" />
                <div className="page-line w-4" />
                <div className="page-line w-10" />
                <div className="page-line w-3" />
              </div>
            </div>
            <div className="page-stack right">
              <div className="page-lines">
                <div className="page-line header" />
                <div className="page-line w-11" />
                <div className="page-line" />
                <div className="page-line w-9" />
                <div className="page-line" />
                <div className="page-line w-9" />
                <div className="page-line w-2" />
              </div>
            </div>
            <div className="flip-leaf leaf-1">
              <div className="leaf-front">
                <div className="page-lines">
                  <div className="page-line header" />
                  <div className="page-line" />
                  <div className="page-line w-10" />
                  <div className="page-line" />
                  <div className="page-line w-4" />
                  <div className="page-line w-3" />
                </div>
              </div>
              <div className="leaf-back">
                <div className="page-lines">
                  <div className="page-line w-11" />
                  <div className="page-line" />
                  <div className="page-line w-4" />
                  <div className="page-line w-10" />
                  <div className="page-line w-3" />
                </div>
              </div>
            </div>
            <div className="flip-leaf leaf-2">
              <div className="leaf-front">
                <div className="page-lines">
                  <div className="page-line" />
                  <div className="page-line w-11" />
                  <div className="page-line w-4" />
                  <div className="page-line" />
                  <div className="page-line w-2" />
                </div>
              </div>
              <div className="leaf-back">
                <div className="page-lines">
                  <div className="page-line header" />
                  <div className="page-line" />
                  <div className="page-line w-9" />
                  <div className="page-line w-11" />
                  <div className="page-line w-1" />
                </div>
              </div>
            </div>
            <div className="flip-leaf leaf-3">
              <div className="leaf-front">
                <div className="page-lines">
                  <div className="page-line w-10" />
                  <div className="page-line" />
                  <div className="page-line w-11" />
                  <div className="page-line w-3" />
                  <div className="page-line w-4" />
                </div>
              </div>
              <div className="leaf-back">
                <div className="page-lines">
                  <div className="page-line" />
                  <div className="page-line w-4" />
                  <div className="page-line w-11" />
                  <div className="page-line w-2" />
                </div>
              </div>
            </div>
            <div className="flip-leaf leaf-4">
              <div className="leaf-front">
                <div className="page-lines">
                  <div className="page-line header" />
                  <div className="page-line w-11" />
                  <div className="page-line" />
                  <div className="page-line w-4" />
                  <div className="page-line w-3" />
                </div>
              </div>
              <div className="leaf-back">
                <div className="page-lines">
                  <div className="page-line" />
                  <div className="page-line w-10" />
                  <div className="page-line w-9" />
                  <div className="page-line w-3" />
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="loader-copy">
          <p className="loader-title">{title}</p>
          <p className="loader-subtitle">{subtitle}</p>
        </div>

        <div className="loader-progress-wrap" aria-hidden="true">
          <div className="loader-progress-track">
            <div className="loader-progress-fill" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function GlobalBookLoader() {
  const [state, setState] = useState({ visible, title: currentTitle, subtitle: currentSubtitle });

  useEffect(() => {
    listeners.add(setState);
    setState({ visible, title: currentTitle, subtitle: currentSubtitle });
    return () => {
      listeners.delete(setState);
    };
  }, []);

  if (!state.visible) return null;
  return <BookLoader title={state.title} subtitle={state.subtitle} />;
}
