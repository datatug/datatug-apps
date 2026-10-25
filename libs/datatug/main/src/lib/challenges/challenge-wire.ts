import type { ChallengeManifest } from './challenge-contract';

/**
 * Canonical Go wire serialization of a validated challenge manifest.
 *
 * Core's `Open` hashes `json.Marshal(manifest)` after strict decoding, not the
 * submitted JSON text. Reproducing that byte stream here is required for the
 * `definitionDigest` to agree with Core: struct field order, `omitempty`
 * rules, Go's HTML escaping (`<`, `>`, `&`, U+2028, U+2029), sorted map keys
 * and Go's float formatting. A decoded-but-nil slice still marshals as `null`
 * because `hints` and `referenceSolutions` have no `omitempty` tag, so the raw
 * wire presence is preserved while loading.
 *
 * The writer works on the raw parsed object because that is the only place the
 * nil-versus-empty distinction survives. A normalized manifest is accepted as
 * a fallback for callers that construct one directly.
 */

type JsonObject = Record<string, unknown>;

const hasOwn = (value: JsonObject, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

function quote(value: string): string {
  let result = '"';
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    switch (code) {
      case 0x22:
        result += '\\"';
        continue;
      case 0x5c:
        result += '\\\\';
        continue;
      case 0x08:
        result += '\\b';
        continue;
      case 0x0c:
        result += '\\f';
        continue;
      case 0x0a:
        result += '\\n';
        continue;
      case 0x0d:
        result += '\\r';
        continue;
      case 0x09:
        result += '\\t';
        continue;
      case 0x3c:
        result += '\\u003c';
        continue;
      case 0x3e:
        result += '\\u003e';
        continue;
      case 0x26:
        result += '\\u0026';
        continue;
      case 0x2028:
        result += '\\u2028';
        continue;
      case 0x2029:
        result += '\\u2029';
        continue;
      default:
        break;
    }
    if (code < 0x20) {
      result += `\\u${code.toString(16).padStart(4, '0')}`;
      continue;
    }
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        result += value[index] + value[index + 1];
        index += 1;
        continue;
      }
      // Go decodes a lone surrogate (invalid UTF-8) to U+FFFD and marshals it
      // as the literal UTF-8 replacement scalar, not as a `\ufffd` escape.
      result += '\ufffd';
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      result += '\ufffd';
      continue;
    }
    result += value[index];
  }
  return `${result}"`;
}

/** Go's `encoding/json` float64 formatting, including negative zero. */
function number(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error('cannot canonicalize a non-finite number');
  }
  if (Object.is(value, -0)) return '-0';
  return JSON.stringify(value);
}

const integer = (value: unknown): string => String(value);
const flag = (value: unknown): string => (value === true ? 'true' : 'false');
const text = (value: unknown): string => quote(String(value));
const list = (value: readonly unknown[], item: (entry: unknown) => string): string =>
  `[${value.map(item).join(',')}]`;
const object = (
  fields: readonly (readonly [string, string] | undefined)[],
): string =>
  `{${fields
    .filter((field): field is readonly [string, string] => field !== undefined)
    .map(([key, value]) => `${quote(key)}:${value}`)
    .join(',')}}`;

function asObject(value: unknown): JsonObject {
  return value as JsonObject;
}

function typedValue(value: JsonObject): string {
  const type = value['type'];
  let body: string;
  switch (type) {
    case 'number':
      body = number(value['value'] as number);
      break;
    case 'null':
      body = 'null';
      break;
    case 'boolean':
      body = flag(value['value']);
      break;
    default:
      body = text(value['value']);
      break;
  }
  return `{"type":${text(type)},"value":${body}}`;
}

function column(value: JsonObject): string {
  return object([
    ['name', text(value['name'])],
    ['type', text(value['type'])],
    value['primaryKey'] === true ? ['primaryKey', 'true'] : undefined,
    value['notNull'] === true ? ['notNull', 'true'] : undefined,
    typeof value['collation'] === 'string' && value['collation'] !== ''
      ? ['collation', text(value['collation'])]
      : undefined,
  ]);
}

const row = (value: unknown): string =>
  list(value as readonly JsonObject[], (cell) => typedValue(asObject(cell)));
const rows = (value: unknown): string => list(value as readonly unknown[], row);
const columns = (value: unknown): string =>
  list(value as readonly unknown[], (entry) => column(asObject(entry)));

function tableExpectation(value: JsonObject): string {
  return object([
    ['name', text(value['name'])],
    ['columns', columns(value['columns'])],
    ['rows', rows(value['rows'])],
  ]);
}

function invariant(value: JsonObject): string {
  return object([
    ['id', text(value['id'])],
    ['kind', text(value['kind'])],
    ['table', text(value['table'])],
    ['groupBy', list(value['groupBy'] as readonly unknown[], text)],
    ['column', text(value['column'])],
    ['description', text(value['description'])],
  ]);
}

