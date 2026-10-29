/** Localized server documents share the reviewed Angular build and exact CSP hashes. */
export function localizedDocument(html, locale, kind = 'home', engine = '') {
  const ru = locale === 'ru';
  const path = `/${locale}/${kind === 'examples' ? 'examples/' : kind === 'engine' ? `sql/${engine}/run/` : ''}`;
  const opposite = path.replace(`/${locale}/`, `/${ru ? 'en' : 'ru'}/`);
  const engineName =
    engine === 'postgres' ? 'PostgreSQL' : engine === 'sqlite' ? 'SQLite' : 'DuckDB';
  const title =
    kind === 'examples'
      ? ru
        ? 'Бесплатные примеры SQL — QueryDock'
        : 'Free SQL examples — QueryDock'
      : kind === 'engine'
        ? ru
          ? `${engineName} — бесплатная SQL-песочница QueryDock`
          : `Free ${engineName} playground — QueryDock`
        : ru
          ? 'Бесплатная SQL-песочница — QueryDock'
          : 'Free SQL playground — QueryDock';
  const description =
    kind === 'engine'
      ? ru
        ? `Бесплатная SQL-песочница для ${engineName}. ${engine === 'postgres' ? 'Запускайте PostgreSQL-совместимые запросы через PGlite' : 'Запускайте SQL'} в браузере без регистрации. Для онлайн-сохранения и ссылок нужен вход.`
        : `Free ${engineName} playground. ${engine === 'postgres' ? 'Run PostgreSQL-compatible SQL with PGlite' : 'Run SQL'} in your browser without sign-up. Sign in to save online and share.`
      : kind === 'examples'
        ? ru
          ? 'Бесплатные примеры SQL для PGlite (PostgreSQL), SQLite и DuckDB. Запускайте и клонируйте без регистрации. Для онлайн-сохранения и ссылок нужен вход.'
          : 'Free SQL examples for PGlite (PostgreSQL), SQLite and DuckDB. Run and clone examples in your browser without sign-up. Sign in to save online and share.'
        : ru
          ? 'Бесплатная SQL-песочница с PGlite (PostgreSQL), SQLite и DuckDB. Запускайте запросы в браузере без регистрации. Для онлайн-сохранения и ссылок нужен вход.'
          : 'Free SQL playground with PGlite (PostgreSQL), SQLite and DuckDB. Run queries in your browser without sign-up. Sign in to save online and share.';
  const intro =
    kind === 'examples'
      ? ru
        ? 'Откройте бесплатные примеры SQL с вымышленными данными и запускайте их в браузере без регистрации.'
        : 'Open free SQL examples with fictional data and run them in your browser without signing up.'
      : kind === 'engine'
        ? ru
          ? `Бесплатная песочница ${engineName}: запускайте запросы без регистрации.`
          : `Free ${engineName} playground: no sign-up needed to run queries.`
        : ru
          ? 'Место для вашего запроса.'
          : 'Give your query a place to dock.';
  const content = `<section><h2>${ru ? 'Выберите движок' : 'Choose your engine'}</h2><p>PostgreSQL · SQLite · DuckDB</p><nav aria-label="${ru ? 'Руководства по SQL' : 'SQL engine guides'}">${['postgres', 'sqlite', 'duckdb'].map((name) => `<a href="/${locale}/sql/${name}/">${name === 'postgres' ? 'PostgreSQL' : name === 'sqlite' ? 'SQLite' : 'DuckDB'}</a>`).join(' · ')}</nav></section><section><h2>${ru ? 'Гавань для экспериментов. Буксир для большого пути.' : 'A dock for experiments. A tug for the bigger journey.'}</h2><p>${ru ? 'QueryDock — SQL-песочница семейства DataTug. Когда вашим идеям нужно больше.' : 'QueryDock is a focused SQL playground, and part of the DataTug family — for when your ideas need to go further.'}</p><a href="https://datatug.app">DataTug</a></section>`;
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
      `<querydock-root><main><h1>${title}</h1><p>${intro}</p><p>${description}</p><a href="/${locale}/examples/">${ru ? 'Смотреть примеры' : 'See examples'}</a>${content}</main></querydock-root><noscript><p>${ru ? 'Для редактора нужен JavaScript. Ваши локальные черновики сохраняются в этом браузере.' : 'The editor requires JavaScript. Your local drafts stay in this browser.'}</p><a href="/${locale}/sql/sqlite/">${ru ? 'Руководство по SQL' : 'SQL guide'}</a> · <a href="/${locale}/privacy/">${ru ? 'Конфиденциальность' : 'Privacy'}</a></noscript>`,
    );
}
