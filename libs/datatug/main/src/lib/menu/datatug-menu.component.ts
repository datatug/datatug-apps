import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { AnalyticsService, ErrorLogger, IErrorLogger } from '@sneat/core';
import { Subject } from 'rxjs';
import { filter, takeUntil } from 'rxjs/operators';
import {
  IonButton,
  IonCard,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonMenuToggle,
} from '@ionic/angular';
import { AppVersionComponent } from '@sneat/components';
import {
  ImproveItFeedbackTrigger,
  PRODUCT_PROFILE,
} from '@datatug/product-profiles';
import { DatatugCoreModule } from '../core/datatug-core.module';
import { DatatugServicesStoreModule } from '../services/repo/datatug-services-store.module';
import { DatatugServicesProjectModule } from '../services/project/datatug-services-project.module';
import { DatatugServicesNavModule } from '../services/nav/datatug-services-nav.module';
import { DatatugServicesUnsortedModule } from '../services/unsorted/datatug-services-unsorted.module';
import { IEnvDbTableContext, IProjectContext } from '../nav/nav-models';
import {
  DatatugUserService,
  IDatatugUserState,
} from '../services/base/datatug-user-service';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import { NewProjectService } from '../project/new-project/new-project.service';
import { ProjectMenuComponent } from '../components/project/project-menu/project-menu.component';
import { MenuStoreSelectorComponent } from './menu-store-selector.component';
import { MenuProjectSelectorComponent } from './menu-project-selector.component';
import { MenuEnvSelectorComponent } from './menu-env-selector.component';
import { DatatugAuthMenuItemComponent } from './datatug-auth-menu-item.component';

@Component({
  selector: 'sneat-datatug-menu',
  templateUrl: './datatug-menu.component.html',
  styleUrls: ['./datatug-menu.component.scss'],
  imports: [
    IonButton,
    IonCard,
    IonItemDivider,
    IonLabel,
    IonItem,
    IonMenuToggle,
    RouterLink,
    DatatugAuthMenuItemComponent,
    DatatugCoreModule,
    DatatugServicesStoreModule,
    DatatugServicesProjectModule,
    DatatugServicesNavModule,
    DatatugServicesUnsortedModule,
    MenuStoreSelectorComponent,
    MenuProjectSelectorComponent,
    MenuEnvSelectorComponent,
    ProjectMenuComponent,
    AppVersionComponent,
  ],
  // DatatugUserService is providedIn: 'root' — see its own file for why;
  // NewProjectService still needs its own local provider here.
  providers: [NewProjectService],
})
export class DatatugMenuComponent implements OnDestroy {
  protected readonly feedback = inject(ImproveItFeedbackTrigger);
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  private readonly datatugNavContextService = inject(DatatugNavContextService);
  private readonly datatugUserService = inject(DatatugUserService);
  private readonly router = inject(Router);
  // Analytics is only provided in production (when a measurementId is set),
  // so inject it optionally and no-op when absent.
  private readonly analytics = inject(AnalyticsService, { optional: true });
  // Resolved once at bootstrap (or overridden directly in a test — see
  // `PRODUCT_PROFILE`'s own doc comment) and read here only for its
  // declarative `minimalSignedOutHome` and `homePath` fields — never branched on by identity
  // (REQ:profile-config-is-declarative).
  protected readonly profile = inject(PRODUCT_PROFILE);

  protected readonly isLoginPage = signal(false);
  // On the home page the selector/Incidents/version blocks are redundant
  // with main content (UX brief §2) — the panel keeps only project context
  // and the auth card once signed in.
  protected readonly isHomePage = signal(false);
  protected readonly currentStoreId = signal<string | undefined>(undefined);
  protected readonly currentProject = signal<IProjectContext | undefined>(
    undefined,
  );
  protected readonly currentEnvId = signal<string | undefined>(undefined);
  protected readonly datatugUserState = signal<IDatatugUserState | undefined>(
    undefined,
  );
  // The side panel keeps its auth controls on Home in every auth state; only
  // the login page suppresses them to avoid duplicating the login form.
  protected readonly showAuthCard = computed(() => !this.isLoginPage());

  public table?: IEnvDbTableContext;
  private readonly destroyed = new Subject<void>();

