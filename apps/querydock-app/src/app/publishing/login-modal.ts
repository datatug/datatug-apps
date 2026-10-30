import { assertSafeAuthLocation } from './auth-location';
/** This entire module is loaded only after an explicit online mutation intent. */
import type { EnvironmentInjector } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { QueryDockLoginComponent } from './login.component';
import type { PublicationSession } from './contracts';
export async function openQueryDockLogin(
  injector: EnvironmentInjector,
  language: string,
): Promise<PublicationSession | null> {
  assertSafeAuthLocation(language);
  const modals = injector.get(ModalController);
  let popupSettled = Promise.resolve();
  const modal = await modals.create({
    component: QueryDockLoginComponent,
    componentProps: {
      language,
      onPopupStarted: (pending: Promise<void>) => {
        popupSettled = pending;
      },
    },
    backdropDismiss: false,
    htmlAttributes: {
      'aria-label':
        language === 'ru' ? 'Войти для сохранения' : 'Sign in to save',
    },
  });
  await modal.present();
  const result = await modal.onDidDismiss<PublicationSession>();
  // Cancellation closes the dialog immediately. Keep the URL privacy fence
  // until Firebase's separately owned provider popup has also settled.
  await popupSettled;
  return result.role === 'signed-in' ? (result.data ?? null) : null;
}
