import type { QueryGraphErrorCode } from '@datatug/query-graph/core';

const errors: Record<'en' | 'ru', Record<QueryGraphErrorCode, string>> = {
  en: {
    'invalid-input':
      'This draft cannot be analyzed with its current source settings.',
    'input-limit': 'The source or available schema is too large to analyze.',
    'invalid-source': 'The source could not be read as supported query syntax.',
    'parser-rejected':
      'The selected parser could not analyze this syntax. Check the query or try a supported construct.',
    'unsupported-language': 'Graphs are available for SQL and TugQL queries.',
    'unsupported-dialect':
      'SQL graphs currently support SQLite and PostgreSQL. This target is unknown or unsupported.',
    'graph-limit':
      'This graph exceeds the object, scope or size limit. Try a smaller query.',
    'analysis-timeout':
      'Analysis took too long. Try a smaller query or analyze again.',
    'analysis-failed':
      'Analysis is unavailable. Your query is unchanged; you can try again.',
    cancelled: 'Analysis cancelled. Your query is unchanged.',
  },
  ru: {
    'invalid-input':
      'Этот черновик нельзя разобрать с текущими настройками источника.',
    'input-limit':
      'Текст запроса или доступная схема слишком велики для анализа.',
    'invalid-source': 'Не удалось прочитать текст как поддерживаемый запрос.',
    'parser-rejected':
      'Выбранный анализатор не поддержал этот синтаксис. Проверьте запрос или используйте поддерживаемую конструкцию.',
    'unsupported-language': 'Графы доступны для запросов SQL и TugQL.',
    'unsupported-dialect':
      'Графы SQL поддерживают SQLite и PostgreSQL. Текущий источник неизвестен или не поддерживается.',
    'graph-limit':
      'Превышен предел объектов, областей или размера графа. Попробуйте меньший запрос.',
    'analysis-timeout':
      'Анализ занял слишком много времени. Упростите запрос или повторите анализ.',
    'analysis-failed':
      'Анализ недоступен. Запрос сохранён без изменений; можно повторить попытку.',
    cancelled: 'Анализ отменён. Запрос не изменён.',
  },
};
export const QUERY_GRAPH_COPY = {
  en: {
    title: 'Query relationships',
    analyze: 'Graph',
    again: 'Analyze again',
    cancel: 'Cancel graph analysis',
    analyzing: 'Analyzing query relationships…',
    open: 'Open in CodeGrapher',
    download: 'Download graph',
    offline: 'Open offline graph viewer',
    frame: 'Query relationship graph',
    snapshot: 'Analysis snapshot',
    objects: 'objects',
    partial: 'Some references are unresolved or unsupported.',
    stale:
      'The query or source context changed. Analyze again to see its current relationships.',
    noExecution: 'Analysis does not run your query.',
    connecting: 'Opening graph view…',
    unavailable:
      'The inline graph view is unavailable. Try again, or download the structural graph and import it in CodeGrapher.',
    popupBlocked:
      'The separate view could not open. Allow popups, or download and import the graph.',
    popupClosed:
      'The separate live view disconnected. Your editor is unchanged.',
    errors: errors.en,
  },
  ru: {
    title: 'Связи в запросе',
    analyze: 'Граф',
    again: 'Повторить анализ',
    cancel: 'Отменить анализ графа',
    analyzing: 'Анализ связей в запросе…',
    open: 'Открыть в CodeGrapher',
    download: 'Скачать граф',
    offline: 'Открыть просмотрщик файла графа',
    frame: 'Граф связей запроса',
    snapshot: 'Снимок анализа',
    objects: 'объектов',
    partial: 'Некоторые ссылки не разрешены или не поддерживаются.',
    stale:
      'Запрос или контекст источника изменился. Повторите анализ для текущего запроса.',
    noExecution: 'Запрос не выполняется при анализе.',
    connecting: 'Открытие графа…',
    unavailable:
      'Не удалось открыть встроенный граф. Повторите попытку или скачайте структурный граф и импортируйте его в CodeGrapher.',
    popupBlocked:
      'Не удалось открыть отдельное окно. Разрешите всплывающие окна или скачайте и импортируйте граф.',
    popupClosed: 'Отдельное окно отключилось от запроса. Редактор не изменён.',
    errors: errors.ru,
  },
} as const;
