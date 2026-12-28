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

test('PricingPage: mengganti harga lama dengan Gratis Lokal, Coba Rp10.000, Plus Rp59.000, dan Pro Rp119.000 (Plus di bawah Pro)', () => {
  setLanguage('id');
  const html = renderToString(<PricingPage onOpenStudio={() => {}} onGoHome={() => {}} />);

  // Harga lama wajib hilang
  assert.equal(html.includes('39.000'), false);
  assert.equal(html.includes('349.000'), false);
  assert.equal(html.includes('Hemat Rp119.000'), false);
  assert.equal(html.includes('—'), false, 'Copy tidak boleh memakai karakter em dash');

  // Harga baru dan hierarki Plus di bawah Pro
  assert.ok(html.includes('Gratis Lokal'));
  assert.ok(html.includes('Rp0'));
  assert.ok(html.includes('Coba Top-up'));
  assert.ok(html.includes('Rp10.000'));
  assert.ok(html.includes('Rp99/menit'));
  assert.ok(html.includes('Catetin Plus'));
  assert.ok(html.includes('Rp59.000'));
  assert.ok(html.includes('10 jam'));
  assert.ok(html.includes('Catetin Pro'));
  assert.ok(html.includes('Rp119.000'));
  assert.ok(html.includes('25 jam'));
  assert.ok(html.includes('90 hari'));

  assert.ok(html.indexOf('Catetin Plus') < html.indexOf('Catetin Pro'), 'Plus harus berada di bawah Pro dalam urutan tampil');
});

test('PricingPage: menjelaskan pratinjau 3 menit, privasi ElevenLabs/AssemblyAI, dan tanpa checkout palsu', () => {
  setLanguage('id');
  const html = renderToString(<PricingPage onOpenStudio={() => {}} onGoHome={() => {}} />);

  // Pratinjau 3 menit jujur
  assert.ok(html.includes('1x pratinjau 3 menit pertama per akun'));
  assert.ok(html.includes('menit pertama'));
  assert.ok(html.includes('menit 2 dan 3'));
  assert.ok(html.includes('AssemblyAI'));

  // Pengungkapan privasi dan retensi
  assert.ok(html.includes('ElevenLabs'));
  assert.ok(html.includes('30 hari'));
  assert.ok(html.includes('90 hari'));
  assert.ok(html.includes('tanpa akun'));
  assert.ok(html.includes('batas wajar per perangkat dan jaringan'));
  assert.ok(html.includes('Arah pembayaran QRIS, e-wallet, dan transfer Virtual Account.'));

  // Tidak ada checkout/midtrans palsu atau klaim pembayaran aktif
  assert.ok(html.includes('Pembayaran belum dibuka'));
  assert.ok(html.includes('Plus belum dibuka'));
  assert.ok(html.includes('Pro belum dibuka'));
  assert.equal(html.includes('midtrans'), false);
  assert.equal(html.includes('checkout'), false);
  assert.equal(html.includes('cart'), false);
  assert.ok(html.includes('Buka Studio Lokal'));
});

test('AccountCenterView: menampilkan status Paket Akun Free, Coba, Plus, dan Pro dengan benar', () => {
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
  assert.ok(freeHtml.includes('Catetin Free'));
  assert.ok(freeHtml.includes('Aktif selamanya'));
  assert.ok(freeHtml.includes('Butuh transkripsi cloud dan pemisahan pembicara?'));
  assert.ok(freeHtml.includes('Lihat paket &amp; harga'));
  assert.equal(freeHtml.includes('Pelajari paket Pro'), false);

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
  assert.ok(cobaHtml.includes('ElevenLabs'));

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
  assert.ok(plusHtml.includes('Catetin Plus'));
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
  assert.ok(proHtml.includes('Catetin Pro'));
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

test('copy jujur: pricing dan account center tidak mengklaim durasi lokal tanpa batas', () => {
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
  assert.ok(pricingHtml.includes('Transkripsi lokal tanpa kuota cloud, mengikuti batas pengaman format dan perangkat.'));
  assert.ok(accountHtml.includes('Transkripsi lokal tanpa kuota cloud, mengikuti batas pengaman format dan perangkat.'));
});

test('bilingual pricing dan account center: teks utama diterjemahkan saat bahasa diubah ke English', () => {
  setLanguage('en');
  try {
    const enHtml = renderToString(<PricingPage onOpenStudio={() => {}} onGoHome={() => {}} />);
    assert.ok(enHtml.includes('Free Local'));
    assert.ok(enHtml.includes('Local Workspace'));
    assert.ok(enHtml.includes('On-Device Whisper Transcription'));
    assert.ok(enHtml.includes('Standard Exports'));
    assert.ok(enHtml.includes('Payments not open yet'));
    assert.ok(enHtml.includes('Plus not open yet'));
    assert.ok(enHtml.includes('Pro not open yet'));
    assert.ok(enHtml.includes('Planned payment options: QRIS, e-wallet, and Virtual Account transfer.'));
    assert.ok(enHtml.includes('fair per-device and per-network limits'));
    assert.ok(enHtml.includes('ElevenLabs'));
    assert.ok(enHtml.includes('AssemblyAI'));
    assert.equal(enHtml.includes('—'), false);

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
    assert.ok(enAccountHtml.includes('Need cloud transcription and speaker diarization?'));
    assert.ok(enAccountHtml.includes('View plans &amp; pricing'));
    assert.ok(enAccountHtml.includes('Active forever'));
    assert.equal(enAccountHtml.includes('—'), false);
  } finally {
    setLanguage('id');
  }

  const idHtml = renderToString(<PricingPage onOpenStudio={() => {}} onGoHome={() => {}} />);
  assert.ok(idHtml.includes('Gratis Lokal'));
  assert.ok(idHtml.includes(FEATURE_CATALOG.local_workspace.name));
  assert.ok(idHtml.includes('Pembayaran belum dibuka'));
});
