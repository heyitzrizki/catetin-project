import { useEffect, useSyncExternalStore } from 'react';
import messages from './messages.json';
import extraMessages from './messages-extra.json';
export type Language = 'id' | 'en';
const storageKey = 'catetin-language';
let language: Language = 'id';
try { if (localStorage.getItem(storageKey) === 'en') language = 'en'; } catch { /* Storage can be unavailable. */ }
const listeners = new Set<() => void>();
const aliases = new Map<string, string>();
const catalog = { ...messages, ...extraMessages };
for (const [key, value] of Object.entries(catalog)) { aliases.set(key, key); aliases.set(value.id, key); aliases.set(value.en, key); }
export function t(key: string, values?: Record<string, string | number>): string {
 const canonical = Object.prototype.hasOwnProperty.call(catalog, key) ? key : aliases.get(key) ?? key;
 const entry = (catalog as Record<string, {id: string; en: string}>)[canonical];
 const text = entry?.[language] ?? key;
 return text.replace(/\{(\w+)\}/g, (match, name) => values?.[name] == null ? match : String(values[name]));
}
export function setLanguage(next: Language) {
 if (next === language) return;
 language = next;
 try { localStorage.setItem(storageKey, next); } catch { /* Keep the session preference. */ }
 listeners.forEach(listener => listener());
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function useLanguage() {
 const current = useSyncExternalStore(subscribe, () => language, () => 'id' as Language);
 useEffect(() => {
  document.documentElement.lang = current;
  const description = document.querySelector('meta[name="description"]');
  description?.setAttribute('content', current === 'en' ? 'Transcribe, edit, and export conversations. Free on-device local mode works without an account; cloud transcription with speaker diarization is coming soon.' : 'Transkripsikan, sunting, dan ekspor naskah percakapan. Mode lokal gratis bekerja di browser tanpa akun; transkripsi cloud dengan pemisahan pembicara segera hadir.');
 }, [current]);
 return current;
}
if (typeof window !== 'undefined') window.addEventListener('storage', event => {
 if (event.key === storageKey) { language = event.newValue === 'en' ? 'en' : 'id'; listeners.forEach(listener => listener()); }
});
