// Problems go to the browser's console only: the public site stores nothing about its visitors.
localStorage.removeItem('jt-errors');

export function logError(stage: string, message: string) {
  console.warn(`[JengTube] ${stage}: ${String(message).slice(0, 2000)}`);
}
