/** Localized server documents share the reviewed Angular build and exact CSP hashes. */
export const OG_IMAGE = 'https://querydock.run/_querydock/og.png';

export function homeDescription(locale) {
  return locale === 'ru'
    ? 'Бесплатная SQL-песочница с PGlite (PostgreSQL), SQLite и DuckDB. Запускайте запросы в браузере без регистрации. Для онлайн-сохранения нужен вход.'
    : 'Free SQL playground with PGlite (PostgreSQL), SQLite and DuckDB. Run queries in your browser without sign-up. Sign in to save online.';
}

export function examplesDescription(locale) {
  return locale === 'ru'
    ? 'Бесплатные примеры SQL для PGlite (PostgreSQL), SQLite и DuckDB. Запускайте и клонируйте без регистрации. Для онлайн-сохранения нужен вход.'
    : 'Free SQL examples for PGlite (PostgreSQL), SQLite and DuckDB. Run and clone examples in your browser without sign-up. Sign in to save online.';
}

/** Static WebSite, Organization and SoftwareApplication for crawlers that do not run JavaScript. */
export function structuredData(locale) {
  const url =
    locale === 'ru' ? 'https://querydock.run/ru/' : 'https://querydock.run/';
  const description = homeDescription(locale);
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': 'https://datatug.app/#organization',
        name: 'DataTug',
        url: 'https://datatug.app',
      },
      {
        '@type': 'WebSite',
        '@id': `${url}#website`,
        name: 'QueryDock',
        url,
        inLanguage: locale,
        description,
        publisher: { '@id': 'https://datatug.app/#organization' },
      },
      {
        '@type': 'SoftwareApplication',
        name: 'QueryDock',
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Web browser',
        url,
        inLanguage: locale,
        description,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        publisher: { '@id': 'https://datatug.app/#organization' },
      },
    ],
  }).replace(/</g, '\\u003c');
}

