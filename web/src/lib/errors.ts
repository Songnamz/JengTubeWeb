export interface ErrorEntry {
  at: number;
  stage: string;
  message: string;
  url?: string;
}
const KEY = 'jt-errors';

export function logError(stage: string, message: string) {
  try {
    const list: ErrorEntry[] = JSON.parse(localStorage.getItem(KEY) || '[]');
    list.unshift({ at: Date.now(), stage, message: String(message).slice(0, 2000), url: location.pathname + location.search });
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, 100)));
  } catch {
    /* storage full */
  }
}
export const readErrors = (): ErrorEntry[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]');
  } catch {
    return [];
  }
};
export const clearErrors = () => localStorage.removeItem(KEY);
