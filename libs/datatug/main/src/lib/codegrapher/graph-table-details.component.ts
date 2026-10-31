import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import {
  IonCard,
  IonCardContent,
  IonItemDivider,
  IonLabel,
} from '@ionic/angular';
import type { ITableFull } from '../models/definition/apis/database';
@Component({
  selector: 'sneat-datatug-graph-table-details',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonCard, IonCardContent, IonItemDivider, IonLabel],
  template: ` <ion-card
    ><ion-item-divider color="light"
      ><ion-label
        >{{ table().schema ? table().schema + '.' : ''
        }}{{ table().name }}</ion-label
      ></ion-item-divider
    ><ion-card-content>
      <p>Schema metadata · no rows are read on this page.</p>
      <h3>Columns</h3>
      <ul>
        @for (column of table().columns; track column.name) {
          <li>
            {{ column.name }} · {{ column.dbType || 'Type unknown' }} ·
            {{
              column.isNullable === undefined
                ? 'Nullability unknown'
                : column.isNullable
                  ? 'Nullable'
                  : 'Not null'
            }}
            @if (column.pkPosition) {
              · Primary key position {{ column.pkPosition }}
            }
          </li>
        } @empty {
          <li>Column metadata is unavailable.</li>
        }
      </ul>
      @if (table().primaryKey; as key) {
        <h3>Primary key (in order)</h3>
        <p>{{ key.columns.join(', ') || 'No primary key' }}</p>
      }
      <h3>Foreign keys</h3>
      <ul>
        @for (key of table().foreignKeys; track key.name) {
          <li>
            {{ key.name }}: {{ key.columns.join(', ') }} →
            {{ key.refTable.schema }}.{{ key.refTable.name }}
          </li>
        } @empty {
          <li>
            {{
              table().foreignKeys === undefined
                ? 'Foreign-key metadata is unavailable.'
                : 'No declared foreign keys.'
            }}
          </li>
        }
      </ul>
    </ion-card-content></ion-card
  >`,
})
export class GraphTableDetailsComponent {
  readonly table = input.required<ITableFull>();
}
