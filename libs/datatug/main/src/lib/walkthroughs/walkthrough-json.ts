import {
  WalkthroughIssueCode,
  refuseWalkthrough,
} from './walkthrough-error';

/** Parser-safety guard, not a declaration-content limit. */
const MAX_JSON_DEPTH = 256;

export type WalkthroughJson =
  | { readonly kind: 'null' }
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'number'; readonly lexeme: string }
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'array'; readonly items: readonly WalkthroughJson[] }
  | { readonly kind: 'object'; readonly members: readonly WalkthroughJsonMember[] };

export interface WalkthroughJsonMember {
  readonly key: string;
  readonly value: WalkthroughJson;
}

export function jsonMember(
  value: WalkthroughJson,
  name: string,
): WalkthroughJson | undefined {
  if (value.kind !== 'object') return undefined;
  for (const member of value.members) {
    if (member.key === name) return member.value;
  }
  return undefined;
}

export function jsonHasMember(value: WalkthroughJson, name: string): boolean {
  return jsonMember(value, name) !== undefined;
}

export function jsonPointerChild(path: string, token: string): string {
  const escaped = token.replaceAll('~', '~0').replaceAll('/', '~1');
  return `${path}/${escaped}`;
}

export function jsonPointerIndex(path: string, index: number): string {
  return `${path}/${index}`;
}

/**
 * Decodes one JSON value with the strictness the declaration contract needs:
 * no duplicate keys after escape/surrogate normalization, no trailing data, no
 * unescaped controls and no lenient number spellings.
 *
 * `null` means the input did not decode; the caller reports invalid UTF-8.
 */
export function parseWalkthroughJson(text: string): WalkthroughJson {
  return new JsonParser(text).parse();
}

class JsonParser {
  private index = 0;

  constructor(private readonly text: string) {}

  parse(): WalkthroughJson {
    const value = this.value('', 0);
    this.skipSpace();
    if (this.index !== this.text.length) {
      refuseWalkthrough(
        WalkthroughIssueCode.trailingData,
        '',
        'trailing data after the JSON value',
      );
    }
    return value;
  }

  private value(path: string, depth: number): WalkthroughJson {
    if (depth > MAX_JSON_DEPTH) {
      refuseWalkthrough(
        WalkthroughIssueCode.invalidJson,
        path,
        'JSON nesting is too deep',
      );
    }
    this.skipSpace();
    if (this.index >= this.text.length) {
      refuseWalkthrough(
        WalkthroughIssueCode.invalidJson,
        path,
        'unexpected end of JSON',
      );
    }
    const char = this.text[this.index] as string;
    if (char === '{') return this.object(path, depth);
    if (char === '[') return this.array(path, depth);
    if (char === '"') {
      return { kind: 'string', value: this.stringValue(path) };
    }
    if (char === 't') return this.literal(path, 'true', true);
    if (char === 'f') return this.literal(path, 'false', false);
    if (char === 'n') return this.literal(path, 'null');
    if (char === '-' || (char >= '0' && char <= '9')) {
      return this.number(path);
    }
    refuseWalkthrough(
      WalkthroughIssueCode.invalidJson,
      path,
      'unexpected character in JSON',
    );
  }

  private object(path: string, depth: number): WalkthroughJson {
    this.index += 1;
    const members: WalkthroughJsonMember[] = [];
    const seen = new Set<string>();
    this.skipSpace();
    if (this.text[this.index] === '}') {
      this.index += 1;
      return { kind: 'object', members };
    }
    for (;;) {
      this.skipSpace();
      if (this.text[this.index] !== '"') {
        refuseWalkthrough(
          WalkthroughIssueCode.invalidJson,
          path,
          'expected an object key',
        );
      }
      const key = this.stringValue(path);
      const keyPath = jsonPointerChild(path, key);
      if (seen.has(key)) {
        refuseWalkthrough(
          WalkthroughIssueCode.duplicateKey,
          keyPath,
          'duplicate JSON object key',
        );
      }
      seen.add(key);
      this.skipSpace();
      if (this.text[this.index] !== ':') {
        refuseWalkthrough(
          WalkthroughIssueCode.invalidJson,
          keyPath,
          "expected ':' after an object key",
        );
      }
      this.index += 1;
      const value = this.value(keyPath, depth + 1);
      members.push({ key, value });
      this.skipSpace();
      const next = this.text[this.index];
      if (next === ',') {
        this.index += 1;
        continue;
      }
      if (next === '}') {
        this.index += 1;
        return { kind: 'object', members };
      }
      refuseWalkthrough(
        WalkthroughIssueCode.invalidJson,
        path,
        "expected ',' or '}' in an object",
      );
    }
  }

  private array(path: string, depth: number): WalkthroughJson {
    this.index += 1;
    const items: WalkthroughJson[] = [];
    this.skipSpace();
    if (this.text[this.index] === ']') {
      this.index += 1;
      return { kind: 'array', items };
    }
    for (let index = 0; ; index += 1) {
      items.push(this.value(jsonPointerIndex(path, index), depth + 1));
      this.skipSpace();
      const next = this.text[this.index];
      if (next === ',') {
        this.index += 1;
        continue;
      }
      if (next === ']') {
        this.index += 1;
        return { kind: 'array', items };
      }
      refuseWalkthrough(
        WalkthroughIssueCode.invalidJson,
        path,
        "expected ',' or ']' in an array",
      );
    }
  }

