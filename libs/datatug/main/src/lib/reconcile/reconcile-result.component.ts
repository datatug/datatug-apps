import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { Router, RouterLink, UrlTree } from '@angular/router';
import {
  IonBadge,
  IonCard,
  IonCardContent,
  IonChip,
  IonIcon,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  chevronDownOutline,
  chevronForwardOutline,
  lockClosedOutline,
  openOutline,
  warningOutline,
} from 'ionicons/icons';
import type { IProjectRef } from '../core/project-context';
import { projectPageHref, withQuery } from '../nav/project-page-href';
import {
  formatKey,
  formatTypedValue,
  policyLabel,
  policyLimited,
  statusExplanation,
  statusLabel,
  statusTone,
  unavailableText,
  valueGroupViews,
  type ValueGroupView,
} from './reconcile-presentation';
import type {
  CompareSideReceipt,
  FieldDifference,
  InstanceResult,
  RecordDiscrepancy,
  ReconcileResult,
} from './reconcile.models';

addIcons({
  chevronDownOutline,
  chevronForwardOutline,
  lockClosedOutline,
  openOutline,
  warningOutline,
});

export type RecordClass = 'unexpected' | 'expected' | 'inconclusive';

interface FieldView {
  readonly field: FieldDifference;
  readonly policy: string;
  readonly groups: readonly ValueGroupView[];
}

interface RecordView {
  readonly id: string;
  readonly key: string;
  readonly summary: string;
  readonly record: RecordDiscrepancy;
  readonly fields: readonly FieldView[];
}

interface RecordSection {
  readonly kind: RecordClass;
  readonly title: string;
  readonly empty: string;
  /** Complete count from the summary; the list holds at most `limit` records. */
  readonly total: number;
  readonly records: readonly RecordView[];
}

interface InstanceView {
  readonly instance: InstanceResult;
  readonly tone: string;
  readonly label: string;
  readonly counts: string;
  readonly unavailable?: string;
  readonly drift: string;
  readonly limited: boolean;
  readonly limitedTitle: string;
  readonly receipt?: CompareSideReceipt;
}

function recordSummary(
  record: RecordDiscrepancy,
  mode: ReconcileResult['mode'],
): string {
  const parts: string[] = [];
  if (record.presenceNoConsensus) {
    parts.push(
      `held by ${(record.extra ?? []).join(', ')}, missing in ${(record.missing ?? []).join(', ')} — as many hold it as lack it`,
    );
    record = { ...record, missing: [], extra: [] };
  }
  for (const field of record.fields ?? [])
    parts.push(
      field.noConsensus
        ? `${field.column}: no consensus`
        : `${field.column} differs${field.deviating?.length ? ` in ${field.deviating.join(', ')}` : ''}`,
    );
  if (record.missing?.length)
    parts.push(
      `missing in ${record.missing.join(', ')}${record.missingExpected ? ' (allowed)' : ''}`,
    );
  if (record.extra?.length)
    parts.push(
      `${mode === 'baseline' ? 'extra' : 'present only'} in ${record.extra.join(', ')}${record.extraExpected ? ' (allowed)' : ''}`,
    );
  if (record.inconclusive?.length)
    parts.push(`could not be judged in ${record.inconclusive.join(', ')}`);
  return parts.join(' · ');
}

/**
 * The outcome of one reconciliation (REQ:structured-result, REQ:drill-down): the verdict,
 * one row per database, column drift, and the unexpected / expected / could-not-be-judged
 * records, each opening to its fields and value groups. Anything not read is said to be
 * "not compared"; only a `consistent` verdict is ever green.
 */
@Component({
  selector: 'sneat-datatug-reconcile-result',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    RouterLink,
    IonBadge,
    IonCard,
    IonCardContent,
    IonChip,
    IonIcon,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
  ],
  templateUrl: './reconcile-result.component.html',
  styleUrl: './reconcile-result.component.scss',
})
export class ReconcileResultComponent {
  readonly result = input.required<ReconcileResult>();
  readonly receipts = input<Readonly<Record<string, CompareSideReceipt>>>({});
  /** With both, each record offers its instances' query view. */
  readonly projectRef = input<IProjectRef | undefined>();
  readonly queryId = input<string | undefined>();

  private readonly router = inject(Router);
  private readonly openRecords = signal<ReadonlySet<string>>(new Set());

  protected readonly tone = computed(() => statusTone(this.result().status));
  protected readonly label = computed(() => statusLabel(this.result().status));
  protected readonly explanation = computed(() =>
    statusExplanation(this.result().status),
  );
  protected readonly mode = computed(() => this.result().mode);
  protected readonly groupsOnly = computed(
    () => this.result().disclosure === 'groups-only',
  );
  protected readonly modeLine = computed(() => {
    const result = this.result();
    return result.mode === 'baseline'
      ? `Baseline: ${result.baseline} is authoritative; differences are attributed to the others.`
      : 'Consensus: values are grouped by agreement. The largest group is not assumed to be correct.';
  });

