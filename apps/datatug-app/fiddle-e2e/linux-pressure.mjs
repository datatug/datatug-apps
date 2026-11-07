/** Real cgroup-v2 observations for the current Linux process, never host-counter substitutes. */
import {
  readFile as readSystemFile,
  realpath as realSystemPath,
  stat as statSystemFile,
} from 'node:fs/promises';
import { posix } from 'node:path';

const eventKeys = {
  'memory.events': ['max', 'oom', 'oom_kill'],
  'pids.events': ['max'],
};
const metrics = [
  ...Object.keys(eventKeys),
  'memory.current',
  'memory.peak',
  'memory.max',
  'pids.current',
  'pids.peak',
  'pids.max',
];

export class PressureError extends Error {
  constructor(category, diagnostic) {
    super('Linux pressure monitor: ' + category);
    this.diagnostic = { ...diagnostic, category };
  }
}

export async function linuxPressure({
  readFile = readSystemFile,
  realpath = realSystemPath,
  stat = statSystemFile,
} = {}) {
  const diagnostic = {
    backend: 'cgroup-v2',
    membership: 'unknown',
    depth: null,
    mountSelection: 'unresolved',
    memoryController: 'unknown',
    pidsController: 'unknown',
  };
  const fail = (category) => {
    throw new PressureError(category, diagnostic);
  };
  const read = async (path, category) => {
    try {
      return await readFile(path, 'utf8');
    } catch {
      fail(category);
    }
  };
  const validPath = (path) =>
    path.startsWith('/') &&
    ![...path].some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    ) &&
    !path.split('/').some((part) => part === '.' || part === '..') &&
    posix.normalize(path) === path;
  const resolveScope = async () => {
    const membership = (
      await read('/proc/self/cgroup', 'membership-unavailable')
    )
      .split('\n')
      .filter((line) => line.startsWith('0::'));
    if (membership.length !== 1) fail('membership-ambiguous');
    const member = membership[0].slice(3);
    if (!validPath(member)) fail('membership-malformed');
    diagnostic.membership = member === '/' ? 'root' : 'nested';
    diagnostic.depth = member.split('/').filter(Boolean).length;
    const mounts = [];
    for (const line of (
      await read('/proc/self/mountinfo', 'mounts-unavailable')
    )
      .trim()
      .split('\n')) {
      const parts = line.split(' - ');
      if (parts.length !== 2 || parts[1].split(' ')[0] !== 'cgroup2') continue;
      const fields = parts[0].split(' ');
      if (fields.length < 6) fail('mount-malformed');
      const decode = (field) =>
        field.replace(/\\([0-7]{3})/g, (_, octal) =>
          String.fromCharCode(parseInt(octal, 8)),
        );
      const root = decode(fields[3]),
        mount = decode(fields[4]);
      if (!validPath(root) || !validPath(mount)) fail('mount-malformed');
      // A namespace-root membership addresses the visible mount root itself.
      const relative =
        member === '/'
          ? ''
          : root === '/'
            ? member.slice(1)
            : member === root
              ? ''
              : member.startsWith(root + '/')
                ? member.slice(root.length + 1)
                : undefined;
      if (relative !== undefined)
        mounts.push({
          directory: posix.join(mount, relative),
          member,
          root,
          mount,
          mountID: fields[0],
          device: fields[2],
        });
    }
    if (mounts.length !== 1) {
      diagnostic.mountSelection = mounts.length ? 'ambiguous' : 'unavailable';
      fail('mount-selection-failed');
    }
    diagnostic.mountSelection = 'unique';
    const selected = mounts[0];
    try {
      const canonical = await realpath(selected.directory);
      const metadata = await stat(selected.directory, { bigint: true });
      if (!metadata.isDirectory()) fail('scope-unavailable');
      return {
        ...selected,
        canonical,
        dev: String(metadata.dev),
        inode: String(metadata.ino),
      };
    } catch {
      fail('scope-unavailable');
    }
  };
  const pinned = await resolveScope();
  const directory = pinned.directory;
  let previous, samplingFailure;
  const sample = async () => {
    if (samplingFailure) throw samplingFailure;
    try {
      // Refuse migration, remount, symlink retargeting or cgroup replacement, even
      // if the previously selected leaf still exposes unchanged healthy counters.
      const current = await resolveScope();
      if (JSON.stringify(current) !== JSON.stringify(pinned))
        fail('scope-changed');
      const values = {};
      for (const name of metrics) {
        let raw;
        try {
          raw = (await readFile(posix.join(directory, name), 'utf8')).trim();
        } catch {
          if (name === 'memory.events')
            diagnostic.memoryController = 'unavailable';
          if (name === 'pids.events') diagnostic.pidsController = 'unavailable';
          fail('metric-unavailable');
        }
        if (eventKeys[name]) {
          const counters = {};
          for (const line of raw.split('\n')) {
            const match = /^([a-z_]+) (\d+)$/.exec(line);
            if (
              !match ||
              Object.hasOwn(counters, match[1]) ||
              !Number.isSafeInteger(Number(match[2]))
            )
              fail('counter-malformed');
            counters[match[1]] = Number(match[2]);
          }
          if (eventKeys[name].some((key) => !Object.hasOwn(counters, key)))
            fail('counter-missing');
          values[name] = counters;
          diagnostic[
            name === 'memory.events' ? 'memoryController' : 'pidsController'
          ] = 'available';
        } else {
          if (!(name.endsWith('.max') && raw === 'max') && !/^\d+$/.test(raw))
            fail('limit-malformed');
          values[name] = raw;
        }
      }
      const next = { diagnostic: { ...diagnostic }, values };
      if (previous) assertNoPressure(previous, next);
      previous = next;
      return next;
    } catch (error) {
      samplingFailure = error;
      throw error;
    }
  };
  return { sample };
}

export function assertNoPressure(before, after) {
  for (const [name, keys] of Object.entries(eventKeys)) {
    const first = before.values[name],
      last = after.values[name];
    if (
      !first ||
      !last ||
      Object.keys(first).length !== Object.keys(last).length
    )
      throw new PressureError('counter-set-changed', after.diagnostic);
    for (const key of Object.keys(first)) {
      if (!Object.hasOwn(last, key) || last[key] < first[key])
        throw new PressureError('counter-reset', after.diagnostic);
      if (
        (keys.includes(key) || key === 'oom_group_kill') &&
        last[key] !== first[key]
      )
        throw new PressureError('resource-pressure', after.diagnostic);
    }
  }
}
