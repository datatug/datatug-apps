import { Component, input, output } from '@angular/core';
import {
  IonButton,
  IonButtons,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
} from '@ionic/angular';
import { ellipsisVertical, openOutline } from 'ionicons/icons';
import { IDbServer } from '../../../models/definition/apis/database';

export interface ProjectDatabaseTarget {
  readonly kind: 'catalog' | 'server' | 'database';
  readonly databaseId?: string;
  readonly environment?: string;
  readonly catalog?: string;
  readonly server?: IDbServer;
  readonly declaredServerId?: string;
}

export interface ProjectDatabaseInstance {
  readonly key: string;
  readonly title: string;
  readonly driver: string;
  readonly detail: string;
  readonly environments: readonly string[];
  readonly availability: string;
  readonly source?: string;
  readonly target?: ProjectDatabaseTarget;
  readonly deleting?: boolean;
}

export interface ProjectDatabaseGroup {
  readonly key: string;
  readonly title: string;
  readonly kind: 'database' | 'server';
  readonly instances: readonly ProjectDatabaseInstance[];
}

@Component({
  selector: 'sneat-datatug-project-database-sources',
  templateUrl: './project-database-sources.component.html',
  styleUrls: ['./project-database-sources.component.scss'],
  imports: [IonButton, IonButtons, IonIcon, IonItem, IonLabel, IonList],
})
export class ProjectDatabaseSourcesComponent {
  protected readonly manageIcon = ellipsisVertical;
  protected readonly openIcon = openOutline;
  sourceHref(source: string | undefined): string | undefined {
    if (!source || source.length > 4096) return undefined;
    try {
      const url = new URL(source);
      return ['https:', 'http:'].includes(url.protocol) &&
        !url.username &&
        !url.password
        ? url.href
        : undefined;
    } catch {
      return undefined;
    }
  }
  readonly groups = input.required<readonly ProjectDatabaseGroup[]>();
  readonly loading = input(false);
  readonly emptyMessage = input('No databases are configured in this project.');
  /** Suppress the "nothing configured" row while the page shows a load error instead. */
  readonly hideEmpty = input(false);

  readonly openTarget = output<ProjectDatabaseTarget>();
  readonly removeServer = output<{
    readonly event: Event;
    readonly target: ProjectDatabaseTarget;
  }>();
}
