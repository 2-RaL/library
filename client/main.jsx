import React, { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BookLoader, GlobalBookLoader, installGlobalLoaders } from './loader.jsx';

installGlobalLoaders();

const Admin = lazy(() => import('./admin.jsx').then(m => ({ default: m.Admin })));
const Catalog = lazy(() => import('./catalog.jsx').then(m => ({ default: m.Catalog })));

const isAdmin = location.pathname.replace(/\/$/, '') === '/admin';
const root = createRoot(document.getElementById('root'));

root.render(
  <>
    <Suspense fallback={<BookLoader />}>
      {isAdmin ? <Admin /> : <Catalog />}
    </Suspense>
    <GlobalBookLoader />
  </>
);
