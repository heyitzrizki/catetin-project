/**
 * Centralized Product Identity Configuration (Rename-Ready Foundation)
 *
 * This module is the single typed source of truth for the product identity,
 * brand assets, support contacts, and production domains.
 *
 * Updated 2027-01-02: Salinin replaces the historical working brand Catetin.
 */

export interface ProductIdentityLogos {
  /** Standard lockup SVG (dark ink on light background) */
  readonly standardLockup: string;
  /** Reversed lockup SVG (white wordmark on dark background) */
  readonly reversedLockup: string;
  /** Standalone mark SVG (for narrow screens and dark-on-light contexts) */
  readonly standardMark: string;
  /** Standalone mark SVG reversed (for dark/navy backgrounds) */
  readonly reversedMark: string;
  /** SVG Favicon */
  readonly faviconSvg: string;
  /** Raster 32x32 favicon */
  readonly faviconPng32: string;
  /** Raster 48x48 favicon */
  readonly faviconPng48: string;
  /** Apple Touch Icon (180x180) */
  readonly appleTouchIcon: string;
}

export interface ProductIdentitySocialPreview {
  /** Open Graph and Twitter summary card image */
  readonly ogImage: string;
  readonly width: number;
  readonly height: number;
  readonly alt: string;
}

export interface ProductIdentity {
  /** The full product brand name (e.g. "Salinin") */
  readonly productName: string;
  /** Short brand name used for badges, mobile labels, and PWA manifest */
  readonly shortName: string;
  /** Dedicated studio or app workspace sub-brand */
  readonly studioName: string;
  /** Official product tagline in supported locales */
  readonly tagline: {
    readonly id: string;
    readonly en: string;
  };
  /** Localized concise product description */
  readonly productDescription: {
    readonly id: string;
    readonly en: string;
  };
  /** Primary working production domain */
  readonly workingDomain: string;
  /** Production origin URL (kept on current Workers host until custom domain is bound) */
  readonly productionOrigin: string;
  /** Official support and inquiries email */
  readonly supportEmail: string;
  /** Honest legal entity name or operational placeholder */
  readonly legalName: string;
  /** Canonical brand graphic assets */
  readonly logos: ProductIdentityLogos;
  /** Open Graph & social sharing configuration */
  readonly socialPreview: ProductIdentitySocialPreview;
}

/**
 * Active product identity configuration.
 * Historical working brand "Catetin" was replaced by "Salinin" on 2027-01-02.
 */
export const PRODUCT_IDENTITY: ProductIdentity = {
  productName: 'Salinin',
  shortName: 'Salinin',
  studioName: 'Salinin Studio',
  tagline: {
    id: 'Salinin rekamanmu jadi teks.',
    en: 'Turn your recordings into text.',
  },
  productDescription: {
    id: 'Salinin rekamanmu jadi teks. Transkripsikan rekaman secara privat di cloud, edit naskah, lalu ekspor ke TXT, SRT, atau Word.',
    en: 'Turn your recordings into text. Transcribe recordings privately in the cloud, edit transcripts, and export to TXT, SRT, or Word.',
  },
  workingDomain: 'salinin.id',
  productionOrigin: 'https://catetin-project.anwars-rizki.workers.dev',
  supportEmail: 'halo@salinin.id',
  legalName: 'Salinin',
  logos: {
    standardLockup: '/brand/salinin-lockup.svg',
    reversedLockup: '/brand/salinin-lockup-reversed.svg',
    standardMark: '/brand/salinin-mark.svg',
    reversedMark: '/brand/salinin-mark-reversed.svg',
    faviconSvg: '/brand/salinin-favicon.svg',
    faviconPng32: '/icons/favicon-32.png',
    faviconPng48: '/icons/favicon-48.png',
    appleTouchIcon: '/icons/apple-touch-icon.png',
  },
  socialPreview: {
    ogImage: '/brand/salinin-og-1200x630.png',
    width: 1200,
    height: 630,
    alt: 'Salinin: Salinin rekamanmu jadi teks.',
  },
};

/**
 * Helper to format document title consistently across views.
 * Examples:
 *   formatDocumentTitle("Pusat Akun") -> "Pusat Akun · Salinin"
 *   formatDocumentTitle("Dashboard", { isStudio: true }) -> "Dashboard · Salinin Studio"
 *   formatDocumentTitle() -> "Salinin · Salinin rekamanmu jadi teks."
 */
export function formatDocumentTitle(
  subTitle?: string,
  options?: { isStudio?: boolean; defaultTagline?: string }
): string {
  const brand = options?.isStudio ? PRODUCT_IDENTITY.studioName : PRODUCT_IDENTITY.productName;
  if (!subTitle || !subTitle.trim()) {
    const tagline = options?.defaultTagline || PRODUCT_IDENTITY.tagline.id;
    return `${PRODUCT_IDENTITY.productName} · ${tagline}`;
  }
  return `${subTitle.trim()} · ${brand}`;
}