  /** Something was not read or not fully visible: an empty list is not proof of agreement. */
  private readonly incomplete = computed(() => {
    const result = this.result();
    return (
      result.status === 'inconclusive' ||
      result.status === 'partial' ||
      result.instances.some(
        (instance) => !!instance.unavailable || !!instance.driftColumns?.length,
      )
    );
  });

  protected readonly instances = computed((): readonly InstanceView[] => {
    const receipts = this.receipts();
    const incomplete = this.incomplete();
    return this.result().instances.map((instance) => {
      const counts = (
        [
          ['missing', instance.missing],
          ['extra', instance.extra],
          ['conflicting', instance.conflicts],
          ['expected', instance.expected],
          ['not judged', instance.inconclusive],
        ] as const
      )
        .filter(([, n]) => n > 0)
        .map(([name, n]) => `${n} ${name}`)
        .join(' · ');
      const limitedParts = [
        instance.rowsFiltered ? 'rows filtered by policy' : '',
        instance.hiddenColumns?.length
          ? `hidden columns: ${instance.hiddenColumns.join(', ')}`
          : '',
      ].filter(Boolean);
      return {
        instance,
        ...(instance.driftColumns?.length && instance.status === 'consistent'
          ? { tone: statusTone('partial'), label: statusLabel('partial') }
          : incomplete && instance.status === 'consistent'
            ? { tone: 'medium', label: 'Consistent with the others read' }
            : {
                tone: statusTone(instance.status),
                label: statusLabel(instance.status),
              }),
        counts,
        ...(instance.unavailable
          ? { unavailable: unavailableText(instance.unavailable) }
          : {}),
        drift: instance.driftColumns?.length
          ? `Not fully compared: ${instance.driftColumns.join(', ')} (schema differs)`
          : '',
        limited: policyLimited(instance),
        limitedTitle: limitedParts.join('; '),
        receipt: receipts[instance.instance.id],
      };
    });
  });

  protected readonly columns = computed(() =>
    this.result().columns.map((column) => ({
      column,
      types: Object.entries(column.types ?? {})
        .map(([instance, type]) => `${instance}: ${type}`)
        .join(', '),
    })),
  );

  protected readonly sections = computed((): readonly RecordSection[] => {
    const result = this.result();
    const neutral = 'None found among the databases that were read.';
    const incomplete = this.incomplete();
    const view = (
      kind: RecordClass,
      records: readonly RecordDiscrepancy[],
    ): readonly RecordView[] =>
      records.map((record, index) => ({
        id: `${kind}:${index}:${record.ordinal}`,
        key: formatKey(record.key, record.ordinal),
        summary: recordSummary(record, result.mode),
        record,
        fields: (record.fields ?? []).map((field) => ({
          field,
          policy: policyLabel(field.policy),
          groups: valueGroupViews(field, result.mode),
        })),
      }));
    return [
      {
        kind: 'unexpected',
        title: 'Unexpected differences',
        empty: incomplete
          ? neutral
          : 'No record differs in a way the rule does not allow.',
        total: result.summary.withUnexpected,
        records: view('unexpected', result.unexpected),
      },
      {
        kind: 'expected',
        title: 'Expected differences',
        empty: 'No allowed differences.',
        total: result.summary.withExpectedOnly,
        records: view('expected', result.expected),
      },
      {
        kind: 'inconclusive',
        title: 'Could not be judged',
        empty: incomplete
          ? neutral
          : 'Every record could be judged where it was read.',
        total: result.summary.withInconclusive,
        records: view('inconclusive', result.inconclusive),
      },
    ];
  });

  protected isOpen(id: string): boolean {
    return this.openRecords().has(id);
  }

  protected toggle(id: string): void {
    this.openRecords.update((open) => {
      const next = new Set(open);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected value(group: ValueGroupView): string {
    return group.group.value
      ? formatTypedValue(group.group.value)
      : 'Value withheld (groups only)';
  }

  /** The instance's query view: the saved query opened in that environment. */
  protected queryLink(instanceId: string): UrlTree | undefined {
    const ref = this.projectRef();
    const queryId = this.queryId();
    if (!ref || !queryId) return undefined;
    const href = projectPageHref(ref, ['query', queryId]);
    if (href === '/') return undefined;
    return this.router.parseUrl(
      withQuery(
        href,
        `id=${encodeURIComponent(queryId)}&env=${encodeURIComponent(instanceId)}`,
      ),
    );
  }
}
