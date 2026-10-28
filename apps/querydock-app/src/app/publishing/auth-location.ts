/** Firebase includes the current full URL in popup navigation. Never forward a pending handoff. */
export function assertSafeAuthLocation(
  language: string,
  location: Pick<Location, 'search' | 'hash'> = window.location,
): void {
  if (!location.search && !location.hash) return;
  throw new Error(
    language === 'ru'
      ? 'Вход приостановлен: адрес содержит параметры или фрагмент. Сохраните исходную ссылку и скачайте JSON для восстановления локальных изменений. Завершите восстановление и сохранение черновика перед входом из чистого адреса /sql/. Ссылка и редакторы не изменены.'
      : 'Sign-in paused: this URL contains a query or fragment. Keep the original link and download recovery JSON for local edits. Finish restoring and saving the draft before signing in from a clean /sql/ address. The link and editors are unchanged.',
  );
}
