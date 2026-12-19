import { useCallback } from 'react';
import { useSettings } from './store';
import thIos from '../th-ios.json';
import thWeb from '../th-web.json';

// Strings are written in English in the code; Thai comes from the iOS app's table plus the
// web's own. "%@" is a placeholder, filled in order.
const TH: Record<string, string> = { ...(thIos as Record<string, string>), ...(thWeb as Record<string, string>) };

function fill(s: string, args: (string | number)[]): string {
  let i = 0;
  return s.replace(/%@/g, () => String(args[i++] ?? ''));
}

export function tr(key: string, ...args: (string | number)[]): string {
  const lang = useSettings.getState().language;
  return fill(lang === 'th' ? TH[key] ?? key : key, args);
}

/** A stable translate function: it only changes when the language does, so it is safe in effect deps. */
export function useT() {
  const lang = useSettings((s) => s.language);
  return useCallback((key: string, ...args: (string | number)[]) => fill(lang === 'th' ? TH[key] ?? key : key, args), [lang]);
}
