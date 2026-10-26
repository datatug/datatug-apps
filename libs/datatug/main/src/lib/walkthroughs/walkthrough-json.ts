import {
  WalkthroughIssueCode,
  refuseWalkthrough,
} from './walkthrough-error';

export type WalkthroughJson =
  | { readonly kind: 'null'; readonly raw?: string }
  | { readonly kind: 'boolean'; readonly value: boolean; readonly raw?: string }
  | { readonly kind: 'number'; readonly lexeme: string; readonly raw?: string }
  | { readonly kind: 'string'; readonly value: string; readonly raw?: string }
  | {
      readonly kind: 'array';
      readonly items: readonly WalkthroughJson[];
      readonly raw?: string;
    }
  | {
      readonly kind: 'object';
      readonly members: readonly WalkthroughJsonMember[];
      readonly raw?: string;
    };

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

interface ObjectFrame {
  readonly kind: 'object';
  readonly start: number;
  readonly members: WalkthroughJsonMember[];
  readonly keys: Set<string>;
  pendingKey: string;
}

interface ArrayFrame {
  readonly kind: 'array';
  readonly start: number;
  readonly items: WalkthroughJson[];
}

type Frame = ObjectFrame | ArrayFrame;

/**
 * Decodes one JSON value with the strictness the declaration contract needs:
 * no duplicate keys after escape/surrogate normalization, no trailing data, no
 * unescaped controls and no lenient number spellings.
 *
 * Parsing is iterative with a container stack and a path-segment stack.
 * Nesting is bounded only by the 64 KiB input budget (the caller checks it),
 * never by an invented depth cap, and a deeply nested declaration does not
 * allocate a full path string per level. Paths are joined only for issues.
 */
export function parseWalkthroughJson(text: string): WalkthroughJson {
  return new JsonParser(text).parse();
}

class JsonParser {
  private index = 0;
  private readonly stack: Frame[] = [];
  private readonly segments: string[] = [];
  private root: WalkthroughJson | undefined;
  private expectKey = false;

  constructor(private readonly text: string) {}

  parse(): WalkthroughJson {
    for (;;) {
      this.skipSpace();
      if (this.expectKey) {
        const frame = this.stack[this.stack.length - 1];
        if (frame === undefined || frame.kind !== 'object') {
          refuseWalkthrough(
            WalkthroughIssueCode.invalidJson,
            this.currentPath(),
            'expected an object key',
          );
        }
        if (this.text[this.index] !== '"') {
          refuseWalkthrough(
            WalkthroughIssueCode.invalidJson,
            this.currentPath(),
            'expected an object key',
          );
        }
        const key = this.stringValue();
        if (frame.keys.has(key)) {
          refuseWalkthrough(
            WalkthroughIssueCode.duplicateKey,
            jsonPointerChild(this.currentPath(), key),
            'duplicate JSON object key',
          );
        }
        frame.keys.add(key);
        this.skipSpace();
        if (this.text[this.index] !== ':') {
          refuseWalkthrough(
            WalkthroughIssueCode.invalidJson,
            jsonPointerChild(this.currentPath(), key),
            "expected ':' after an object key",
          );
        }
        this.index += 1;
        this.skipSpace();
        frame.pendingKey = key;
        this.segments.push(key);
        this.expectKey = false;
      }

      if (this.index >= this.text.length) {
        refuseWalkthrough(
          WalkthroughIssueCode.invalidJson,
          this.currentPath(),
          'unexpected end of JSON',
        );
      }

      const char = this.text[this.index] as string;
      const start = this.index;
      if (char === '{') {
        const frame: ObjectFrame = {
          kind: 'object',
          start,
          members: [],
          keys: new Set<string>(),
          pendingKey: '',
        };
        this.index += 1;
        this.skipSpace();
        if (this.text[this.index] === '}') {
          this.index += 1;
          this.attach({
            kind: 'object',
            members: [],
            raw: this.text.slice(start, this.index),
          });
        } else {
          this.stack.push(frame);
          this.expectKey = true;
          continue;
        }
      } else if (char === '[') {
        const frame: ArrayFrame = { kind: 'array', start, items: [] };
        this.index += 1;
        this.skipSpace();
        if (this.text[this.index] === ']') {
          this.index += 1;
          this.attach({
            kind: 'array',
            items: [],
            raw: this.text.slice(start, this.index),
          });
        } else {
          this.stack.push(frame);
          this.segments.push('0');
          this.expectKey = false;
          continue;
        }
      } else if (char === '"') {
        const value = this.stringValue();
        this.attach({
          kind: 'string',
          value,
          raw: this.text.slice(start, this.index),
        });
      } else if (char === 't') {
        this.attach({
          ...this.literal('true', true),
          raw: this.text.slice(start, this.index),
        });
      } else if (char === 'f') {
        this.attach({
          ...this.literal('false', false),
          raw: this.text.slice(start, this.index),
        });
      } else if (char === 'n') {
        this.attach({
          ...this.literal('null'),
          raw: this.text.slice(start, this.index),
        });
      } else if (char === '-' || (char >= '0' && char <= '9')) {
        const value = this.number();
        this.attach({
          ...value,
          raw: this.text.slice(start, this.index),
        });
      } else {
        refuseWalkthrough(
          WalkthroughIssueCode.invalidJson,
          this.currentPath(),
          'unexpected character in JSON',
        );
      }

      if (this.afterValue()) {
        if (this.root === undefined) {
          refuseWalkthrough(
            WalkthroughIssueCode.invalidJson,
            '',
            'missing JSON value',
          );
        }
        return this.root;
      }
    }
  }

