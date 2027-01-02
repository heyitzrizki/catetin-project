import './dom-setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { PricingPage } from '../../src/components/pricing/PricingPage.tsx';
import { FEATURE_CATALOG, getFeaturesByTier } from '../../src/features/account/feature-catalog.ts';
import { AccountCenterView, type AccountCenterViewProps } from '../../src/components/account/AccountCenter.tsx';
import { setLanguage } from '../../src/lib/i18n.ts';

function createMockViewProps(overrides?: Partial<AccountCenterViewProps>): AccountCenterViewProps {
  return {
    status: 'authenticated',
    user: {
      id: 'u_test_1',
      name: 'Rizki Anwar',
      email: 'anwar@example.com',
      image: null,
    },
    currentSessionId: 's_current',
    summaryStatus: 'success',
    summary: {
      user: {
        id: 'u_test_1',
        name: 'Rizki Anwar',
        email: 'anwar@example.com',
        image: null,
        createdAt: '2026-10-20T10:00:00Z',
      },
      usage: {
        totals: {
          local_transcription_completed: 5,
          transcript_export_completed: 2,
          catetin_backup_completed: 1,
        },
        recentDaily: [],
        totalCount: 8,
      },
    },
    sessionsStatus: 'success',
    sessions: [],
    localStats: {
      projectCount: 2,
      recordingCount: 4,
      totalDurationSec: 360,
    },
    actionBusy: false,
    onBack: () => {},
    onSignOut: () => {},
    onRevokeOtherSessions: async () => {},
    onRevokeSession: async () => {},
    onDeleteAccount: async () => {},
    onRetry: () => {},
    onRetrySummary: () => {},
    onRetrySessions: () => {},
    onSignIn: () => {},
    ...overrides,
  };
}

test('feature catalog: struktur konsisten untuk tier free, coba, plus, dan pro', () => {
  const freeFeatures = getFeaturesByTier('free');
  const cobaFeatures = getFeaturesByTier('coba');
  const plusFeatures = getFeaturesByTier('plus');
  const proFeatures = getFeaturesByTier('pro');

  assert.ok(freeFeatures.length >= 4, 'Tier Free harus memiliki minimal 4 fitur');
  assert.ok(cobaFeatures.length >= 2, 'Tier Coba harus mendefinisikan fitur cloud');
  assert.ok(plusFeatures.length >= 1, 'Tier Plus harus mendefinisikan retensi cloud');
  assert.ok(proFeatures.length >= 4, 'Tier Pro harus memiliki minimal 4 fitur');

  for (const feat of freeFeatures) {
    assert.equal(feat.availability, 'available', `Fitur Free ${feat.id} harus available`);
    assert.equal(feat.tier, 'free');
  }

  const plannedPro = proFeatures.filter((f) => f.availability === 'planned');
  assert.ok(plannedPro.length >= 3, 'Tier Pro harus menandai fitur masa depan sebagai planned');
});

test('PricingPage: menampilkan Pratinjau Gratis Rp0, Coba Rp10.000, Plus Rp59.000, dan Pro Rp119.000 (Plus di bawah Pro)', () => {
  setLanguage('id');
  const html = renderToString(<PricingPage onOpenStudio={() => {}} onGoHome={() => {}} />);

  // Harga lama dan gimmick lokal wajib hilang
  assert.equal(html.includes('39.000'), false);
  assert.equal(html.includes('349.000'), false);
  assert.equal(html.includes('Hemat Rp119.000'), false);
  assert.equal(html.includes('Gratis Lokal'), false);
  assert.equal(html.includes('Buka Studio Lokal'), false);
  assert.equal(html.includes('\u2014'), false, 'Copy tidak boleh memakai karakter em dash');

  // Harga baru dan hierarki Plus di bawah Pro
  assert.ok(html.includes('Pratinjau Gratis'));
  assert.ok(html.includes('Rp0'));
  assert.ok(html.includes('Daftar gratis'));
  assert.ok(html.includes('Coba Top-up'));
  assert.ok(html.includes('Mulai ringan'));
  assert.ok(html.includes('Rp10.000'));
  assert.ok(html.includes('Rp99/menit'));
  assert.ok(html.includes('Salinin Plus'));
  assert.ok(html.includes('Rp59.000'));
  assert.ok(html.includes('10 jam'));
  assert.ok(html.includes('Salinin Pro'));
  assert.ok(html.includes('Rp119.000'));
  assert.ok(html.includes('25 jam'));
  assert.ok(html.includes('90 hari'));

  assert.ok(html.indexOf('Salinin Plus') < html.indexOf('Salinin Pro'), 'Plus harus berada di bawah Pro dalam urutan tampil');

  const authHtml = renderToString(
    <PricingPage onOpenStudio={() => {}} onGoHome={() => {}} isAuthenticated={true} />
  );
  assert.ok(authHtml.includes('Buka Studio'));
});

