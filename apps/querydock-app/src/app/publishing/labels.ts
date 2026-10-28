const en = {
  embed: 'Copy embed',
  embedCopied: 'Pinned iframe markup copied.',
  signOut: 'Sign out',
  resolve: 'Resolve save conflict',
  save: 'Save online',
  share: 'Copy pinned Share link',
  fork: 'Fork locally',
  delete: 'Delete online',
  retry: 'Retry captured save',
  retryDelete: 'Retry deletion cleanup',
  reviewLatest: 'Open latest as local copy',
  unlisted:
    'Anyone with the link can view all schema, seed, queries and parameter values. This is unlisted, not private or secret. Publish this exact snapshot?',
  deleteConfirm:
    'Revoke every online revision and finish payload cleanup? Your local draft remains.',
  title: 'Online publication',
  saving: 'Online request in progress…',
  signIn: 'Sign in to save',
  copied: 'Pinned revision link copied.',
  needsSave: 'Save the current complete snapshot before sharing.',
  pending:
    'Pending owner-bound deletion. Public access may already be revoked; cleanup and retained quota remain pending until authenticated retry returns 204.',
  source: 'Opened public immutable revision',
  unavailable: 'Public revision unavailable. Local drafts are unchanged.',
  forked: 'Created a local fork. No online write was performed.',
};
const ru: typeof en = {
  embed: 'Копировать iframe',
  embedCopied: 'Код iframe фиксированной ревизии скопирован.',
  signOut: 'Выйти из аккаунта',
  resolve: 'Разрешить конфликт ревизий',
  save: 'Сохранить онлайн',
  share: 'Копировать ссылку на ревизию',
  fork: 'Создать локальную копию',
  delete: 'Удалить онлайн',
  retry: 'Повторить сохранённый запрос',
  retryDelete: 'Повторить очистку',
  reviewLatest: 'Открыть последнюю ревизию локально',
  unlisted:
    'Любой получивший ссылку сможет увидеть схему, данные, запросы и значения параметров. Это доступ по ссылке, а не приватное или секретное хранение. Опубликовать этот снимок?',
  deleteConfirm:
    'Отозвать все онлайн-ревизии и завершить очистку данных? Локальный черновик останется.',
  title: 'Публикация онлайн',
  saving: 'Онлайн-запрос выполняется…',
  signIn: 'Войти для сохранения',
  copied: 'Ссылка на фиксированную ревизию скопирована.',
  needsSave: 'Перед публикацией ссылки сохраните весь текущий снимок.',
  pending:
    'Удаление ожидает повторного запроса владельца. Доступ по ссылке уже может быть отозван; очистка и квота остаются незавершёнными до ответа 204.',
  source: 'Открыта публичная неизменяемая ревизия',
  unavailable: 'Публичная ревизия недоступна. Локальные черновики не изменены.',
  forked: 'Создана локальная копия. Онлайн-запись не выполнялась.',
};
export const PUBLICATION_LABELS = { en, ru };
export type PublicationLabel = keyof typeof en;
