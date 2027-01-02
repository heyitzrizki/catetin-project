import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import ReactDOM from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { win } from '../account/dom-setup.ts';
import { ClosingCTA } from '../../src/components/landing/ClosingCTA';
import { recordings } from '../../src/lib/transcript';
import { setLanguage } from '../../src/lib/i18n.ts';

test('closing CTA uses v4 copy, waveform motif, and secondary pricing link without legacy PNG', () => {
  setLanguage('id');
  const recording = recordings[0];
  const guestHtml = renderToStaticMarkup(
    <ClosingCTA recording={recording} onOpenStudio={() => {}} onRequireAuth={() => {}} isAuthenticated={false} />
  );
  assert.match(guestHtml, /Siap merapikan rekaman pertamamu\?/);
  assert.match(guestHtml, /Buat akun gratis dalam hitungan detik/);
  assert.match(guestHtml, /Daftar gratis/);
  assert.match(guestHtml, /Lihat harga/);
  assert.match(guestHtml, /href="#pricing"/);
  assert.match(guestHtml, /salinin-closing-v4/);
  assert.match(guestHtml, /#14B8A6/);
  assert.match(guestHtml, /#F59E0B/);
  assert.doesNotMatch(guestHtml, /closing-cta-editorial-transparent\.png|catetin/i);
  assert.equal((guestHtml.match(/data-primary-cta="true"/g) ?? []).length, 1);
  assert.equal(guestHtml.includes('\u2014'), false);

  const authHtml = renderToStaticMarkup(
    <ClosingCTA recording={recording} onOpenStudio={() => {}} isAuthenticated={true} />
  );
  assert.match(authHtml, /Buka Studio/);

  setLanguage('en');
  try {
    const enHtml = renderToStaticMarkup(
      <ClosingCTA recording={recording} onOpenStudio={() => {}} onRequireAuth={() => {}} isAuthenticated={false} />
    );
    assert.ok(enHtml.includes('Ready to clean up your first recording?'));
    assert.ok(enHtml.includes('Sign up free'));
    assert.ok(enHtml.includes('View pricing'));
    assert.equal(enHtml.includes('\u2014'), false);
    assert.doesNotMatch(enHtml, /catetin/i);
  } finally {
    setLanguage('id');
  }
});

test('closing CTA opens recording id when authenticated and triggers auth gate for guests', async () => {
  const recording = recordings[1];
  let opened = '';
  let authCall = '';

  const rootEl = win.document.createElement('div');
  win.document.body.appendChild(rootEl);
  const root = ReactDOM.createRoot(rootEl as any);

  await act(async () => {
    root.render(
      <ClosingCTA
        recording={recording}
        isAuthenticated={true}
        onOpenStudio={(id) => {
          opened = id;
        }}
      />
    );
  });

  const button = rootEl.querySelector('[data-primary-cta="true"]') as HTMLButtonElement | null;
  assert.ok(button, 'Primary CTA button harus ada di DOM');

  await act(async () => {
    button.click();
  });

  assert.equal(opened, recording.id);

  opened = '';
  await act(async () => {
    root.render(
      <ClosingCTA
        recording={recording}
        isAuthenticated={false}
        onOpenStudio={(id) => {
          opened = id;
        }}
        onRequireAuth={(mode, context) => {
          authCall = `${mode}:${context}`;
        }}
      />
    );
  });

  const guestBtn = rootEl.querySelector('[data-primary-cta="true"]') as HTMLButtonElement | null;
  assert.ok(guestBtn);
  await act(async () => {
    guestBtn.click();
  });

  assert.equal(opened, '');
  assert.equal(authCall, 'signup:default');

  root.unmount();
  win.document.body.innerHTML = '';
});