  private literal(
    path: string,
    spelling: string,
    boolean?: boolean,
  ): WalkthroughJson {
    if (!this.text.startsWith(spelling, this.index)) {
      refuseWalkthrough(
        WalkthroughIssueCode.invalidJson,
        path,
        'invalid JSON literal',
      );
    }
    this.index += spelling.length;
    if (spelling === 'null') return { kind: 'null' };
    return { kind: 'boolean', value: boolean === true };
  }

  private number(path: string): WalkthroughJson {
    const start = this.index;
    if (this.text[this.index] === '-') this.index += 1;
    const first = this.text[this.index];
    if (first === '0') {
      this.index += 1;
    } else if (first !== undefined && first >= '1' && first <= '9') {
      this.consumeDigits();
    } else {
      refuseWalkthrough(
        WalkthroughIssueCode.invalidJson,
        path,
        'invalid JSON number',
      );
    }
    if (this.text[this.index] === '.') {
      this.index += 1;
      if (!this.consumeDigits()) {
        refuseWalkthrough(
          WalkthroughIssueCode.invalidJson,
          path,
          'invalid JSON number fraction',
        );
      }
    }
    const exponent = this.text[this.index];
    if (exponent === 'e' || exponent === 'E') {
      this.index += 1;
      const sign = this.text[this.index];
      if (sign === '+' || sign === '-') this.index += 1;
      if (!this.consumeDigits()) {
        refuseWalkthrough(
          WalkthroughIssueCode.invalidJson,
          path,
          'invalid JSON number exponent',
        );
      }
    }
    return { kind: 'number', lexeme: this.text.slice(start, this.index) };
  }

  private consumeDigits(): boolean {
    const start = this.index;
    while (this.index < this.text.length) {
      const char = this.text[this.index] as string;
      if (char < '0' || char > '9') break;
      this.index += 1;
    }
    return this.index > start;
  }

  /**
   * Decodes one JSON string. Valid surrogate pairs become one code point;
   * unpaired surrogates become U+FFFD, matching the Go contract and the
   * repository's existing challenge strict-JSON treatment.
   */
  private stringValue(path: string): string {
    this.index += 1;
    let value = '';
    while (this.index < this.text.length) {
      const char = this.text[this.index] as string;
      if (char === '"') {
        this.index += 1;
        return value;
      }
      if (char === '\\') {
        this.index += 1;
        const escaped = this.text[this.index];
        if (escaped === undefined) {
          refuseWalkthrough(
            WalkthroughIssueCode.invalidJson,
            path,
            'unterminated JSON escape',
          );
        }
        switch (escaped) {
          case '"':
          case '\\':
          case '/':
            value += escaped;
            this.index += 1;
            break;
          case 'b':
            value += '\b';
            this.index += 1;
            break;
          case 'f':
            value += '\f';
            this.index += 1;
            break;
          case 'n':
            value += '\n';
            this.index += 1;
            break;
          case 'r':
            value += '\r';
            this.index += 1;
            break;
          case 't':
            value += '\t';
            this.index += 1;
            break;
          case 'u': {
            this.index += 1;
            const unit = this.readHex4(path);
            value += this.codeUnit(unit);
            break;
          }
          default:
            refuseWalkthrough(
              WalkthroughIssueCode.invalidJson,
              path,
              'invalid JSON escape',
            );
        }
        continue;
      }
      if (char.charCodeAt(0) < 0x20) {
        refuseWalkthrough(
          WalkthroughIssueCode.invalidJson,
          path,
          'unescaped control character in JSON string',
        );
      }
      value += char;
      this.index += 1;
    }
    refuseWalkthrough(
      WalkthroughIssueCode.invalidJson,
      path,
      'unterminated JSON string',
    );
  }

  private codeUnit(unit: number): string {
    if (unit >= 0xd800 && unit <= 0xdbff) {
      // A high surrogate consumes an immediately following low surrogate.
      if (this.text.startsWith('\\u', this.index)) {
        const low = this.peekHex4(this.index + 2);
        if (low !== undefined && low >= 0xdc00 && low <= 0xdfff) {
          this.index += 6;
          const codePoint =
            0x10000 + ((unit - 0xd800) << 10) + (low - 0xdc00);
          return String.fromCodePoint(codePoint);
        }
      }
      return '\ufffd';
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) return '\ufffd';
    return String.fromCharCode(unit);
  }

  private readHex4(path: string): number {
    const value = this.peekHex4(this.index);
    if (value === undefined) {
      refuseWalkthrough(
        WalkthroughIssueCode.invalidJson,
        path,
        'invalid \\u escape',
      );
    }
    this.index += 4;
    return value;
  }

  private peekHex4(offset: number): number | undefined {
    if (offset + 4 > this.text.length) return undefined;
    let value = 0;
    for (let index = offset; index < offset + 4; index += 1) {
      const char = this.text[index] as string;
      value <<= 4;
      if (char >= '0' && char <= '9') {
        value |= char.charCodeAt(0) - 0x30;
      } else if (char >= 'a' && char <= 'f') {
        value |= char.charCodeAt(0) - 0x57;
      } else if (char >= 'A' && char <= 'F') {
        value |= char.charCodeAt(0) - 0x37;
      } else {
        return undefined;
      }
    }
    return value;
  }

  private skipSpace(): void {
    while (this.index < this.text.length) {
      const char = this.text[this.index];
      if (char !== ' ' && char !== '\t' && char !== '\n' && char !== '\r') {
        return;
      }
      this.index += 1;
    }
  }
}
