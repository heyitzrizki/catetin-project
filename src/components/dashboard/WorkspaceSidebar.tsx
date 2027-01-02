import React, { useEffect, useRef } from 'react';
import {
  AudioLines,
  Check,
  Database,
  Download,
  Folder,
  HardDrive,
  Home,
  PanelLeftClose,
  PanelLeftOpen,
  Quote,
  Tags,
  UploadCloud,
  UserRound,
  X,
} from 'lucide-react';
import { t } from '@/lib/i18n';
import { PRODUCT_IDENTITY } from '@/config/product-identity';
import type { StorageEstimateInfo, StoragePersistenceStatus } from '@/features/workspace/storage-adapter';

export type WorkspaceSectionId = 'workspace' | 'projects' | 'recordings' | 'quotes' | 'folders-tags' | 'storage';
export type WorkspaceSidebarSection = WorkspaceSectionId;

export interface WorkspaceSidebarProps {
  activeSection?: WorkspaceSectionId;
  onSelectSection?: (section: WorkspaceSectionId) => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
  storageEstimate?: StorageEstimateInfo;
  persistenceStatus?: StoragePersistenceStatus;
  onOpenAccount?: () => void;
  onOpenStorage?: () => void;
  onExportWorkspace?: () => void;
  onImportBackup?: () => void;
}