export function localizedDocument(html, locale, kind = 'home', engine = '') {
  const ru = locale === 'ru';
  const suffix =
    kind === 'examples'
      ? 'examples/'
      : kind === 'engine'
        ? `sql/${engine}/run/`
        : '';
  const path = kind === 'home' && !ru ? '/' : `/${locale}/${suffix}`;
  const opposite =
    kind === 'home' ? (ru ? '/' : '/ru/') : `/${ru ? 'en' : 'ru'}/${suffix}`;
  const english = kind === 'home' ? '/' : `/en/${suffix}`;
  const engineName =
    engine === 'postgres'
      ? 'PostgreSQL'
      : engine === 'sqlite'
        ? 'SQLite'
        : 'DuckDB';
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
        ? `Бесплатная SQL-песочница для ${engineName}. ${engine === 'postgres' ? 'Запускайте PostgreSQL-совместимые запросы через PGlite' : 'Запускайте SQL'} в браузере без регистрации. Для онлайн-сохранения нужен вход.`
        : `Free ${engineName} playground. ${engine === 'postgres' ? 'Run PostgreSQL-compatible SQL with PGlite' : 'Run SQL'} in your browser without sign-up. Sign in to save online.`
      : kind === 'examples'
        ? examplesDescription(locale)
        : homeDescription(locale);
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
  // Visible native HTML reserves the same sidebar/header/hero columns as the mounted workspace.
  // Inline CSS works before the global stylesheet arrives; no script or hidden-until-JS gate.
  const critical = `<style id="querydock-first-paint">html,body{margin:0;min-width:0}.preboot-shell{position:fixed;inset:0;overflow:auto;box-sizing:border-box;padding-left:220px;padding-bottom:56px;--ion-background-color:#f9f8f3;--ion-text-color:#183b46;--ion-card-background:#fff;--ion-color-primary:#176866;--local-workspace-muted-color:#526a6b;--qd-border:#d7dfd6;--qd-sidebar:#eef1e9;background:var(--ion-background-color);color:var(--ion-text-color);font:14px/1.5 var(--ion-font-family,system-ui,sans-serif)}.preboot-shell *{box-sizing:border-box}.preboot-shell a{color:var(--ion-color-primary)}.preboot-shell .preboot-brand{color:var(--ion-text-color)}.preboot-shell p,.preboot-shell small{color:var(--local-workspace-muted-color)}.preboot-sidebar{position:absolute;inset:0 auto 0 0;width:220px;padding:24px 15px;background:var(--qd-sidebar);border-right:1px solid var(--qd-border)}.preboot-brand{display:block;font-size:25px;font-weight:750;text-decoration:none;margin-bottom:26px}.preboot-sidebar a:not(.preboot-brand){display:block;padding:12px 10px;min-height:44px}.preboot-header{display:grid;grid-template-columns:1fr minmax(12rem,20rem) 1fr;align-items:center;gap:16px;padding:.4rem .75rem;min-height:56px;border-bottom:1px solid var(--qd-border)}.preboot-theme{min-height:56px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));text-align:center}.preboot-theme>span{display:flex;align-items:center;justify-content:center;min-height:44px}.preboot-theme-icon{display:none}.preboot-brand-group{display:flex;align-items:center;min-width:0}.preboot-menu{display:flex;align-items:center;justify-content:center;min-height:44px;flex:0 0 44px}.preboot-header strong{white-space:nowrap;font-weight:700}.preboot-mark{margin-right:.4rem}.preboot-focus{justify-self:end;display:flex;align-items:center;min-height:44px}.preboot-header strong{font-size:1.15rem}.preboot-shell .workspace-shell{padding:18px 26px;max-width:none;margin:auto}.preboot-shell .home-hero{font:14px/1.5 Arial,Helvetica,sans-serif;display:flex;align-items:center;justify-content:space-between;gap:22px;padding:2px 0 22px}.preboot-shell h1{font:750 clamp(28px,2.65vw,38px)/1.12 Arial,Helvetica,sans-serif;letter-spacing:-.045em;max-width:none;margin:8px 0 12px}.preboot-shell .home-hero>div{width:100%}.preboot-shell .home-hero p{line-height:1.5;margin:8px 0;max-width:calc(100% - 230px)}.preboot-shell .eyebrow{display:none}.preboot-shell .hero-actions{display:flex;gap:10px;margin:12px 0 8px}.preboot-shell .hero-actions a{display:inline-flex;align-items:center;min-height:54px;padding:0 16px;border:1px solid var(--ion-color-primary);border-radius:4px;text-decoration:none}.preboot-shell .hero-actions a:first-child{min-width:230px;font-size:22px;font-weight:700;background:#e8b943;color:#233e3f;border-color:transparent}.preboot-shell small{font-size:11px}.preboot-shell .home-hero{position:relative}.preboot-shell .home-hero img{position:absolute;right:0;bottom:18px;width:200px;height:125px;object-fit:cover}.preboot-workspace{display:flow-root;min-height:420px}.preboot-panels{display:grid;grid-template-columns:minmax(250px,.9fr) minmax(0,1.3fr);gap:12px}.preboot-panel{border:1px solid var(--qd-border);border-radius:6px;background:var(--ion-card-background);min-height:190px;padding:12px}.preboot-panel h2{font-size:14px;margin:0 0 12px}.preboot-shell pre{white-space:pre-wrap;overflow-wrap:anywhere}.preboot-footer{display:flex;align-items:center;justify-content:center;position:fixed;bottom:0;left:220px;right:0;min-height:56px;padding:12px;background:#173e49;color:#f4f8f1}.ion-palette-dark .preboot-shell{--ion-background-color:#0b111b;--ion-text-color:#e6edf5;--ion-card-background:#0f1724;--ion-color-primary:#ff9a4d;--local-workspace-muted-color:#bdcadc;--qd-border:#263347;--qd-sidebar:#111e2a}@media(max-width:1100px){.preboot-shell{padding-left:185px}.preboot-shell .workspace-shell{padding:14px}.preboot-sidebar{width:185px}.preboot-footer{left:185px}.preboot-header{grid-template-columns:minmax(0,1fr) 132px minmax(0,1fr);gap:4px;padding-inline:8px}.preboot-header strong{font-size:1rem}.preboot-brand-group{gap:4px}.preboot-theme{width:132px}.preboot-theme-label{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}.preboot-theme-icon{display:inline;font-size:20px}}@media(max-width:720px){.preboot-shell{padding-left:0}.preboot-sidebar{display:none}.preboot-header strong{font-size:.75rem}.preboot-mark{display:none}.preboot-suffix{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}.preboot-shell .workspace-shell{padding:12px}.preboot-shell .home-hero{padding:8px 0 18px}.preboot-shell h1{font-size:30px}.preboot-shell .home-hero p{max-width:none}.preboot-shell small{font-size:10px}.preboot-shell .hero-actions{gap:6px;flex-wrap:wrap}.preboot-shell .hero-actions a{min-height:50px;font-size:13px}.preboot-shell .hero-actions a:first-child{min-width:170px;font-size:18px}.preboot-shell .home-hero img{display:none}.preboot-panels{grid-template-columns:1fr}.preboot-footer{left:0}}@media(max-width:360px){.preboot-name{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}.preboot-mark{display:inline;font-size:1.1rem;margin:0}}</style>`;
  const social =
    kind === 'home' || kind === 'examples'
      ? `<meta property="og:image" content="${OG_IMAGE}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="QueryDock"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${OG_IMAGE}">`
      : '';
  const jsonLd =
    kind === 'home'
      ? `<script type="application/ld+json">${structuredData(locale)}</script>`
      : '';
  const home = `<div class="preboot-shell querydock-home" data-testid="preboot-home"><aside class="preboot-sidebar"><a class="preboot-brand" href="${ru ? '/ru/' : '/'}">⚓ QueryDock</a><a href="/sql/">${ru ? 'Новый запрос' : 'New query'}</a><a href="/${locale}/examples/">${ru ? 'Примеры' : 'Examples'}</a><p>${ru ? 'Недавние черновики доступны в этом браузере после загрузки редактора.' : 'Recent drafts are available in this browser when the editor loads.'}</p></aside><header class="preboot-header"><div class="preboot-brand-group"><span class="preboot-menu" aria-hidden="true">☰</span><strong><span class="preboot-mark" aria-hidden="true">⚓</span><span class="preboot-name">QueryDock</span><span class="preboot-suffix">.run</span></strong></div><span class="preboot-theme" aria-label="${ru ? 'Цветовая тема' : 'Colour theme'}"><span><span class="preboot-theme-icon" aria-hidden="true">☀</span><span class="preboot-theme-label">${ru ? 'Светлая' : 'Light'}</span></span><span><span class="preboot-theme-icon" aria-hidden="true">☾</span><span class="preboot-theme-label">${ru ? 'Тёмная' : 'Dark'}</span></span><span><span class="preboot-theme-icon" aria-hidden="true">◐</span><span class="preboot-theme-label">${ru ? 'Системная' : 'System'}</span></span></span></header><main class="workspace-shell"><section class="home-hero"><div><p class="eyebrow">${ru ? 'ВАША ГАВАНЬ ДЛЯ SQL' : 'YOUR HARBOUR FOR SQL'}</p><h1>${intro}</h1><p>${ru ? 'Бесплатная SQL-песочница. Запускайте запросы без регистрации.' : 'Free SQL playground. No sign-up needed to run queries.'}</p><div class="hero-actions"><a href="/sql/">${ru ? 'Новый запрос' : 'New query'} →</a><a href="/${locale}/examples/">${ru ? 'Смотреть примеры' : 'See examples'}</a></div><small>${ru ? 'Черновики без регистрации · Вход нужен для онлайн-сохранения' : 'Browser drafts need no account · Sign in to save online'}</small></div><img src="/_querydock/harbour.svg" width="245" height="160" alt=""></section><section class="preboot-workspace" aria-label="${ru ? 'SQL-редактор' : 'SQL workspace'}"><h2>${ru ? 'Ваш локальный запрос' : 'Your local query'}</h2><p>PostgreSQL · SQLite · DuckDB</p><div class="preboot-panels"><section class="preboot-panel"><h2>${ru ? 'Схема и данные' : 'Schema and seed data'}</h2><p>${ru ? 'Создавайте таблицы и добавляйте данные прямо в браузере.' : 'Build tables and add data directly in your browser.'}</p></section><section class="preboot-panel"><h2>SQL</h2><pre>SELECT 1 AS hello;</pre><p>${ru ? 'Для редактирования и запуска нужен JavaScript. Ничего не выполняется автоматически.' : 'Editing and running require JavaScript. Nothing runs automatically.'}</p></section></div></section>${content}</main><footer class="preboot-footer">${ru ? 'Только в браузере' : 'Local only'}</footer></div>`;
  return html
    .replace(/<html\b[^>]*>/i, `<html lang="${locale}">`)
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${title}</title>`)
    .replace(/<meta\b[^>]*name=["']description["'][^>]*>/gi, '')
    .replace(/<link\b[^>]*rel=["'](?:canonical|alternate)["'][^>]*>/gi, '')
    .replace(
      '</head>',
      `${kind === 'home' ? critical : ''}<meta name="description" content="${description}"><link rel="canonical" href="https://querydock.run${path}"><link rel="alternate" hreflang="${locale}" href="https://querydock.run${path}"><link rel="alternate" hreflang="${ru ? 'en' : 'ru'}" href="https://querydock.run${opposite}"><link rel="alternate" hreflang="x-default" href="https://querydock.run${english}"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:url" content="https://querydock.run${path}"><meta property="og:type" content="website">${social}${jsonLd}</head>`,
    )
    .replace(
      /<querydock-root>[\s\S]*?<\/querydock-root>/i,
      `<querydock-root>${kind === 'home' ? home : `<main><h1>${title}</h1><p>${intro}</p><p>${description}</p><a href="/${locale}/examples/">${ru ? 'Смотреть примеры' : 'See examples'}</a>${content}</main>`}</querydock-root><noscript><p>${ru ? 'Для редактора нужен JavaScript. Ваши локальные черновики сохраняются в этом браузере.' : 'The editor requires JavaScript. Your local drafts stay in this browser.'}</p><a href="/${locale}/sql/sqlite/">${ru ? 'Руководство по SQL' : 'SQL guide'}</a> · <a href="/${locale}/privacy/">${ru ? 'Конфиденциальность' : 'Privacy'}</a></noscript>`,
    );
}
