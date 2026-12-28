import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ComparisonSection } from '../../src/components/landing/ComparisonSection';
import { setLanguage } from '../../src/lib/i18n.ts';

test('comparison renders six criteria with explicit Catetin Lokal and Catetin Cloud columns', () => {
  setLanguage('id');
  const html = renderToStaticMarkup(<ComparisonSection />);
  assert.equal((html.match(/scope="row"/g) ?? []).length, 6);
  assert.equal((html.match(/scope="col"/g) ?? []).length, 3);
  assert.match(html, />Catetin Lokal</);
  assert.match(html, />Catetin Cloud</);
  assert.match(html, /href="#pricing"/);
  assert.doesNotMatch(html, /architecture-(local|cloud)\.svg/);
  assert.equal(html.includes('—'), false);
});

test('comparison keeps criterion, local, then cloud in document order', () => {
  setLanguage('id');
  const html = renderToStaticMarkup(<ComparisonSection />);
  const criterion = html.indexOf('Berkas audio');
  const local = html.indexOf('Dibuka dan diproses di browser perangkatmu');
  const cloud = html.indexOf('Dikirim ke ElevenLabs atau AssemblyAI atas pilihanmu');
  assert.ok(criterion >= 0 && criterion < local && local < cloud);
});

test('every comparison value carries an explicit accessible column label', () => {
  setLanguage('id');
  const html = renderToStaticMarkup(<ComparisonSection />);
  assert.equal((html.match(/aria-label="Catetin Lokal:/g) ?? []).length, 6);
  assert.equal((html.match(/aria-label="Catetin Cloud:/g) ?? []).length, 6);
});

test('comparison translates column headers and rows to English', () => {
  setLanguage('en');
  try {
    const html = renderToStaticMarkup(<ComparisonSection />);
    assert.match(html, />Catetin Local</);
    assert.match(html, />Catetin Cloud</);
    assert.equal((html.match(/aria-label="Catetin Local:/g) ?? []).length, 6);
    assert.equal((html.match(/aria-label="Catetin Cloud:/g) ?? []).length, 6);
    assert.ok(html.includes('Opened and processed in your device browser'));
    assert.ok(html.includes('Sent to ElevenLabs or AssemblyAI only when you choose'));
    assert.ok(html.includes('View plan details &amp; pricing direction'));
  } finally {
    setLanguage('id');
  }
});
