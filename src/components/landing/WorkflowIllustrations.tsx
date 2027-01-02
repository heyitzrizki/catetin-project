import { t } from '@/lib/i18n';

export function WorkflowStageSvg({ stage }: { stage: 0 | 1 | 2 }) {
  if (stage === 0) {
    return (
      <svg
        viewBox="0 0 600 380"
        className="w-full h-auto rounded-2xl border border-[#E4E4E7] bg-white salinin-enter"
        role="img"
        aria-label={t('Diagram gelombang audio terhubung langsung ke baris transkrip bertimestamp')}
      >
        <rect x="28" y="28" width="544" height="118" rx="18" fill="#FAFAFA" stroke="#E4E4E7" />
        <text x="50" y="56" fontSize="12" fontWeight="600" fill="#0F766E">
          {t('01 / SINKRONISASI AUDIO')}
        </text>
        <text x="550" y="56" fontSize="12" fontFamily="monospace" fill="#64748B" textAnchor="end">
          00:14 / 01:02
        </text>
        <rect x="52" y="88" width="10" height="32" rx="5" fill="#14B8A6" />
        <rect x="70" y="76" width="10" height="54" rx="5" fill="#14B8A6" />
        <rect x="88" y="84" width="10" height="38" rx="5" fill="#14B8A6" />
        <rect x="106" y="70" width="10" height="64" rx="5" fill="#0E9F6E" />
        <rect x="124" y="80" width="10" height="44" rx="5" fill="#0E9F6E" />
        <rect x="142" y="68" width="10" height="68" rx="5" fill="#0E9F6E" />
        <rect x="160" y="86" width="10" height="34" rx="5" fill="#F59E0B" />
        <rect x="178" y="74" width="10" height="56" rx="5" fill="#F59E0B" />
        {[196, 214, 232, 250, 268, 286, 304, 322, 340, 358, 376, 394, 412, 430, 448, 466, 484, 502, 520].map((x, idx) => {
          const heights = [22, 48, 34, 60, 36, 24, 52, 40, 62, 32, 46, 22, 44, 54, 28, 48, 32, 40, 26];
          const h = heights[idx] ?? 32;
          return (
            <rect
              key={x}
              x={x}
              y={Math.round(104 - h / 2)}
              width="10"
              height={h}
              rx="5"
              fill="#0F172A"
              fillOpacity="0.14"
            />
          );
        })}
        <line x1="183" y1="62" x2="183" y2="142" stroke="#0F172A" strokeWidth="2.5" />
        <circle cx="183" cy="62" r="5" fill="#0F172A" />
        <path d="M183 146 L183 176" stroke="#0D9488" strokeWidth="2" className="salinin-flow-line" />
        <rect x="28" y="176" width="544" height="56" rx="12" fill="#0D9488" fillOpacity="0.06" stroke="#0D9488" strokeOpacity="0.4" />
        <rect x="28" y="176" width="4" height="56" rx="2" fill="#0D9488" />
        <text x="50" y="200" fontSize="12" fontWeight="700" fill="#0F766E">Nadia</text>
        <text x="98" y="200" fontSize="12" fontFamily="monospace" fill="#64748B">00:12</text>
        <rect x="50" y="210" width="440" height="9" rx="4.5" fill="#0F172A" fillOpacity="0.72" />
        <rect x="28" y="246" width="544" height="48" rx="12" fill="#FFFFFF" stroke="#E4E4E7" />
        <text x="50" y="274" fontSize="12" fontWeight="600" fill="#475569">Raka</text>
        <text x="92" y="274" fontSize="12" fontFamily="monospace" fill="#64748B">00:26</text>
        <rect x="144" y="266" width="320" height="8" rx="4" fill="#0F172A" fillOpacity="0.16" />
        <rect x="28" y="306" width="544" height="48" rx="12" fill="#FFFFFF" stroke="#E4E4E7" />
        <text x="50" y="334" fontSize="12" fontWeight="600" fill="#475569">Nadia</text>
        <text x="98" y="334" fontSize="12" fontFamily="monospace" fill="#64748B">00:39</text>
        <rect x="144" y="326" width="265" height="8" rx="4" fill="#0F172A" fillOpacity="0.16" />
      </svg>
    );
  }

  if (stage === 1) {
    return (
      <svg
        viewBox="0 0 600 380"
        className="w-full h-auto rounded-2xl border border-[#E4E4E7] bg-white salinin-enter"
        role="img"
        aria-label={t('Diagram ubah label pembicara massal di seluruh naskah')}
      >
        <text x="36" y="48" fontSize="12" fontWeight="600" fill="#0F766E">
          {t('02 / GANTI NAMA PEMBICARA MASSAL')}
        </text>
        <rect x="36" y="88" width="168" height="72" rx="16" fill="#FAFAFA" stroke="#E4E4E7" />
        <text x="54" y="116" fontSize="12" fill="#64748B">{t('Label otomatis')}</text>
        <text x="54" y="140" fontSize="16" fontWeight="600" fill="#0F172A">{t('Pembicara 1')}</text>
        <path d="M214 124 L268 124" stroke="#0D9488" strokeWidth="2.5" className="salinin-flow-line" />
        <polygon points="266,118 278,124 266,130" fill="#0D9488" />
        <rect x="284" y="72" width="280" height="266" rx="18" fill="#FAFAFA" stroke="#E4E4E7" />
        <rect x="304" y="92" width="240" height="44" rx="10" fill="#0F172A" />
        <text x="322" y="119" fontSize="13" fontWeight="600" fill="#FFFFFF">{t('Diganti menjadi: Nadia')}</text>
        {[
          { y: 154, time: '00:08', w: 180 },
          { y: 214, time: '00:34', w: 155 },
          { y: 274, time: '01:12', w: 196 },
        ].map((row) => (
          <g key={row.time}>
            <rect x="304" y={row.y} width="240" height="48" rx="10" fill="#FFFFFF" stroke="#0D9488" strokeOpacity="0.4" />
            <text x="320" y={row.y + 22} fontSize="12" fontWeight="700" fill="#0F766E">
              Nadia · {row.time}
            </text>
            <rect x="320" y={row.y + 31} width={row.w} height="6" rx="3" fill="#0F172A" fillOpacity="0.2" />
          </g>
        ))}
        <rect x="36" y="200" width="192" height="86" rx="14" fill="#F59E0B" fillOpacity="0.1" stroke="#F59E0B" strokeOpacity="0.35" />
        <text x="54" y="230" fontSize="12" fontWeight="700" fill="#B45309">{t('Otomatis tersimpan')}</text>
        <text x="54" y="252" fontSize="12" fill="#475569">{t('Semua baris terkait')}</text>
        <text x="54" y="269" fontSize="12" fill="#475569">{t('diperbarui sekaligus.')}</text>
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 600 380"
      className="w-full h-auto rounded-2xl border border-[#E4E4E7] bg-white salinin-enter"
      role="img"
      aria-label={t('Diagram format ekspor dokumen TXT, SRT, DOC, dan arsip .salinin')}
    >
      <text x="36" y="48" fontSize="12" fontWeight="600" fill="#0F766E">
        {t('03 / FORMAT HASIL KERJA')}
      </text>
      <rect x="64" y="96" width="190" height="226" rx="16" fill="#F4F4F5" stroke="#E4E4E7" />
      <text x="86" y="132" fontSize="14" fontWeight="700" fill="#0F172A">.TXT</text>
      <rect x="86" y="150" width="136" height="7" rx="3.5" fill="#0F172A" fillOpacity="0.18" />
      <rect x="86" y="168" width="120" height="7" rx="3.5" fill="#0F172A" fillOpacity="0.18" />
      <rect x="86" y="186" width="142" height="7" rx="3.5" fill="#0F172A" fillOpacity="0.18" />

      <rect x="150" y="114" width="190" height="220" rx="16" fill="#FFFFFF" stroke="#0D9488" strokeOpacity="0.45" />
      <text x="172" y="150" fontSize="14" fontWeight="700" fill="#0F766E">.SRT</text>
      <text x="172" y="176" fontSize="12" fontFamily="monospace" fill="#64748B">00:00:08 --&gt; 00:18</text>
      <rect x="172" y="190" width="138" height="7" rx="3.5" fill="#0D9488" fillOpacity="0.35" />
      <text x="172" y="220" fontSize="12" fontFamily="monospace" fill="#64748B">00:00:22 --&gt; 00:34</text>
      <rect x="172" y="234" width="124" height="7" rx="3.5" fill="#0D9488" fillOpacity="0.35" />

      <rect x="242" y="92" width="190" height="228" rx="16" fill="#FFFFFF" stroke="#D4D4D8" />
      <text x="264" y="128" fontSize="14" fontWeight="700" fill="#0F172A">.DOC</text>
      <rect x="264" y="148" width="90" height="10" rx="5" fill="#0F172A" />
      <rect x="264" y="172" width="144" height="7" rx="3.5" fill="#0F172A" fillOpacity="0.22" />
      <rect x="264" y="190" width="132" height="7" rx="3.5" fill="#0F172A" fillOpacity="0.22" />
      <rect x="264" y="208" width="148" height="7" rx="3.5" fill="#0F172A" fillOpacity="0.22" />

      <rect x="352" y="120" width="212" height="214" rx="16" fill="#0F1B2D" />
      <rect x="376" y="144" width="60" height="22" rx="11" fill="#F59E0B" fillOpacity="0.2" />
      <text x="406" y="159" fontSize="12" fontWeight="700" fill="#F59E0B" textAnchor="middle">
        {t('Arsip')}
      </text>
      <text x="376" y="198" fontSize="22" fontWeight="700" fill="#FFFFFF">.salinin</text>
      <text x="376" y="226" fontSize="12" fill="#9FB3C8">{t('Audio, naskah, dan')}</text>
      <text x="376" y="244" fontSize="12" fill="#9FB3C8">{t('kutipan dalam 1 berkas.')}</text>
      <text x="376" y="294" fontSize="12" fill="#14B8A6">{t('Siap dibuka kembali')}</text>
    </svg>
  );
}

export function PrivacyPrismVaultSvg() {
  return (
    <div
      className="rounded-3xl p-4 sm:p-5 border border-white/15"
      style={{ background: 'linear-gradient(180deg, #16283F 0%, #112034 100%)' }}
    >
      <svg
        viewBox="0 0 560 288"
        className="w-full h-auto"
        role="img"
        aria-label={t('Ilustrasi arsitektur privasi Salinin: audio terenkripsi melewati prisma privasi menuju naskah Studio dengan penghalang log bebas isi')}
      >
        <path
          d="M90 120 C 130 34, 430 34, 470 120"
          fill="none"
          stroke="#F59E0B"
          strokeOpacity="0.38"
          strokeWidth="1.5"
          className="salinin-flow-line-rev"
        />
        <rect x="156" y="20" width="248" height="32" rx="16" fill="#0F1B2D" stroke="#F59E0B" strokeOpacity="0.55" />
        <circle cx="176" cy="36" r="4" fill="#F59E0B" />
        <text x="288" y="40" fontSize="12" fontWeight="600" fill="#FCD34D" textAnchor="middle">
          {t('Log Bebas Isi · Nol Pelatihan')}
        </text>

        <circle
          cx="280"
          cy="148"
          r="88"
          fill="none"
          stroke="#14B8A6"
          strokeOpacity="0.16"
          strokeWidth="1"
          className="salinin-ring-pulse"
        />
        <circle cx="280" cy="148" r="66" fill="none" stroke="#14B8A6" strokeOpacity="0.22" strokeWidth="1" />
        <circle cx="280" cy="148" r="48" fill="#14B8A6" fillOpacity="0.06" />

        <rect x="16" y="102" width="128" height="96" rx="18" fill="#0F1B2D" stroke="#14B8A6" strokeOpacity="0.55" strokeWidth="1.25" />
        <text x="80" y="128" fontSize="12" fontWeight="600" fill="#14B8A6" textAnchor="middle">
          {t('Perangkatmu')}
        </text>
        <rect x="46" y="144" width="6" height="16" rx="3" fill="#14B8A6" />
        <rect x="59" y="138" width="6" height="28" rx="3" fill="#14B8A6" />
        <rect x="72" y="134" width="6" height="36" rx="3" fill="#0E9F6E" />
        <rect x="85" y="140" width="6" height="24" rx="3" fill="#F59E0B" />
        <rect x="98" y="146" width="6" height="12" rx="3" fill="#F59E0B" />
        <text x="80" y="186" fontSize="12" fill="#9FB3C8" textAnchor="middle">
          {t('Berkas Audio')}
        </text>

        <path d="M144 150 C 172 150, 182 148, 212 148" fill="none" stroke="#14B8A6" strokeWidth="2.5" className="salinin-flow-line" />
        <rect x="155" y="120" width="44" height="20" rx="10" fill="#0F1B2D" stroke="#14B8A6" strokeOpacity="0.4" />
        <text x="177" y="134" fontSize="12" fontWeight="600" fill="#5EEAD4" textAnchor="middle">TLS</text>

        <polygon
          points="280,76 346,112 346,184 280,220 214,184 214,112"
          fill="#0F1B2D"
          stroke="#14B8A6"
          strokeOpacity="0.65"
          strokeWidth="1.5"
        />
        <polygon
          points="280,90 332,119 332,177 280,206 228,177 228,119"
          fill="#16283F"
          stroke="#F7F5F0"
          strokeOpacity="0.14"
        />
        <path
          d="M280 114 L306 124 V147 C306 164 294 176 280 183 C266 176 254 164 254 147 V124 Z"
          fill="#0F1B2D"
          stroke="#14B8A6"
          strokeWidth="2"
        />
        <rect x="270" y="144" width="20" height="16" rx="4" fill="#14B8A6" />
        <path d="M274 144 V138 A6 6 0 0 1 286 138 V144" fill="none" stroke="#FFFFFF" strokeWidth="2" />
        <circle cx="280" cy="152" r="2.2" fill="#0F1B2D" />
        <text x="280" y="246" fontSize="12" fontWeight="600" fill="#FFFFFF" textAnchor="middle">
          {t('Ruang Pemrosesan Privat')}
        </text>
        <text x="280" y="264" fontSize="12" fill="#9FB3C8" textAnchor="middle">
          {t('Terenkripsi selama transkripsi')}
        </text>

        <path d="M348 148 C 378 148, 388 150, 416 150" fill="none" stroke="#0E9F6E" strokeWidth="2.5" className="salinin-flow-line" />
        <rect x="357" y="120" width="48" height="20" rx="10" fill="#0F1B2D" stroke="#0E9F6E" strokeOpacity="0.45" />
        <text x="381" y="134" fontSize="12" fontWeight="600" fill="#6EE7B7" textAnchor="middle">
          {t('Teks')}
        </text>

        <rect x="416" y="96" width="128" height="108" rx="18" fill="#0F1B2D" stroke="#0E9F6E" strokeOpacity="0.6" strokeWidth="1.25" />
        <text x="480" y="122" fontSize="12" fontWeight="600" fill="#34D399" textAnchor="middle">Studio</text>
        <circle cx="440" cy="142" r="4" fill="#14B8A6" />
        <rect x="452" y="139" width="70" height="6" rx="3" fill="#FFFFFF" fillOpacity="0.72" />
        <circle cx="440" cy="158" r="4" fill="#F59E0B" />
        <rect x="452" y="155" width="56" height="6" rx="3" fill="#FFFFFF" fillOpacity="0.48" />
        <circle cx="440" cy="174" r="4" fill="#14B8A6" />
        <rect x="452" y="171" width="64" height="6" rx="3" fill="#FFFFFF" fillOpacity="0.48" />
        <text x="480" y="194" fontSize="12" fill="#9FB3C8" textAnchor="middle">
          {t('30h / Pro 90h')}
        </text>
      </svg>
    </div>
  );
}

export function PrivacyTrustRibbon() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
      <div className="rounded-xl px-3.5 py-2.5 border border-white/15 bg-[#16283F] flex items-center gap-2.5">
        <svg width="20" height="20" viewBox="0 0 24 24" className="shrink-0" aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="#14B8A6" fillOpacity="0.16" stroke="#14B8A6" strokeWidth="1.5" />
          <path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke="#5EEAD4" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
        <span className="text-xs font-medium text-white">{t('Nol pelatihan model')}</span>
      </div>
      <div className="rounded-xl px-3.5 py-2.5 border border-white/15 bg-[#16283F] flex items-center gap-2.5">
        <svg width="20" height="20" viewBox="0 0 24 24" className="shrink-0" aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="#F59E0B" fillOpacity="0.16" stroke="#F59E0B" strokeWidth="1.5" />
          <path d="M12 7.5V12l3 2" fill="none" stroke="#FCD34D" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="text-xs font-medium text-white">{t('Retensi 30 hari · Pro 90')}</span>
      </div>
      <div className="rounded-xl px-3.5 py-2.5 border border-white/15 bg-[#16283F] flex items-center gap-2.5">
        <svg width="20" height="20" viewBox="0 0 24 24" className="shrink-0" aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="#0E9F6E" fillOpacity="0.18" stroke="#0E9F6E" strokeWidth="1.5" />
          <path d="M8 12.5l2.6 2.6L16 9.5" fill="none" stroke="#6EE7B7" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="text-xs font-medium text-white">{t('Hapus permanen 1 klik')}</span>
      </div>
    </div>
  );
}

