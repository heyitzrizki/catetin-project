export type StudioShortcutAction =
  | 'toggle-play'
  | 'skip-back'
  | 'skip-forward'
  | 'prev-segment'
  | 'next-segment'
  | 'undo'
  | 'redo'
  | 'open-find'
  | 'open-replace';

export function isEditableDomTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
    closest?: (selector: string) => unknown;
  };
  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  if (el.getAttribute?.('contenteditable') === 'true') return true;
  if (typeof el.closest === 'function') {
    if (el.closest('[contenteditable="true"], input, textarea, select, [role="textbox"]')) {
      return true;
    }
  }
  return false;
}

export function resolveStudioShortcut(
  event: {
    key: string;
    code?: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
  },
  context: {
    isEditableTarget: boolean;
    hasOpenModal: boolean;
  }
): StudioShortcutAction | null {
  if (context.hasOpenModal) return null;

  const key = event.key.toLowerCase();
  const primaryMod = event.ctrlKey || event.metaKey;

  if (primaryMod && !event.altKey) {
    if (key === 'f' && !event.shiftKey) return 'open-find';
    if (key === 'h' && !event.shiftKey) return 'open-replace';
    if (!context.isEditableTarget) {
      if (key === 'z' && event.shiftKey) return 'redo';
      if (key === 'z' && !event.shiftKey) return 'undo';
      if (key === 'y' && event.ctrlKey && !event.metaKey && !event.shiftKey) return 'redo';
    }
    return null;
  }

  if (event.altKey && !primaryMod) {
    if (event.key === ' ' || event.code === 'Space') return 'toggle-play';
    if (event.key === 'ArrowLeft') return 'skip-back';
    if (event.key === 'ArrowRight') return 'skip-forward';
    if (event.key === 'ArrowUp') return 'prev-segment';
    if (event.key === 'ArrowDown') return 'next-segment';
    return null;
  }

  if (!primaryMod && !event.altKey && !event.shiftKey && !context.isEditableTarget) {
    if (event.key === ' ' || event.code === 'Space') return 'toggle-play';
  }

  return null;
}
