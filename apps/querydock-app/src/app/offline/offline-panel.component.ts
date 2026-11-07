import {
  ChangeDetectionStrategy,
  Component,
  input,
  inject,
  output,
  signal,
} from '@angular/core';
import { IonButton } from '@ionic/angular';
import { QueryDockOffline } from './offline.service';
import type { OfflineEditor } from './editor-state';
@Component({
  selector: 'querydock-offline-panel',
  imports: [IonButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-labelledby="offline-title" data-testid="offline-panel">
      <h2 id="offline-title">
        {{ ru() ? 'SQLite без интернета' : 'SQLite offline' }}
      </h2>
      <p role="status" data-testid="offline-status">{{ status() }}</p>
      <p>
        {{
          ru()
            ? 'Только SQLite и локальные черновики. Публикация, вход и другие движки требуют сети. Данные запросов не входят в кеш приложения.'
            : 'SQLite and local drafts only. Publishing, sign-in and other engines require a connection. Query data stays outside the app cache.'
        }}
      </p>
      @if (offline.state() !== 'unsupported') {
        <ion-button
          size="small"
          [disabled]="!offline.online() || offline.state() === 'checking'"
          (click)="offline.prepare()"
          >{{ ru() ? 'Подготовить офлайн' : 'Prepare offline' }}</ion-button
        >
        <ion-button
          size="small"
          fill="clear"
          [disabled]="offline.state() === 'checking'"
          (click)="offline.check()"
          >{{ ru() ? 'Проверить кеш' : 'Check cache' }}</ion-button
        >
      }
      <ion-button
        size="small"
        fill="clear"
        [disabled]="!offline.online()"
        (click)="later.set(false); offline.checkForUpdate()"
        >{{ ru() ? 'Проверить обновления' : 'Check for updates' }}</ion-button
      >
      @if (offline.installable()) {
        <ion-button size="small" fill="outline" (click)="offline.install()">{{
          ru() ? 'Установить QueryDock' : 'Install QueryDock'
        }}</ion-button>
      }
      <details>
        <summary>
          {{ ru() ? 'Установка и хранение' : 'Install and storage help' }}
        </summary>
        <p>
          {{
            ru()
              ? 'На iPhone или iPad: Safari → Поделиться → На экран «Домой». Откройте установленное приложение онлайн и дождитесь готовности офлайн. В других браузерах используйте меню установки, если оно доступно.'
              : 'On iPhone or iPad: Safari → Share → Add to Home Screen. Open the installed app online and wait for offline readiness. In other browsers, use their install menu when available.'
          }}
        </p>
        <p>
          {{
            ru()
              ? 'Браузер может удалить кеш и черновики, особенно в приватном режиме. Скачайте JSON для резервной копии. После удаления кеша снова подготовьте офлайн онлайн. Нехватка места не удаляет ваши черновики автоматически.'
              : 'The browser may remove caches and drafts, especially in private browsing. Download JSON as a backup. If the cache is removed, prepare offline again while online. Storage errors never automatically delete your drafts.'
          }}
        </p>
      </details>
      @if (editor().status() === 'error') {
        <p role="alert">
          {{
            ru()
              ? 'Не удалось сохранить полный редактор. Не перезагружайте страницу: скачайте восстановление и проверьте место или другие вкладки.'
              : 'The full editor could not be saved. Keep this page open: download recovery and check storage or other tabs.'
          }}
        </p>
        <ion-button size="small" (click)="recovery.emit()">{{
          ru() ? 'Скачать восстановление' : 'Download recovery'
        }}</ion-button>
      }
      @if ((offline.update() || offline.brokenVersion()) && !later()) {
        <p>
          {{
            ru()
              ? 'Доступно обновление. Перезагрузка выполняется только после сохранения всего редактора, когда запрос остановлен и ошибки исправлены.'
              : 'An update is available. Reload is allowed only after the complete editor is saved, with execution stopped and invalid input fixed.'
          }}
        </p>
        <ion-button
          size="small"
          [disabled]="busy()"
          (click)="reloadRequested.emit()"
          >{{
            ru() ? 'Сохранить и перезагрузить' : 'Save and reload'
          }}</ion-button
        >
        <ion-button size="small" fill="clear" (click)="later.set(true)">{{
          ru() ? 'Позже' : 'Later'
        }}</ion-button>
      }
      @if (reloadBlocked()) {
        <p role="alert">
          {{
            ru()
              ? 'Редактор изменился, занят или не сохранён. Исправьте ошибки, скачайте восстановление и повторите.'
              : 'The editor changed, is busy or is not saved. Fix invalid input, download recovery and try again.'
          }}
        </p>
      }
    </section>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      section {
        margin: 1rem 0;
        padding: 1rem;
        border-top: 1px solid var(--ion-color-step-200, #aaa);
      }
      h2 {
        font-size: 1.1rem;
      }
      p {
        line-height: 1.5;
      }
      summary {
        cursor: pointer;
        padding: 0.6rem 0;
      }
    `,
  ],
})
export class OfflinePanelComponent {
  readonly locale = input<'en' | 'ru'>('en');
  readonly editor = input.required<OfflineEditor>();
  readonly busy = input(false);
  readonly reloadBlocked = input(false);
  readonly reloadRequested = output<void>();
  readonly recovery = output<void>();
  readonly offline = inject(QueryDockOffline);
  readonly later = signal(false);
  ru(): boolean {
    return this.locale() === 'ru';
  }
  status(): string {
    const ru = this.ru();
    switch (this.offline.state()) {
      case 'ready':
        return ru
          ? 'SQLite готов к работе офлайн в этом браузере.'
          : 'SQLite is ready offline in this browser.';
      case 'checking':
        return ru
          ? 'Проверяем файлы SQLite и приложения…'
          : 'Checking SQLite and app files…';
      case 'unsupported':
        return ru
          ? 'Офлайн недоступен в этом контексте браузера.'
          : 'Offline preparation is unavailable in this browser context.';
      case 'error':
        return ru
          ? 'Кеш неполон или SQLite не удалось запустить. Проверьте сеть и место, подготовьте файлы и повторите запуск SQLite.'
          : 'The cache is incomplete or SQLite startup failed. Check connection and storage, prepare assets and retry SQLite.';
      default:
        return ru
          ? 'Офлайн ещё не подтверждён. Дождитесь загрузки приложения онлайн и подготовьте SQLite.'
          : 'Offline readiness is not confirmed. Let the app load online, then prepare SQLite.';
    }
  }
}