export function PrivacyGuaranteeIcon({ index }: { index: 0 | 1 | 2 }) {
  if (index === 0) {
    return (
      <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
        <rect width="44" height="44" rx="12" fill="#0F1B2D" stroke="#14B8A6" strokeOpacity="0.4" />
        <rect x="11" y="18" width="4" height="8" rx="2" fill="#14B8A6" fillOpacity="0.6" />
        <rect x="17" y="13" width="4" height="18" rx="2" fill="#14B8A6" />
        <rect x="23" y="16" width="4" height="12" rx="2" fill="#14B8A6" fillOpacity="0.8" />
        <path d="M31 14v16" stroke="#5EEAD4" strokeWidth="2" strokeLinecap="round" strokeDasharray="3 3" />
        <path d="M9 35L35 9" stroke="#F59E0B" strokeWidth="2" strokeLinecap="round" strokeOpacity="0.9" />
      </svg>
    );
  }
  if (index === 1) {
    return (
      <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
        <rect width="44" height="44" rx="12" fill="#0F1B2D" stroke="#0E9F6E" strokeOpacity="0.4" />
        <rect x="11" y="12" width="22" height="20" rx="4" fill="#16283F" stroke="#0E9F6E" strokeWidth="1.5" />
        <line x1="15" y1="18" x2="29" y2="18" stroke="#6EE7B7" strokeWidth="2" strokeLinecap="round" />
        <line x1="15" y1="23" x2="24" y2="23" stroke="#6EE7B7" strokeOpacity="0.45" strokeWidth="2" strokeLinecap="round" />
        <circle cx="29" cy="26" r="4" fill="#0E9F6E" />
        <path d="M27.3 26l1.2 1.2 2.4-2.4" fill="none" stroke="#0F1B2D" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
      <rect width="44" height="44" rx="12" fill="#0F1B2D" stroke="#F59E0B" strokeOpacity="0.4" />
      <circle cx="22" cy="22" r="10" fill="none" stroke="#F59E0B" strokeOpacity="0.3" strokeWidth="2" />
      <path d="M22 12 A10 10 0 0 1 32 22" fill="none" stroke="#FCD34D" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M22 17v5l3.5 2.5" fill="none" stroke="#FCD34D" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="31" cy="31" r="4" fill="#0F1B2D" stroke="#F59E0B" strokeWidth="1.3" />
      <path d="M29.4 29.4l3.2 3.2M32.6 29.4l-3.2 3.2" stroke="#FCD34D" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}
