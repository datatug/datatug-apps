import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  IonButtons,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonMenuButton,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { ThemeSwitcherComponent } from '../services/theme/theme-switcher.component';

/** DataTug's own settings, reached from the side panel's Main menu: appearance, and where account settings live. */
@Component({
  selector: 'sneat-datatug-settings-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonButtons,
    IonCard,
    IonCardContent,
    IonContent,
    IonHeader,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonMenuButton,
    IonTitle,
    IonToolbar,
    PageContentComponent,
    ThemeSwitcherComponent,
  ],
  template: `
    <ion-header
      ><ion-toolbar color="light">
        <ion-buttons slot="start"><ion-menu-button /></ion-buttons>
        <ion-title>Settings</ion-title>
      </ion-toolbar></ion-header
    >
    <ion-content color="light"
      ><sneat-datatug-page-content>
        <ion-card data-testid="settings-appearance">
          <ion-item-divider color="light"
            ><ion-label>Appearance</ion-label></ion-item-divider
          >
          <ion-card-content><sneat-theme-switcher /></ion-card-content>
        </ion-card>
        <ion-card data-testid="settings-account">
          <ion-item-divider color="light"
            ><ion-label>Account</ion-label></ion-item-divider
          >
          <ion-list lines="full">
            <ion-item button detail routerLink="/my"
              ><ion-label>Your profile</ion-label></ion-item
            >
            <ion-item button detail lines="none" routerLink="/subscriptions"
              ><ion-label>Subscriptions</ion-label></ion-item
            >
          </ion-list>
        </ion-card>
      </sneat-datatug-page-content></ion-content
    >
  `,
})
export class DatatugSettingsPageComponent {}