export const WorkspaceSidebar: React.FC<WorkspaceSidebarProps> = ({
  activeSection = 'workspace',
  onSelectSection,
  collapsed = false,
  onToggleCollapse,
  mobileOpen = false,
  onMobileClose,
  storageEstimate,
  onOpenAccount,
  onOpenStorage,
  onExportWorkspace,
  onImportBackup,
}) => {
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const previousActiveElementRef = useRef<HTMLElement | null>(null);

  const navItems: Array<{
    id: WorkspaceSectionId;
    label: string;
    icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
  }> = [
    { id: 'workspace', label: t('Workspace'), icon: Home },
    { id: 'projects', label: t('Projects'), icon: Folder },
    { id: 'recordings', label: t('Rekaman'), icon: AudioLines },
    { id: 'quotes', label: t('Kutipan'), icon: Quote },
    { id: 'folders-tags', label: t('Folder & tag'), icon: Tags },
    { id: 'storage', label: t('Penyimpanan'), icon: Database },
  ];

  // Focus management, focus trap & Escape key handler for mobile drawer
  useEffect(() => {
    if (!mobileOpen) return;

    previousActiveElementRef.current =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;

    const timer = setTimeout(() => {
      closeBtnRef.current?.focus();
    }, 50);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onMobileClose?.();
        return;
      }

      if (e.key === 'Tab' && drawerRef.current) {
        const focusable = drawerRef.current.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', handleKeyDown);
      if (previousActiveElementRef.current && typeof previousActiveElementRef.current.focus === 'function') {
        previousActiveElementRef.current.focus();
      }
    };
  }, [mobileOpen, onMobileClose]);

  const handleSelect = (id: WorkspaceSectionId) => {
    onSelectSection?.(id);
    if (mobileOpen && onMobileClose) {
      onMobileClose();
    }
  };

  const handleAccountClick = () => {
    if (onOpenAccount) {
      onOpenAccount();
    } else if (typeof window !== 'undefined') {
      window.location.hash = 'account';
    }
    if (mobileOpen && onMobileClose) {
      onMobileClose();
    }
  };

  const handleStorageClick = () => {
    if (onOpenStorage) {
      onOpenStorage();
    } else if (onSelectSection) {
      onSelectSection('storage');
    }
    if (mobileOpen && onMobileClose) {
      onMobileClose();
    }
  };

  // Only compute real metrics; no fabricated percentages or numbers
  const hasRealStorageMetrics =
    Boolean(storageEstimate?.supported) &&
    typeof storageEstimate?.usagePercent === 'number' &&
    storageEstimate.usageFormatted !== '-' &&
    storageEstimate.quotaFormatted !== '-';

  const usagePercent = hasRealStorageMetrics
    ? Math.max(2, Math.min(100, storageEstimate!.usagePercent!))
    : null;

  const usageSubtext = hasRealStorageMetrics
    ? `${storageEstimate!.usageFormatted} ${t('dari')} ${storageEstimate!.quotaFormatted}`
    : t('Tersimpan di browser perangkat ini');

  const renderSidebarContent = (isDrawer = false) => {
    const isCompact = !isDrawer && collapsed;
    return (
      <div className="workspace-sidebar-inner flex flex-col justify-between h-full max-h-[100dvh] overflow-y-auto bg-[#FAFAFA] text-[#0F172A] select-none">
        <div>
          {/* Brand Header (aligned to 65px top .site-header hairline) */}
          <div
            className={`workspace-sidebar-brand h-[65px] shrink-0 px-4 border-b border-[#E4E4E7] flex items-center ${
              isCompact ? 'justify-center px-2' : 'justify-between'
            } gap-2`}
          >
            <button
              type="button"
              onClick={() => handleSelect('workspace')}
              aria-label={PRODUCT_IDENTITY.productName}
              className="flex items-center min-w-0 rounded-lg py-1 focus-visible:outline-2 focus-visible:outline-[#0D9488]"
            >
              <img
                src={PRODUCT_IDENTITY.logos.standardLockup}
                alt=""
                aria-hidden="true"
                width={108}
                height={34}
                className={`h-[30px] w-auto select-none ${isCompact ? 'hidden' : 'block'}`}
                draggable={false}
              />
              <img
                src={PRODUCT_IDENTITY.logos.standardMark}
                alt=""
                aria-hidden="true"
                width={28}
                height={28}
                className={`h-7 w-7 select-none ${isCompact ? 'block' : 'hidden'}`}
                draggable={false}
              />
              <span className="sr-only">{PRODUCT_IDENTITY.productName}</span>
            </button>

            {isDrawer && onMobileClose ? (
              <button
                ref={closeBtnRef}
                type="button"
                data-testid="workspace-drawer-close"
                onClick={onMobileClose}
                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-full text-[#475569] hover:bg-[#F4F4F5] hover:text-[#0F172A] focus-visible:outline-2 focus-visible:outline-[#0D9488]"
                aria-label={t('Tutup navigasi')}
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            ) : !isCompact && onToggleCollapse ? (
              <button
                type="button"
                data-testid="workspace-sidebar-collapse-toggle"
                onClick={onToggleCollapse}
                className="hidden md:inline-flex items-center justify-center min-h-[36px] min-w-[36px] rounded-lg text-[#64748B] hover:bg-[#F4F4F5] hover:text-[#0F172A] focus-visible:outline-2 focus-visible:outline-[#0D9488]"
                aria-label={t('Padatkan navigasi')}
                title={t('Padatkan navigasi')}
              >
                <PanelLeftClose className="size-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          {isCompact && onToggleCollapse && (
            <div className="px-2 pt-2.5 flex justify-center">
              <button
                type="button"
                data-testid="workspace-sidebar-collapse-toggle"
                onClick={onToggleCollapse}
                className="hidden md:inline-flex items-center justify-center min-h-[40px] min-w-[40px] rounded-lg text-[#64748B] hover:bg-[#F4F4F5] hover:text-[#0F172A] focus-visible:outline-2 focus-visible:outline-[#0D9488]"
                aria-label={t('Perluas navigasi')}
                title={t('Perluas navigasi')}
              >
                <PanelLeftOpen className="size-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Primary Navigation: Workspace, Projects, Rekaman, Kutipan, Folder & tag, Penyimpanan */}
          <nav aria-label={t('Navigasi workspace')} className="p-3 space-y-1">
            {navItems.map(item => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-nav-id={item.id}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => handleSelect(item.id)}
                  title={isCompact ? item.label : undefined}
                  className={`w-full min-h-[44px] flex items-center ${
                    isCompact ? 'justify-center px-2' : 'justify-start px-3 gap-3'
                  } rounded-xl text-[14px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[#0D9488] ${
                    isActive
                      ? 'bg-white text-[#0F1B2D] border border-[#E4E4E7] font-semibold shadow-2xs'
                      : 'text-[#475569] border border-transparent hover:bg-[#F4F4F5] hover:text-[#0F172A]'
                  }`}
                >
                  <Icon
                    className={`size-[18px] shrink-0 ${isActive ? 'text-[#0D9488]' : 'text-[#64748B]'}`}
                    aria-hidden="true"
                  />
                  {!isCompact && <span className="truncate">{item.label}</span>}
                  {isActive && !isCompact && (
                    <span className="ml-auto size-1.5 rounded-full bg-[#0D9488] shrink-0" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Utility: Account, Storage Status, Backup */}
        <div className="p-3 border-t border-[#E4E4E7] bg-[#FAFAFA] space-y-2.5">
          <button
            type="button"
            data-nav-id="account"
            onClick={handleAccountClick}
            title={isCompact ? t('Account') : undefined}
            className={`w-full min-h-[44px] flex items-center ${
              isCompact ? 'justify-center px-2' : 'justify-start px-3 gap-3'
            } rounded-xl text-[14px] font-medium text-[#475569] border border-transparent hover:bg-[#F4F4F5] hover:text-[#0F172A] transition-colors focus-visible:outline-2 focus-visible:outline-[#0D9488]`}
          >
            <UserRound className="size-[18px] shrink-0 text-[#64748B]" aria-hidden="true" />
            {!isCompact && <span className="truncate">{t('Account')}</span>}
          </button>

          {isCompact ? (
            <div className="space-y-1.5">
              <button
                type="button"
                data-testid="sidebar-storage-status"
                onClick={handleStorageClick}
                className="w-full min-h-[44px] rounded-xl bg-white border border-[#E4E4E7] hover:bg-[#F4F4F5] flex items-center justify-center text-[#0F766E] transition-colors focus-visible:outline-2 focus-visible:outline-[#0D9488]"
                title={t('Penyimpanan browser')}
              >
                <HardDrive className="size-[18px]" aria-hidden="true" />
              </button>
              <button
                type="button"
                data-testid="sidebar-backup-status"
                onClick={handleStorageClick}
                className="w-full min-h-[44px] rounded-xl bg-white border border-[#E4E4E7] hover:bg-[#F4F4F5] flex items-center justify-center text-[#0F766E] transition-colors focus-visible:outline-2 focus-visible:outline-[#0D9488]"
                title={t('Backup siap')}
              >
                <Check className="size-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="rounded-xl bg-white border border-[#E4E4E7] overflow-hidden divide-y divide-[#F4F4F5]">
              <button
                type="button"
                data-testid="sidebar-storage-status"
                onClick={handleStorageClick}
                className="w-full text-left p-3 hover:bg-[#FAFAFA] transition-colors min-h-[44px] focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#0D9488]"
                title={t('Penyimpanan browser')}
              >
                <div className="space-y-2">
                  <div className="flex items-start gap-2.5">
                    <HardDrive className="size-4 text-[#0F766E] shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <span className="block text-[12px] font-semibold text-[#0F172A] leading-snug">
                        {t('Penyimpanan browser')}
                      </span>
                      <span className="block text-[12px] text-[#64748B] tabular-nums mt-0.5">
                        {usageSubtext}
                      </span>
                    </div>
                  </div>
                  {usagePercent !== null && (
                    <div className="w-full h-1.5 rounded-full bg-[#F4F4F5] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#0D9488]"
                        style={{ width: `${usagePercent}%` }}
                      />
                    </div>
                  )}
                </div>
              </button>

              <button
                type="button"
                data-testid="sidebar-backup-status"
                onClick={handleStorageClick}
                className="w-full text-left px-3 py-2.5 hover:bg-[#FAFAFA] transition-colors min-h-[44px] focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#0D9488]"
                title={t('Backup siap')}
              >
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-[#F0FDFA] text-[#0F766E] inline-flex items-center justify-center shrink-0">
                    <Check className="size-3" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <span className="block text-[12px] font-semibold text-[#0F766E] leading-tight">
                      {t('Backup siap')}
                    </span>
                    <span className="block text-[12px] text-[#64748B] leading-tight">
                      {t('Arsip .salinin')}
                    </span>
                  </div>
                </div>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop / Tablet Persistent Rail: 240px desktop, 72px collapsed */}
      <aside
        data-testid="workspace-sidebar"
        data-sidebar-collapsed={collapsed ? 'true' : 'false'}
        aria-label={t('Sidebar workspace')}
        className={`workspace-sidebar-rail hidden md:block shrink-0 bg-[#FAFAFA] border-r border-[#E4E4E7] transition-[width] duration-200 ${
          collapsed ? 'w-[72px]' : 'w-[240px]'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label={t('Navigasi workspace')}
        >
          <div
            className="fixed inset-0 bg-[#0F172A]/35 backdrop-blur-xs"
            onClick={onMobileClose}
            aria-hidden="true"
          />
          <div ref={drawerRef} className="relative z-10 w-[264px] max-w-[85vw] h-full bg-[#FAFAFA] border-r border-[#E4E4E7] shadow-xl">
            {renderSidebarContent(true)}
          </div>
        </div>
      )}
    </>
  );
};
