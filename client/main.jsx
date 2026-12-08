import React from 'react';
import { createRoot } from 'react-dom/client';

const root = createRoot(document.getElementById('root'));
if (location.pathname.replace(/\/$/, '') === '/admin') {
  import('./admin.jsx').then(({ Admin }) => root.render(<Admin />));
} else {
  import('./catalog.jsx').then(({ Catalog }) => root.render(<Catalog />));
}