test('PricingPage: menjelaskan pratinjau 3 menit, jaminan privasi tanpa nama vendor, dan tanpa checkout palsu', () => {
  setLanguage('id');
  const html = renderToString(<PricingPage onOpenStudio={() => {}} onGoHome={() => {}} />);

  // Pratinjau 3 menit jujur
  assert.ok(html.includes('3 menit pertama'));
  assert.ok(html.includes('menit 2 dan 3'));
  assert.ok(html.includes('Tidak ada kuota tak terbatas.'));
  assert.ok(html.includes('batas wajar per perangkat dan jaringan'));

  // Jaminan privasi vendor-neutral
  assert.ok(html.includes('Jaminan Privasi &amp; Retensi Data Cloud'));
  assert.ok(html.includes('server pemrosesan audio terenkripsi'));
  assert.ok(html.includes('Salinin tidak membaca, menjual, membagikan untuk iklan, atau melatih AI Salinin'));
  assert.ok(html.includes('30 hari'));
  assert.ok(html.includes('90 hari'));

  // Bebas nama vendor dan klaim lokal gimmick
  assert.doesNotMatch(html, /ElevenLabs|AssemblyAI|Scribe|Whisper|Gratis Lokal|Catetin/i);

  // Tidak ada checkout/midtrans palsu atau klaim pembayaran aktif
  assert.ok(html.includes('Pembayaran segera dibuka'));
  assert.ok(html.includes('Ingatkan saat dibuka'));
  assert.ok(html.includes('mailto:'));
  assert.equal(html.includes('midtrans'), false);
  assert.equal(html.includes('checkout'), false);
  assert.equal(html.includes('cart'), false);
});

test('AccountCenterView: menampilkan status Paket Akun Free, Coba, Plus, dan Pro tanpa nama vendor', () => {
  const baseProps = createMockViewProps({ entitlementStatus: 'success' });

  const freeHtml = renderToString(
    <AccountCenterView
      {...baseProps}
      entitlement={{
        plan: 'free',
        status: 'none',
        startsAt: null,
        endsAt: null,
        source: null,
        serverNow: '2026-10-28T10:00:00Z',
        features: ['local_workspace', 'local_transcription', 'standard_exports', 'local_backup'],
      }}
    />
  );
  assert.ok(freeHtml.includes('Salinin Free'));
  assert.ok(freeHtml.includes('Akun gratis'));
  assert.ok(freeHtml.includes('Butuh kuota transkripsi cloud dan pemisahan pembicara penuh?'));
  assert.ok(freeHtml.includes('Lihat paket &amp; harga'));
  assert.equal(freeHtml.includes('Pelajari paket Pro'), false);
  assert.doesNotMatch(freeHtml, /ElevenLabs|AssemblyAI|Scribe|Whisper|Catetin/i);

  const cobaHtml = renderToString(
    <AccountCenterView
      {...baseProps}
      entitlement={{
        plan: 'coba',
        status: 'active',
        startsAt: '2026-10-28T00:00:00Z',
        endsAt: null,
        source: 'admin',
        serverNow: '2026-10-28T10:00:00Z',
        features: ['local_workspace', 'local_transcription', 'standard_exports', 'local_backup'],
      }}
    />
  );
  assert.ok(cobaHtml.includes('Coba Top-up'));
  assert.ok(cobaHtml.includes('server pemrosesan audio terenkripsi'));
  assert.doesNotMatch(cobaHtml, /ElevenLabs|AssemblyAI|Scribe|Whisper|Catetin/i);

  const plusHtml = renderToString(
    <AccountCenterView
      {...baseProps}
      entitlement={{
        plan: 'plus',
        status: 'active',
        startsAt: '2026-10-28T00:00:00Z',
        endsAt: '2026-11-28T00:00:00Z',
        source: 'admin',
        serverNow: '2026-10-28T10:00:00Z',
        features: ['local_workspace', 'local_transcription', 'standard_exports', 'local_backup'],
      }}
    />
  );
  assert.ok(plusHtml.includes('Salinin Plus'));
  assert.ok(plusHtml.includes('10 jam/bulan'));

  const proHtml = renderToString(
    <AccountCenterView
      {...baseProps}
      entitlement={{
        plan: 'pro',
        status: 'active',
        startsAt: '2026-10-28T00:00:00Z',
        endsAt: '2027-10-28T00:00:00Z',
        source: 'promotion',
        serverNow: '2026-10-28T10:00:00Z',
        features: ['local_workspace', 'local_transcription', 'standard_exports', 'local_backup'],
      }}
    />
  );
  assert.ok(proHtml.includes('Salinin Pro'));
  assert.ok(proHtml.includes('25 jam/bulan'));
  assert.ok(proHtml.includes('90 hari'));
  assert.ok(proHtml.includes('Berlaku hingga:'));
});