function oracle(value: JsonObject): string {
  if (value['kind'] === 'result') {
    return object([
      ['kind', text('result')],
      ['columns', columns(value['columns'])],
      ['rows', rows(value['rows'])],
      ['ordering', text(value['ordering'])],
      value['requireColumnNames'] === true
        ? ['requireColumnNames', 'true']
        : undefined,
      typeof value['numericTolerance'] === 'string' &&
      value['numericTolerance'] !== ''
        ? ['numericTolerance', text(value['numericTolerance'])]
        : undefined,
    ]);
  }
  const invariants = value['invariants'];
  return object([
    ['kind', text('final-state')],
    ['tables', list(value['tables'] as readonly unknown[], (entry) => tableExpectation(asObject(entry)))],
    Array.isArray(invariants) && invariants.length > 0
      ? ['invariants', list(invariants, (entry) => invariant(asObject(entry)))]
      : undefined,
  ]);
}

function binding(value: JsonObject): string {
  return object([
    ['input', text(value['input'])],
    typeof value['fromInput'] === 'string' && value['fromInput'] !== ''
      ? ['fromInput', text(value['fromInput'])]
      : undefined,
    typeof value['part'] === 'string' && value['part'] !== ''
      ? ['part', text(value['part'])]
      : undefined,
    typeof value['fromColumn'] === 'string' && value['fromColumn'] !== ''
      ? ['fromColumn', text(value['fromColumn'])]
      : undefined,
  ]);
}

function validator(value: JsonObject): string {
  return object([
    ['id', text(value['id'])],
    typeof value['validatorId'] === 'string' && value['validatorId'] !== ''
      ? ['validatorId', text(value['validatorId'])]
      : undefined,
    ['scope', text(value['scope'])],
    ['kind', text(value['kind'])],
    ['severity', text(value['severity'])],
    typeof value['field'] === 'string' && value['field'] !== ''
      ? ['field', text(value['field'])]
      : undefined,
    typeof value['otherField'] === 'string' && value['otherField'] !== ''
      ? ['otherField', text(value['otherField'])]
      : undefined,
    hasOwn(value, 'expected') && value['expected'] !== undefined
      ? ['expected', typedValue(asObject(value['expected']))]
      : undefined,
    typeof value['checkId'] === 'string' && value['checkId'] !== ''
      ? ['checkId', text(value['checkId'])]
      : undefined,
    Array.isArray(value['bindings']) && value['bindings'].length > 0
      ? [
          'bindings',
          list(value['bindings'], (entry) => binding(asObject(entry))),
        ]
      : undefined,
    typeof value['onUnavailable'] === 'string' && value['onUnavailable'] !== ''
      ? ['onUnavailable', text(value['onUnavailable'])]
      : undefined,
  ]);
}

function selections(value: unknown): string {
  if (value === undefined || value === null) return 'null';
  const map = asObject(value);
  const keys = Object.keys(map).sort();
  return `{${keys
    .map((key) => `${quote(key)}:${list(map[key] as readonly unknown[], text)}`)
    .join(',')}}`;
}

function structuredAnswer(value: unknown): string {
  if (value === undefined || value === null) return 'null';
  return `{"selections":${selections(asObject(value)['selections'])}}`;
}

function structuredField(value: JsonObject): string {
  return object([
    ['id', text(value['id'])],
    ['label', text(value['label'])],
    ['cardinality', text(value['cardinality'])],
    ['required', flag(value['required'])],
    typeof value['minSelections'] === 'number' && value['minSelections'] !== 0
      ? ['minSelections', integer(value['minSelections'])]
      : undefined,
    typeof value['maxSelections'] === 'number' && value['maxSelections'] !== 0
      ? ['maxSelections', integer(value['maxSelections'])]
      : undefined,
    [
      'options',
      list(value['options'] as readonly unknown[], (entry) => {
        const option = asObject(entry);
        return object([
          ['id', text(option['id'])],
          ['label', text(option['label'])],
        ]);
      }),
    ],
  ]);
}

function checkAnswer(value: JsonObject): string {
  return object([
    ['queryId', text(value['queryId'])],
    ['expectation', validator(asObject(value['expectation']))],
  ]);
}

function referenceAnswer(value: JsonObject): string {
  return object([
    typeof value['sql'] === 'string' && value['sql'] !== ''
      ? ['sql', text(value['sql'])]
      : undefined,
    value['structured'] !== undefined
      ? ['structured', structuredAnswer(value['structured'])]
      : undefined,
    value['checkDefinition'] !== undefined
      ? ['checkDefinition', checkAnswer(asObject(value['checkDefinition']))]
      : undefined,
  ]);
}

