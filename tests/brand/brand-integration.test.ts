import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

test('semua aset brand SVG Salinin canonical ada dan valid', () => {
  const lockupPath = path.join(ROOT, 'public/brand/salinin-lockup.svg');
  const lockupReversedPath = path.join(ROOT, 'public/brand/salinin-lockup-reversed.svg');
  const markPath = path.join(ROOT, 'public/brand/salinin-mark.svg');
  const markReversedPath = path.join(ROOT, 'public/brand/salinin-mark-reversed.svg');
  const faviconPath = path.join(ROOT, 'public/brand/salinin-favicon.svg');

  assert.ok(fs.existsSync(lockupPath), 'salinin-lockup.svg harus ada');
  assert.ok(fs.existsSync(lockupReversedPath), 'salinin-lockup-reversed.svg harus ada');
  assert.ok(fs.existsSync(markPath), 'salinin-mark.svg harus ada');
  assert.ok(fs.existsSync(markReversedPath), 'salinin-mark-reversed.svg harus ada');
  assert.ok(fs.existsSync(faviconPath), 'salinin-favicon.svg harus ada');

  const lockupSvg = fs.readFileSync(lockupPath, 'utf-8');
  assert.ok(lockupSvg.includes('viewBox="0 0 728 230"'));
  assert.ok(lockupSvg.includes('#0F1B2D')); // Ink
  assert.ok(lockupSvg.includes('#14B8A6')); // Teal
  assert.ok(lockupSvg.includes('#0E9F6E')); // Green
  assert.ok(lockupSvg.includes('#F59E0B')); // Amber
  assert.ok(lockupSvg.includes('<title id="title">Salinin</title>'));

  const reversedSvg = fs.readFileSync(lockupReversedPath, 'utf-8');
  assert.ok(reversedSvg.includes('viewBox="0 0 728 230"'));
  assert.ok(reversedSvg.includes('#FFFFFF'));
  assert.ok(reversedSvg.includes('#14B8A6'));

  const markSvg = fs.readFileSync(markPath, 'utf-8');
  assert.ok(markSvg.includes('viewBox="0 0 512 512"'));
  assert.ok(markSvg.includes('#0F1B2D'));
  assert.ok(markSvg.includes('#F59E0B'));
});

test('aset raster favicon, PWA, maskable, dan OG image ada dan non-empty', () => {
  const requiredFiles = [
    'public/icons/favicon-32.png',
    'public/icons/favicon-48.png',
    'public/icons/apple-touch-icon.png',
    'public/icons/icon-192.png',
    'public/icons/icon-512.png',
    'public/icons/icon-maskable-512.png',
    'public/brand/salinin-og-1200x630.png',
  ];

  for (const rel of requiredFiles) {
    const filePath = path.join(ROOT, rel);
    assert.ok(fs.existsSync(filePath), `${rel} harus ada`);
    const stat = fs.statSync(filePath);
    assert.ok(stat.size > 0, `${rel} tidak boleh kosong`);
  }
});

test('index.html memuat favicon Salinin, Apple touch icon, PWA manifest, tagline, dan metadata OG', () => {
  const htmlPath = path.join(ROOT, 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf-8');

  assert.ok(html.includes('<title>Salinin · Salinin rekamanmu jadi teks.</title>'));
  assert.ok(html.includes('Salinin rekamanmu jadi teks.'));
  assert.ok(html.includes('href="/brand/salinin-favicon.svg"'));
  assert.ok(html.includes('href="/icons/favicon-32.png"'));
  assert.ok(html.includes('href="/icons/apple-touch-icon.png"'));
  assert.ok(html.includes('href="/manifest.webmanifest"'));

  const expectedOgUrl = 'https://catetin-project.anwars-rizki.workers.dev/';
  const expectedOgImage = 'https://catetin-project.anwars-rizki.workers.dev/brand/salinin-og-1200x630.png';

  assert.ok(html.includes(`property="og:url" content="${expectedOgUrl}"`));
  assert.ok(html.includes(`property="og:image" content="${expectedOgImage}"`));
  assert.ok(html.includes(`name="twitter:image" content="${expectedOgImage}"`));
  assert.ok(html.includes('property="og:image:width" content="1200"'));
  assert.ok(html.includes('property="og:image:height" content="630"'));
});

test('manifest.webmanifest memiliki nama, tagline, ikon Salinin, dan maskable yang valid', () => {
  const manifestPath = path.join(ROOT, 'public/manifest.webmanifest');
  const content = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));

  assert.equal(content.name, 'Salinin');
  assert.equal(content.short_name, 'Salinin');
  assert.ok(content.description.includes('Salinin rekamanmu jadi teks.'));
  assert.ok(Array.isArray(content.icons));

  const hasSvg = content.icons.some((i: any) => i.src === '/brand/salinin-favicon.svg');
  const has192 = content.icons.some((i: any) => i.src === '/icons/icon-192.png');
  const has512 = content.icons.some((i: any) => i.src === '/icons/icon-512.png');
  const hasMaskable = content.icons.some(
    (i: any) => i.src === '/icons/icon-maskable-512.png' && i.purpose === 'maskable'
  );

  assert.ok(hasSvg, 'manifest harus merujuk svg favicon Salinin');
  assert.ok(has192, 'manifest harus merujuk 192 icon');
  assert.ok(has512, 'manifest harus merujuk 512 icon');
  assert.ok(hasMaskable, 'manifest harus memiliki maskable icon');
});

test('komponen brand menggunakan alt kosong dan aria-hidden pada kedua image', () => {
  const brandComponentPath = path.join(ROOT, 'src/components/brand/CatetinBrand.tsx');
  const code = fs.readFileSync(brandComponentPath, 'utf-8');

  assert.ok(code.includes('alt=""'));
  assert.ok(code.includes('aria-hidden="true"'));
  assert.ok(code.includes('hasAccessibleParent'));
  assert.ok(!code.includes('alt="Catetin"'));
  assert.ok(!code.includes('alt="Salinin"'));
  assert.ok(code.includes('export const SalininBrand = CatetinBrand;'));
});

test('dokumentasi brand Salinin dan README publik tersedia', () => {
  const masterReadme = path.join(ROOT, 'docs/brand/salinin/README.md');
  const publicReadme = path.join(ROOT, 'public/brand/README.md');
  const renameBrief = path.join(ROOT, 'docs/handoff/SALININ_RENAME_UPDATE_BRIEF_2027-01-02.md');

  assert.ok(fs.existsSync(masterReadme), 'docs/brand/salinin/README.md harus ada');
  assert.ok(fs.existsSync(publicReadme), 'public/brand/README.md harus ada');
  assert.ok(fs.existsSync(renameBrief), 'brief rename Salinin harus ada');

  const publicContent = fs.readFileSync(publicReadme, 'utf-8');
  assert.ok(publicContent.includes('Salinin'));
  assert.ok(publicContent.includes('Salinin rekamanmu jadi teks.'));
});
