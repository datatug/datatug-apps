import { IUserSpaceBrief } from '@sneat/auth-models';

export interface DatatugTeam {
  readonly id: string;
  readonly title: string;
  readonly type: string;
}

// Space type identifies an organization. groupKind identifies personal/social
// grouping and cannot distinguish a business from a household.
const organizationTypes = new Set([
  'team',
  'department',
  'company',
  'organization',
  'organisation',
  'business',
  'educator',
  'realtor',
]);

export function businessTeams(
  spaces:
    | Readonly<
        Record<
          string,
          Pick<IUserSpaceBrief, 'title'> & { readonly type: string }
        >
      >
    | undefined,
): readonly DatatugTeam[] {
  return Object.entries(spaces ?? {})
    .filter(([, space]) => organizationTypes.has(space.type))
    .map(([id, space]) => ({ id, title: space.title || id, type: space.type }))
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}