test('AccountCenterView: penanganan status loading dan error pada entitlement', () => {
  const loadingHtml = renderToString(
    <AccountCenterView {...createMockViewProps({ entitlementStatus: 'loading' })} />
  );
  assert.ok(loadingHtml.includes('Memuat status paket...'));

  const errorHtml = renderToString(
    <AccountCenterView
      {...createMockViewProps({
        entitlementStatus: 'error',
        entitlementError: 'Gagal memuat status paket akun.',
        onRetryEntitlement: () => {},
      })}
    />
  );
  assert.ok(errorHtml.includes('Gagal memuat status paket akun.'));
  assert.ok(errorHtml.includes('Coba lagi'));
});

test('copy jujur: pricing dan account center bebas klaim tak terbatas dan bebas nama vendor', () => {
  setLanguage('id');
  const pricingHtml = renderToString(<PricingPage onOpenStudio={() => {}} onGoHome={() => {}} />);
  const accountHtml = renderToString(
    <AccountCenterView
      {...createMockViewProps({
        entitlementStatus: 'success',
        entitlement: {
          plan: 'free',
          status: 'none',
          startsAt: null,
          endsAt: null,
          source: null,
          serverNow: '2026-10-28T10:00:00Z',
          features: ['local_workspace', 'local_transcription', 'standard_exports', 'local_backup'],
        },
      })}
    />
  );

  assert.equal(pricingHtml.includes('tanpa batas durasi lokal'), false);
  assert.equal(accountHtml.includes('tanpa batas durasi lokal'), false);
  assert.equal(pricingHtml.includes('kuota tak terbatas'), true);
  assert.ok(pricingHtml.includes('Tidak ada kuota tak terbatas.'));
  assert.ok(accountHtml.includes('jatah 1x pratinjau cloud 3 menit'));
});

test('bilingual pricing dan account center: teks utama diterjemahkan ke English tanpa nama vendor', () => {
  setLanguage('en');
  try {
    const enHtml = renderToString(<PricingPage onOpenStudio={() => {}} onGoHome={() => {}} />);
    assert.ok(enHtml.includes('Free Preview'));
    assert.ok(enHtml.includes('Sign up free'));
    assert.ok(enHtml.includes('Start light'));
    assert.ok(enHtml.includes('Cloud Privacy Guarantee &amp; Data Retention'));
    assert.ok(enHtml.includes('encrypted cloud audio processing servers'));
    assert.ok(enHtml.includes('Payments opening soon'));
    assert.ok(enHtml.includes('Remind me when open'));
    assert.ok(enHtml.includes('Fair per-device and per-network limits'));
    assert.doesNotMatch(enHtml, /ElevenLabs|AssemblyAI|Scribe|Whisper|Free Local/i);
    assert.equal(enHtml.includes('\u2014'), false);

    const enAuthHtml = renderToString(
      <PricingPage onOpenStudio={() => {}} onGoHome={() => {}} isAuthenticated={true} />
    );
    assert.ok(enAuthHtml.includes('Open Studio'));

    const enAccountHtml = renderToString(
      <AccountCenterView
        {...createMockViewProps({
          entitlementStatus: 'success',
          entitlement: {
            plan: 'free',
            status: 'none',
            startsAt: null,
            endsAt: null,
            source: null,
            serverNow: '2026-10-28T10:00:00Z',
            features: ['local_workspace', 'local_transcription', 'standard_exports', 'local_backup'],
          },
        })}
      />
    );
    assert.ok(enAccountHtml.includes('Need full cloud transcription quota and speaker diarization?'));
    assert.ok(enAccountHtml.includes('View plans &amp; pricing'));
    assert.ok(enAccountHtml.includes('Free account'));
    assert.doesNotMatch(enAccountHtml, /ElevenLabs|AssemblyAI|Scribe|Whisper/i);
    assert.equal(enAccountHtml.includes('\u2014'), false);
  } finally {
    setLanguage('id');
  }

  const idHtml = renderToString(<PricingPage onOpenStudio={() => {}} onGoHome={() => {}} />);
  assert.ok(idHtml.includes('Pratinjau Gratis'));
  assert.ok(idHtml.includes('Daftar gratis'));
  assert.ok(idHtml.includes('Pembayaran segera dibuka'));
  assert.ok(FEATURE_CATALOG.local_workspace.name.includes('Studio'));
});
