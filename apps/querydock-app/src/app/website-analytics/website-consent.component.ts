import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  effect,
  input,
  viewChild,
} from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
import { WebsiteAnalytics } from './website-analytics';
@Component({
  selector: 'querydock-website-consent',
  imports: [IonButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (analytics().eligible()) {
      @if (analytics().promptVisible() && presentation() !== 'settings') {
        <section
          #banner
          class="website-consent"
          role="region"
          [attr.aria-label]="
            locale() === 'ru'
              ? 'Необязательная аналитика сайта'
              : 'Optional website analytics'
          "
        >
          <div>
            <p>
              {{
                locale() === 'ru'
                  ? 'Необязательная Google Analytics измеряет посещения страниц сайта. Мы не включаем SQL, данные и имена запросов в события аналитики. После согласия Google получает сведения о браузере и сети.'
                  : 'Optional Google Analytics measures website visits. We do not include SQL, data or query names in analytics events. Google receives browser and network metadata after acceptance.'
              }}
            </p>
            <a [href]="'/' + locale() + '/privacy/'">{{
              locale() === 'ru' ? 'Конфиденциальность' : 'Privacy'
            }}</a>
            @if (analytics().storageUnavailable()) {
              <small>{{
                locale() === 'ru'
                  ? 'Выбор сохранится только в этой вкладке.'
                  : 'Your choice applies only to this tab.'
              }}</small>
            }
          </div>
          <div class="consent-actions">
            <ion-button
              size="small"
              fill="outline"
              (click)="analytics().choose('granted')"
              >{{
                locale() === 'ru' ? 'Разрешить аналитику' : 'Accept analytics'
              }}</ion-button
            >
            <ion-button
              size="small"
              fill="outline"
              (click)="analytics().choose('denied')"
              >{{
                analytics().choice() === 'granted'
                  ? locale() === 'ru'
                    ? 'Отозвать согласие'
                    : 'Withdraw consent'
                  : locale() === 'ru'
                    ? 'Отклонить аналитику'
                    : 'Reject analytics'
              }}</ion-button
            >
            @if (analytics().choice() !== null) {
              <ion-button
                size="small"
                fill="clear"
                (click)="analytics().promptVisible.set(false)"
                >{{ locale() === 'ru' ? 'Закрыть' : 'Close' }}</ion-button
              >
            }
          </div>
        </section>
      } @else if (!analytics().promptVisible() && presentation() !== 'banner') {
        <ion-button
          size="small"
          fill="clear"
          (click)="analytics().openSettings()"
          >{{
            locale() === 'ru' ? 'Настройки аналитики' : 'Analytics settings'
          }}</ion-button
        >
      }
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    .website-consent {
      position: fixed;
      z-index: 1000;
      bottom: 0;
      left: 0;
      right: 0;
      display: flex;
      align-items: center;
      gap: 16px;
      padding: 14px 20px;
      background: #f2f4ec;
      color: #183b46;
      border-top: 1px solid #b7c9c2;
      font-size: 13px;
      box-shadow: 0 -3px 12px #183b4610;
    }
    .website-consent > div:first-child {
      flex: 1 1 420px;
    }
    p {
      margin: 0 0 4px;
      line-height: 1.5;
    }
    a {
      color: #176866;
    }
    small {
      display: block;
      margin-top: 4px;
    }
    .consent-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    ion-button {
      --color: #176866;
      --border-color: #176866;
      text-transform: none;
      letter-spacing: 0;
      margin: 0;
    }
    .consent-actions ion-button {
      min-width: 150px;
    }
    @media (max-width: 720px) {
      .website-consent {
        flex-direction: column;
        align-items: stretch;
        gap: 10px;
        padding: 12px;
      }
      .website-consent > div:first-child {
        flex-basis: auto;
      }
      .consent-actions > ion-button {
        flex: 1 1 140px;
      }
    }
  `,
})
export class WebsiteConsentComponent {
  readonly analytics = input.required<WebsiteAnalytics>();
  readonly locale = input<'en' | 'ru'>('en');
  readonly presentation = input<'both' | 'banner' | 'settings'>('both');
  readonly banner = viewChild<ElementRef<HTMLElement>>('banner');
  constructor() {
    effect((cleanup) => {
      if (this.presentation() === 'settings') return;
      const banner = this.banner()?.nativeElement;
      const root = document.documentElement;
      const variable = '--querydock-consent-banner-height';
      if (!banner) {
        root.style.removeProperty(variable);
        return;
      }
      const measure = () =>
        root.style.setProperty(
          variable,
          `${Math.ceil(banner.getBoundingClientRect().height)}px`,
        );
      measure();
      const observer =
        typeof ResizeObserver === 'undefined'
          ? undefined
          : new ResizeObserver(measure);
      observer?.observe(banner);
      cleanup(() => {
        observer?.disconnect();
        root.style.removeProperty(variable);
      });
    });
  }
}
