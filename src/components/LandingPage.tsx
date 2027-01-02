import { t, useLanguage } from '@/lib/i18n';
import { useState, useRef } from 'react';
import { LazyMotion, domAnimation, m, useReducedMotion } from 'motion/react';
import { ArrowRight, Headphones, Download, PencilLine, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { recordings } from '@/lib/transcript';
import { ComparisonSection } from '@/components/landing/ComparisonSection';
import { ClosingCTA } from '@/components/landing/ClosingCTA';
import { useLandingMotion } from '@/hooks/use-scroll-reveal';

interface LandingPageProps { onOpenStudio: (sampleId?: string) => void; onOpenRecording: () => void; cloudEnabled?: boolean; }
export const questions = [
 ['Apakah Salinin mengambil, membaca, atau melatih AI dari rekaman saya?', 'Tidak. Audio hanya dikirim ke server pemrosesan audio terenkripsi untuk menghasilkan transkripmu. Salinin tidak membaca isi percakapan, tidak menjual data, tidak membagikannya untuk iklan, dan tidak melatih model AI kami dari rekaman atau naskahmu.'],
 ['Bagaimana Salinin menjaga privasi data saya di cloud?', 'Sistem Salinin dirancang dengan log dan analitik bebas konten: isi transkrip, judul rekaman, nama berkas, pembicara, dan kata kunci pencarian tidak pernah dicatat. Audio hanya disimpan sementara selama masa retensi (30 hari bawaan, 90 hari untuk Pro) agar kamu bisa memutar ulang dan mengedit naskah.'],
 ['Bisakah saya menghapus rekaman dan transkrip cloud saya kapan saja?', 'Ya. Permintaan hapus akan menghapus audio dan transkrip dari server Salinin secara permanen serta meminta pembersihan artefak pada server pemrosesan audio terenkripsi. Jika tidak dihapus manual, data cloud otomatis kedaluwarsa setelah 30 hari (90 hari untuk Pro).'],
 ['Apakah transkripsi cloud otomatis sudah dibuka sekarang?', 'Jalur unggah dan transkripsi cloud dengan pemisahan pembicara otomatis sedang dalam tahap penyelesaian akhir. Hari ini kamu sudah bisa mencoba editor naskah, pengeditan pembicara, dan ekspor di Studio menggunakan contoh interaktif maupun rekaman yang kamu buka sendiri.'],
 ['Bagaimana aturan Pratinjau Gratis 3 Menit?', 'Saat jalur cloud dibuka, setiap akun mendapat 1x pratinjau gratis untuk 3 menit pertama dari satu rekaman (dengan batas wajar per perangkat dan jaringan). Label pembicara langsung terlihat dan menit pertama terbaca penuh, sedangkan menit 2 dan 3 serta fitur ekspor terbuka setelah top-up Coba Rp10.000.'],
 ['Format apa saja yang bisa saya ekspor?', 'Teks polos (.txt), subtitle bertimestamp (.srt), dokumen kompatibel Word (.doc), serta cadangan ruang kerja (.salinin; juga mendukung impor arsip lama .catetin). Format .doc ini bukan berkas .docx.'],
];
const stages = [
 {title:'Dengarkan rekaman',body:'Buka rekaman, cari bagian yang ingin didengar, lalu atur kecepatan pemutaran. Setiap kalimat terhubung langsung ke stempel waktu audionya.',label:'01 / DENGARKAN',headline:'Dengarkan tanpa kehilangan konteks.',image:'/illustrations/workflow-stage-1.jpg',caption:'Dengarkan ulang dengan kecepatan yang nyaman.'},
 {title:'Sunting naskah',body:'Sunting kalimat langsung di editor, ubah nama pembicara sekaligus di seluruh naskah, dan temukan bagian tertentu dengan pencarian cepat.',label:'02 / SUNTING',headline:'Rapikan percakapannya.',image:'/illustrations/workflow-stage-2.jpg',caption:'Sunting langsung di naskah.'},
 {title:'Ekspor hasilnya',body:'Salin naskah atau unduh sebagai TXT, SRT bertimestamp, dokumen Word (.doc), atau arsip .salinin. Kamu memegang penuh kendali atas hasil akhirmu.',label:'03 / EKSPOR',headline:'Gunakan hasilnya sesuai kebutuhan.',image:'/illustrations/workflow-stage-3.jpg',caption:'Pilih format saat mengekspor di Studio.'},
];
export function LandingPage({onOpenStudio,onOpenRecording,cloudEnabled=false}:LandingPageProps) {
 useLanguage();
 const mainRef = useRef<HTMLElement | null>(null);
 useLandingMotion(mainRef);

 const reduceMotion=useReducedMotion();
 const entrance={initial:{opacity:reduceMotion?1:0,y:reduceMotion?0:14},animate:{opacity:1,y:0},transition:{duration:reduceMotion?0:0.4}};
 const [stage,setStage]=useState(0);
 const [sample,setSample]=useState(recordings[0].id);
 const example=recordings.find(r=>r.id===sample)!;
 return <LazyMotion features={domAnimation}><main ref={mainRef} id="main-content" className="lp" tabIndex={-1}>
  <section className="lp-hero lp-hero-fullbleed" aria-labelledby="hero-title">
   <div className="lp-hero-inner">
    <div className="lp-hero-copy">
     <p className="eyebrow">{t("Salinin rekamanmu jadi teks.")}</p>
     <h1 id="hero-title">{t("Ubah rekaman panjang menjadi transkrip yang siap diedit.")}</h1>
     <p className="lp-fine">{cloudEnabled ? t("Dengarkan rekamannya. Rapikan naskahnya. Transkripsi cloud dengan pemisahan pembicara otomatis, dirancang tanpa membaca, menjual, atau melatih AI dari rekamanmu.") : t("Dengarkan rekamannya. Rapikan naskahnya. Transkripsi cloud dengan pemisahan pembicara otomatis sedang dalam tahap penyelesaian akhir; coba editor dan contoh naskah di Studio sekarang.")}</p>
     <div className="lp-actions">{cloudEnabled ? <><Button size="lg" onClick={onOpenRecording}>{t("Transkripsikan rekaman")}</Button><Button size="lg" variant="outline" onClick={()=>onOpenStudio(recordings[0].id)}>{t("Lihat demo Studio")}</Button></> : <><Button size="lg" onClick={()=>onOpenStudio(recordings[0].id)}>{t("Coba Studio")}</Button><Button size="lg" variant="outline" onClick={onOpenRecording}>{t("Buka rekaman")}</Button></>}</div>
    </div>
    <figure className="hero-notebook-image">
     <button type="button" onClick={()=>onOpenStudio(recordings[0].id)} aria-label={t("Buka contoh naskah di Studio Salinin")}>
      <img src="/illustrations/hero-centered-niche-transparent.png" alt={t("Mockup ilustratif Salinin di laptop, menampilkan contoh naskah percakapan")} width="1812" height="868" fetchPriority="high" decoding="async"/>
     </button>
     <figcaption className="sr-only">{t("Pratinjau ilustratif editor Salinin. Coba fitur yang tersedia di Studio.")}</figcaption>
    </figure>
   </div>
  </section>
  <section className="lp-workflow scroll-reveal" id="cara-kerja"><div className="page-container lp-split">
   <m.div key={stage} {...entrance} className="lp-stage-visual" aria-live="polite">
    <div className="lp-stage-chrome">
     <span className="lp-ui-heading">{t(stages[stage].label)}</span>
     <span className="lp-stage-pill" aria-hidden="true">0{stage+1} / 03</span>
    </div>
    <figure className="lp-stage-artwork">
     <img src={stages[stage].image} alt={t(stages[stage].title)} width="1200" height="800" loading="lazy" decoding="async"/>
    </figure>
    <div className="lp-art-caption">
     {stage===0?<Headphones size={17}/>:stage===1?<PencilLine size={17}/>:<Download size={17}/>}
     <span>{t(stages[stage].caption)}</span>
    </div>
   </m.div>
   <div className="lp-stage-copy"><p className="eyebrow">{t("DARI REKAMAN KE NASKAH")}</p><h2>{t(stages[stage].headline)}</h2><div className="lp-stage-list">{stages.map((s,i)=><div key={t(s.title)} className={stage===i?"is-open":""}><button aria-expanded={stage===i} aria-controls={`stage-${i}`} onClick={()=>setStage(i)}><span>0{i+1}</span>{t(s.title)}<ChevronRight size={17}/></button><p id={`stage-${i}`} hidden={stage!==i}>{t(s.body)}</p></div>)}</div><button className="lp-light-link" onClick={()=>onOpenStudio()}>{t("Coba di Studio")} <ArrowRight size={16}/></button></div>
  </div></section>
  <section className="lp-trust scroll-reveal" id="privasi"><div className="page-container"><div className="lp-trust-heading"><div><p className="eyebrow">{t("JAMINAN PRIVASI SALININ")}</p><h2>{t("Diproses di cloud,")}<br/>{t("datamu tetap milikmu.")}</h2><p className="lp-section-intro">{t("Kami membangun Salinin agar kamu mendapat kecepatan dan akurasi cloud tanpa harus merelakan privasi rekamanmu.")}</p></div><figure className="lp-privacy-illustration" aria-hidden="true"><img src="/illustrations/trust-shield.svg" alt="" width="720" height="520" loading="lazy" decoding="async"/></figure></div><div className="lp-trust-grid">
   <article><span className="lp-trust-index">01</span><h3>{t("Tidak diambil, dijual, atau melatih AI Salinin")}</h3><p>{t("Audio diproses secara otomatis di server pemrosesan audio terenkripsi khusus untuk menghasilkan transkripmu. Salinin tidak membaca isi percakapanmu, tidak menjual datamu, dan tidak melatih model AI Salinin dari rekamanmu.")}</p></article>
   <article><span className="lp-trust-index">02</span><h3>{t("Log & analitik tanpa isi percakapan")}</h3><p>{t("Sistem Salinin secara teknis tidak mencatat teks transkrip, judul rekaman, nama berkas, nama pembicara, maupun kata kunci pencarian ke dalam log server ataupun analitik.")}</p></article>
   <article><span className="lp-trust-index">03</span><h3>{t("Kedaluwarsa otomatis & hapus permanen")}</h3><p>{t("Audio cloud hanya disimpan sementara sesuai masa retensi (30 hari bawaan, 90 hari untuk Pro) agar kamu sempat mengedit, dan bisa kamu hapus permanen kapan saja dengan satu klik.")}</p></article>
  </div><p className="lp-trust-note">{t("Kami tidak mengklaim sertifikasi keamanan yang belum kami miliki. Setiap batas privasi dan retensi di atas ditulis transparan agar kamu tahu persis bagaimana datamu ditangani.")}</p></div></section>
  <ComparisonSection />

<section className="lp-examples page-container scroll-reveal" id="contoh"><div className="lp-section-head"><div><p className="eyebrow">{t("COBA DENGAN CONTOH")}</p><h2>{t("Coba dengan berbagai")}<br/>{t("jenis percakapan.")}</h2></div><div className="example-choices" role="group" aria-label={t("Jenis contoh")}>{recordings.map(r=><button key={r.id} aria-pressed={sample===r.id} onClick={()=>setSample(r.id)}>{t(r.category)}</button>)}</div></div><p className="sample-language-note">{t("Sample language note")}</p><m.div key={sample} {...entrance} className="lp-example-paper" aria-live="polite"><header><span className="sample-label">{t("Contoh")}</span><h3>{t(example.title)}</h3><Button variant="outline" onClick={()=>onOpenStudio(sample)}>{t("Buka contoh di Studio")}</Button></header>{example.segments.slice(0,3).map(s=><div lang="id" className="lp-example-line" key={s.id}><time>{s.time}</time><b>{s.speaker}</b><p>{s.text}</p></div>)}</m.div></section>
  <section className="faq-section page-container scroll-reveal" id="pertanyaan"><div className="section-heading"><p className="eyebrow">{t("PERTANYAAN UMUM")}</p><h2>{t("Sebelum mulai.")}</h2><p>{t("Jawaban singkat tentang fitur, privasi, dan penyimpanan.")}</p></div><Accordion type="single" collapsible className="faq-list">{questions.map(([q,a],i)=><AccordionItem key={t(q)} value={`q-${i}`}><AccordionTrigger>{t(q)}</AccordionTrigger><AccordionContent>{t(a)}</AccordionContent></AccordionItem>)}</Accordion></section>
  <ClosingCTA recording={example} onOpenStudio={onOpenStudio} />
 </main></LazyMotion>;
}