function part(value: JsonObject): string {
  const sql = value['sql'];
  const structured = value['structured'];
  const checkDefinition = value['checkDefinition'];
  return object([
    ['id', text(value['id'])],
    ['title', text(value['title'])],
    ['required', flag(value['required'])],
    ['answerKind', text(value['answerKind'])],
    sql !== undefined
      ? [
          'sql',
          object([
            [
              'cases',
              list(asObject(sql)['cases'] as readonly unknown[], (entry) => {
                const item = asObject(entry);
                return object([
                  ['fixture', text(item['fixture'])],
                  ['oracle', oracle(asObject(item['oracle']))],
                ]);
              }),
            ],
          ]),
        ]
      : undefined,
    structured !== undefined
      ? [
          'structured',
          object([
            [
              'fields',
              list(
                asObject(structured)['fields'] as readonly unknown[],
                (entry) => structuredField(asObject(entry)),
              ),
            ],
            ['expected', structuredAnswer(asObject(structured)['expected'])],
          ]),
        ]
      : undefined,
    checkDefinition !== undefined
      ? [
          'checkDefinition',
          object([
            [
              'queryIds',
              list(asObject(checkDefinition)['queryIds'] as readonly unknown[], text),
            ],
            [
              'expectation',
              validator(asObject(asObject(checkDefinition)['expectation'])),
            ],
            [
              'cases',
              list(
                asObject(checkDefinition)['cases'] as readonly unknown[],
                (entry) => {
                  const item = asObject(entry);
                  return object([
                    ['fixture', text(item['fixture'])],
                    ['expectedOutcome', text(item['expectedOutcome'])],
                  ]);
                },
              ),
            ],
          ]),
        ]
      : undefined,
  ]);
}

/**
 * Serializes the raw parsed manifest object exactly as Go marshals the decoded
 * `challenge.Manifest`. Call only after strict validation, so required arrays
 * and objects are present.
 */
export function canonicalManifestWireJson(root: JsonObject): string {
  const hints = hasOwn(root, 'hints')
    ? list(root['hints'] as readonly unknown[], (entry) => {
        const hint = asObject(entry);
        return object([
          ['id', text(hint['id'])],
          ['text', text(hint['text'])],
        ]);
      })
    : 'null';
  const references = hasOwn(root, 'referenceSolutions')
    ? list(root['referenceSolutions'] as readonly unknown[], (entry) => {
        const reference = asObject(entry);
        return object([
          ['partId', text(reference['partId'])],
          ['answer', referenceAnswer(asObject(reference['answer']))],
        ]);
      })
    : 'null';
  const engine = asObject(root['engine']);
  const suite = asObject(root['fixtureSuite']);
  const schema = asObject(root['visibleSchema']);
  return object([
    ['schemaVersion', integer(root['schemaVersion'])],
    ['gradingVersion', text(root['gradingVersion'])],
    ['challengeId', text(root['challengeId'])],
    ['revision', integer(root['revision'])],
    ['title', text(root['title'])],
    ['objective', text(root['objective'])],
    ['difficulty', text(root['difficulty'])],
    ['dialect', text(root['dialect'])],
    ['allowedOperation', text(root['allowedOperation'])],
    ['timing', text(root['timing'])],
    [
      'engine',
      object([
        ['package', text(engine['package'])],
        ['version', text(engine['version'])],
        ['sqliteVersion', text(engine['sqliteVersion'])],
      ]),
    ],
    [
      'fixtureSuite',
      object([
        ['id', text(suite['id'])],
        [
          'fixtures',
          list(suite['fixtures'] as readonly unknown[], (entry) => {
            const fixture = asObject(entry);
            return object([
              ['id', text(fixture['id'])],
              ['label', text(fixture['label'])],
              ['sha256', text(fixture['sha256'])],
              ['bytes', integer(fixture['bytes'])],
              ['runs', integer(fixture['runs'])],
            ]);
          }),
        ],
      ]),
    ],
    [
      'visibleSchema',
      object([
        [
          'tables',
          list(schema['tables'] as readonly unknown[], (entry) => {
            const table = asObject(entry);
            return object([
              ['name', text(table['name'])],
              ['columns', columns(table['columns'])],
            ]);
          }),
        ],
      ]),
    ],
    ['parts', list(root['parts'] as readonly unknown[], (entry) => part(asObject(entry)))],
    ['hints', hints],
    ['referenceSolutions', references],
  ]);
}

const canonicalProofs = new WeakMap<object, string>();

/** Records the wire-derived canonical bytes for a loaded manifest. */
export function recordCanonicalManifestJson(
  manifest: ChallengeManifest,
  canonical: string,
): void {
  canonicalProofs.set(manifest, canonical);
}

/**
 * Returns the canonical bytes of a validated manifest. A manifest produced by
 * `loadChallengeManifest` carries the exact raw-wire proof; a directly built
 * manifest falls back to the normalized object (optional slices are then
 * present as empty arrays).
 */
export function canonicalManifestJson(manifest: ChallengeManifest): string {
  const proof = canonicalProofs.get(manifest);
  if (proof !== undefined) return proof;
  return canonicalManifestWireJson(manifest as unknown as JsonObject);
}

export function canonicalManifestBytes(manifest: ChallengeManifest): Uint8Array {
  return new TextEncoder().encode(canonicalManifestJson(manifest));
}