  private afterValue(): boolean {
    for (;;) {
      if (this.stack.length === 0) {
        this.skipSpace();
        if (this.index !== this.text.length) {
          refuseWalkthrough(
            WalkthroughIssueCode.trailingData,
            '',
            'trailing data after the JSON value',
          );
        }
        return true;
      }
      const frame = this.stack[this.stack.length - 1] as Frame;
      this.skipSpace();
      if (frame.kind === 'array') {
        const next = this.text[this.index];
        if (next === ',') {
          this.index += 1;
          this.popSegment();
          this.segments.push(String(frame.items.length));
          this.expectKey = false;
          return false;
        }
        if (next === ']') {
          this.index += 1;
          this.stack.pop();
          this.popSegment();
          this.attach({
            kind: 'array',
            items: frame.items,
            raw: this.text.slice(frame.start, this.index),
          });
          continue;
        }
        refuseWalkthrough(
          WalkthroughIssueCode.invalidJson,
          this.currentPath(),
          "expected ',' or ']' in an array",
        );
      }
      const next = this.text[this.index];
      if (next === ',') {
        this.index += 1;
        this.popSegment();
        this.expectKey = true;
        return false;
      }
      if (next === '}') {
        this.index += 1;
        this.stack.pop();
        this.popSegment();
        this.attach({
          kind: 'object',
          members: frame.members,
          raw: this.text.slice(frame.start, this.index),
        });
        continue;
      }
      refuseWalkthrough(
        WalkthroughIssueCode.invalidJson,
        this.currentPath(),
        "expected ',' or '}' in an object",
      );
    }
  }

  private attach(value: WalkthroughJson): void {
    if (this.stack.length === 0) {
      this.root = value;
      return;
    }
    const frame = this.stack[this.stack.length - 1] as Frame;
    if (frame.kind === 'array') {
      frame.items.push(value);
      return;
    }
    frame.members.push({ key: frame.pendingKey, value });
  }

  private popSegment(): void {
    if (this.segments.length > 0) this.segments.pop();
  }

  private currentPath(): string {
    let path = '';
    for (const segment of this.segments) {
      path = jsonPointerChild(path, segment);
    }
    return path;
  }

  private literal(spelling: string, boolean?: boolean): WalkthroughJson {
    if (!this.text.startsWith(spelling, this.index)) {
      refuseWalkthrough(
        WalkthroughIssueCode.invalidJson,
        this.currentPath(),
        'invalid JSON literal',
      );
    }
    this.index += spelling.length;
    if (spelling === 'null') return { kind: 'null' };
    return { kind: 'boolean', value: boolean === true };
  }

  private number(): WalkthroughJson {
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
        this.currentPath(),
        'invalid JSON number',
      );
    }
    if (this.text[this.index] === '.') {
      this.index += 1;
      if (!this.consumeDigits()) {
        refuseWalkthrough(
          WalkthroughIssueCode.invalidJson,
          this.currentPath(),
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
          this.currentPath(),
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
  private stringValue(): string {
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
            this.currentPath(),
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
            const unit = this.readHex4();
            value += this.codeUnit(unit);
            break;
          }
          default:
            refuseWalkthrough(
              WalkthroughIssueCode.invalidJson,
              this.currentPath(),
              'invalid JSON escape',
            );
        }
        continue;
      }
      if (char.charCodeAt(0) < 0x20) {
        refuseWalkthrough(
          WalkthroughIssueCode.invalidJson,
          this.currentPath(),
          'unescaped control character in JSON string',
        );
      }
      value += char;
      this.index += 1;
    }
    refuseWalkthrough(
      WalkthroughIssueCode.invalidJson,
      this.currentPath(),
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

  private readHex4(): number {
    const value = this.peekHex4(this.index);
    if (value === undefined) {
      refuseWalkthrough(
        WalkthroughIssueCode.invalidJson,
        this.currentPath(),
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