  constructor() {
    const errorLogger = this.errorLogger;
    const datatugNavContextService = this.datatugNavContextService;

    this.setRouteState(this.router.url);
    this.router.events
      .pipe(
        filter((e): e is NavigationEnd => e instanceof NavigationEnd),
        takeUntil(this.destroyed),
      )
      .subscribe((e) => this.setRouteState(e.urlAfterRedirects));

    try {
      this.trackCurrentUser();
      if (datatugNavContextService) {
        this.trackCurrentStore();
        this.trackCurrentProject();
        this.trackCurrentEnvironment();
        this.trackCurrentEnvDbTable();
      } else {
        console.error('datatugNavContextService is not injected');
      }
    } catch (e) {
      errorLogger.logError(e, 'Failed to setup context tracking');
    }
  }

  private isLoginUrl(url: string): boolean {
    return url.split(/[?#]/)[0] === '/login';
  }

  // The profile's start page, read declaratively (ProductProfile.homePath +
  // profile-home-redirect.guard); the '/' redirect pass-through is excluded.
  private isHomeUrl(url: string): boolean {
    // Only landing-style profiles drop the redundant panel blocks on their
    // start page (see ProductProfile.minimalSignedOutHome); other profiles'
    // start pages are ordinary app screens and keep the full panel.
    if (this.profile.minimalSignedOutHome !== true) {
      return false;
    }
    return url.split(/[?#]/)[0] === `/${this.profile.homePath}`;
  }

  private setRouteState(url: string): void {
    const isLoginPage = this.isLoginUrl(url);
    this.isHomePage.set(this.isHomeUrl(url));
    const enteredLoginPage = isLoginPage && !this.isLoginPage();
    this.isLoginPage.set(isLoginPage);
    if (enteredLoginPage && this.analytics) {
      this.analytics.logEvent('login_page_viewed');
    }
  }

  ngOnDestroy(): void {
    if (this.destroyed) {
      this.destroyed.next();
      this.destroyed.complete();
    }
  }

  private trackCurrentUser(): void {
    try {
      if (!this.datatugUserService) {
        console.error('this.datatugUserService is not injected');
        return;
      }
      this.datatugUserService.datatugUserState
        .pipe(takeUntil(this.destroyed))
        .subscribe({
          next: (datatugUser) => {
            this.datatugUserState.set(datatugUser);
          },
          error: this.errorLogger.logErrorHandler(
            'Failed to get user record for menu',
          ),
        });
    } catch (e) {
      this.errorLogger.logError(e, 'Failed to setup tracking of current user');
    }
  }

  private trackCurrentStore(): void {
    try {
      this.datatugNavContextService.currentStoreId
        .pipe(takeUntil(this.destroyed))
        .subscribe({
          next: this.onCurrentStoreChanged,
          error: (err) =>
            this.errorLogger.logError(err, 'Failed to get storeId'),
        });
    } catch (e) {
      this.errorLogger.logError(
        e,
        'Failed to setup tracking of current repository',
      );
    }
  }

  private readonly onCurrentStoreChanged = (storeId?: string): void => {
    if (storeId === this.currentStoreId()) {
      return;
    }
    console.log(
      'DatatugMenuComponent => storeId changed:',
      storeId,
      this.currentStoreId(),
    );
    this.currentStoreId.set(storeId);
  };

  private trackCurrentProject(): void {
    try {
      this.datatugNavContextService.currentProject
        .pipe(takeUntil(this.destroyed))
        .subscribe({
          next: this.onProjectChanged,
          error: (err) =>
            this.errorLogger.logError(err, 'Failed to get current project'),
        });
    } catch (e) {
      this.errorLogger.logError(
        e,
        'Failed to setup tracking of current project',
      );
    }
  }

  protected onProjectChanged = (project?: IProjectContext) => {
    this.currentProject.set(project);
  };

  private trackCurrentEnvironment(): void {
    this.datatugNavContextService.currentEnv
      .pipe(takeUntil(this.destroyed))
      .subscribe({
        next: (environment) => this.currentEnvId.set(environment?.id),
        error: (err) =>
          this.errorLogger.logError(err, 'Failed to get current environment'),
      });
  }

  private trackCurrentEnvDbTable(): void {
    this.datatugNavContextService.currentEnvDbTable
      .pipe(takeUntil(this.destroyed))
      .subscribe({
        next: (table) => {
          if (table) {
            if (
              table.name !== this.table?.name &&
              table.schema !== this.table?.schema
            ) {
              console.log(
                `DatatugMenuComponent => currentTable changed to: ${table.schema}.${table.name}, meta:`,
                table.meta,
              );
            }
          }
          this.table = table;
        },
        error: (err) =>
          this.errorLogger.logError(err, 'Failed to get current table context'),
      });
  }
}
