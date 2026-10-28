/** Localized server documents share the reviewed Angular build and exact CSP hashes. */
export function localizedDocument(html, locale, kind = 'home', engine = '') {
  const ru = locale === 'ru';
  const path = `/${locale}/${kind === 'examples' ? 'examples/' : kind === 'engine' ? `sql/${engine}/run/` : ''}`;
  const opposite = path.replace(`/${locale}/`, `/${ru ? 'en' : 'ru'}/`);
  const title =
    kind === 'examples'
      ? ru
        ? 'Примеры SQL — QueryDock'
        : 'SQL examples — QueryDock'
      : kind === 'engine'
        ? `${engine === 'postgres' ? 'PostgreSQL' : engine === 'sqlite' ? 'SQLite' : 'DuckDB'} — QueryDock`
        : ru
          ? 'QueryDock — ваша гавань для SQL'
          : 'QueryDock — your harbour for SQL';
  const description = ru
    ? 'Создавайте схему, добавляйте данные и запускайте SQL в браузере. PostgreSQL, SQLite и DuckDB. Без регистрации.'
    : 'Build a schema, add data and run SQL in your browser with PostgreSQL, SQLite and DuckDB. No sign-up required.';
  const intro =
    kind === 'examples'
      ? ru
        ? 'Полные примеры SQL с вымышленными данными.'
        : 'Complete SQL examples with fictional data.'
      : ru
        ? 'Место для вашего следующего запроса.'
        : 'Give your next query a place to dock.';
  return html
    .replace(/<html\b[^>]*>/i, `<html lang="${locale}">`)
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${title}</title>`)
    .replace(/<meta\b[^>]*name=["']description["'][^>]*>/gi, '')
    .replace(/<link\b[^>]*rel=["'](?:canonical|alternate)["'][^>]*>/gi, '')
    .replace(
      '</head>',
      `<meta name="description" content="${description}"><link rel="canonical" href="https://querydock.run${path}"><link rel="alternate" hreflang="${locale}" href="https://querydock.run${path}"><link rel="alternate" hreflang="${ru ? 'en' : 'ru'}" href="https://querydock.run${opposite}"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:url" content="https://querydock.run${path}"><meta property="og:type" content="website"></head>`,
    )
    .replace(
      /<querydock-root>[\s\S]*?<\/querydock-root>/i,
      `<querydock-root><main><h1>${title}</h1><p>${intro}</p><p>${description}</p><a href="/${locale}/examples/">${ru ? 'Смотреть примеры' : 'See examples'}</a></main></querydock-root><noscript><p>${ru ? 'Для редактора нужен JavaScript. Ваши локальные черновики сохраняются в этом браузере.' : 'The editor requires JavaScript. Your local drafts stay in this browser.'}</p><a href="/${locale}/sql/sqlite/">${ru ? 'Руководство по SQL' : 'SQL guide'}</a> · <a href="/${locale}/privacy/">${ru ? 'Конфиденциальность' : 'Privacy'}</a></noscript>`,
    );
}
