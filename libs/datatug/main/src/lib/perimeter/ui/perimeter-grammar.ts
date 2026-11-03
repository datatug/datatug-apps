import { AccessState } from '../../data-access/data-access.models';
import { AnswerEnforcement, DisplayState } from './perimeter.models';

/** Permission grammar (admin-ux.md section 2): every permission shows icon plus label, never colour alone. */
export interface PermissionGrammar {
  readonly icon: string;
  readonly label: string;
  readonly aria: string;
  /** Extra always-visible note, for example Raw SQL scope. */
  readonly note?: string;
}

export const PERMISSION_GRAMMAR: Readonly<Record<string, PermissionGrammar>> = {
  'data.read': { icon: 'eye-outline', label: 'Read', aria: 'Read' },
  'data.insert': {
    icon: 'add-circle-outline',
    label: 'Insert',
    aria: 'Insert',
  },
  'data.update': { icon: 'create-outline', label: 'Update', aria: 'Update' },
  'data.delete': { icon: 'trash-outline', label: 'Delete', aria: 'Delete' },
  'data.write': {
    icon: 'layers-outline',
    label: 'Write (I+U+D)',
    aria: 'Write (insert, update, delete)',
  },
  'data.reveal': {
    icon: 'key-outline',
    label: 'Reveal fields',
    aria: 'Reveal fields',
  },
  'query.tugql': { icon: 'code-outline', label: 'TugQL', aria: 'TugQL' },
  'query.raw': {
    icon: 'warning-outline',
    label: 'Raw SQL',
    aria: 'Raw SQL',
    note: 'connection-wide; DataTug cannot narrow it',
  },
};

/** The three permissions an aggregate `data.write` is displayed as. */
export const WRITE_MEMBERS: readonly string[] = [
  'data.insert',
  'data.update',
  'data.delete',
];

/** Fallback for a permission the UI does not know: explicit, never rendered as allowed. */
export const UNKNOWN_PERMISSION_ICON = 'help-circle-outline';

export interface StateGrammar {
  readonly icon: string;
  readonly label: string;
  /** Denied is a struck-through outline glyph. */
  readonly struck?: boolean;
}

/** Display states by shape and text as well as colour. */
export const DISPLAY_STATE_GRAMMAR: Readonly<
  Record<DisplayState, StateGrammar>
> = {
  allowed: { icon: 'checkmark-circle', label: 'Allowed' },
  denied: { icon: 'close-circle-outline', label: 'Denied', struck: true },
  protected: { icon: 'lock-closed', label: 'Protected' },
  'not-enforceable': {
    icon: 'help-circle-outline',
    label: 'Not enforceable here',
  },
  unknown: { icon: 'alert-circle-outline', label: 'Unknown' },
};

export const ENFORCEMENT_LABEL: Readonly<Record<AnswerEnforcement, string>> = {
  server: 'Server-enforced',
  'honest-client': 'Honest client only',
  none: 'Not controlled',
};

/** Shown when an answer carries no (or an unrecognised) enforcement value: never implied to be enforced. */
export const ENFORCEMENT_MISSING_LABEL = 'Enforcement unknown';

/** Grant lifecycle states, as the server's `effectiveState` reports them. */
export const GRANT_STATE_GRAMMAR: Readonly<Record<AccessState, StateGrammar>> =
  {
    requested: { icon: 'hourglass-outline', label: 'Requested' },
    approved: { icon: 'checkmark-circle', label: 'Approved' },
    refused: { icon: 'close-circle-outline', label: 'Refused' },
    withdrawn: { icon: 'arrow-undo-outline', label: 'Withdrawn' },
    revoked: { icon: 'ban-outline', label: 'Revoked' },
    expired: { icon: 'time-outline', label: 'Expired' },
  };

/** Fallback for a state the UI does not know. */
export const UNKNOWN_GRANT_STATE: StateGrammar = {
  icon: 'alert-circle-outline',
  label: 'Unknown state',
};

export const BASIS_UNAVAILABLE_TEXT = 'Basis unavailable: treated as no access';
