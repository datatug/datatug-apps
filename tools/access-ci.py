#!/usr/bin/env python3
"""Own one disposable Linux access journey; never upload raw auth/process logs.

`dbus-run-session -- python3 tools/access-ci.py run` owns the session bus.
Only the CI job runs services. `self-test` uses no ports, daemons or Node.
"""
import argparse
import errno
import hashlib
import io
import json
import os
from pathlib import Path
import secrets
import shlex
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch
from urllib.request import urlopen

PORTS = (19000, 19001, 19443, 19199, 19180, 19440, 19450, 9150)
CLOUD = 'c122889a0cf0e32f3cf5c0352b6c62520319e2d8'
RULES = '1d7680a1e73dfd05fc9f93a00baa93842725d0b5'
ROOT = Path(__file__).resolve().parent.parent


class StageError(RuntimeError):
    """Only constant, non-secret stage labels may be printed."""


def require(condition, stage):
    if not condition:
        raise StageError(stage)


def redact(value):
    """Preserve report structure/counts/error presence; retain no string value."""
    if isinstance(value, str):
        return '[redacted]'
    if isinstance(value, dict):
        return {key: redact(item) for key, item in value.items()}
    if isinstance(value, list):
        return [redact(item) for item in value]
    return value


def report_passes(report):
    stats = report.get('stats', {})
    return (type(stats.get('expected')) is int and stats['expected'] >= 1
            and all(type(stats.get(key)) is int and stats[key] == 0
                    for key in ('skipped', 'unexpected', 'flaky'))
            and report.get('errors') == [])


def ports_free():
    for port in PORTS:
        try:
            with socket.socket() as connection:
                connection.settimeout(0.1)
                # Only a definite refusal proves this listener absent.
                if connection.connect_ex(('127.0.0.1', port)) != errno.ECONNREFUSED:
                    return False
        except OSError:
            # Permission, timeout and unknown failures cannot prove cleanup.
            return False
    return True


def await_condition(predicate, seconds, stage):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.2)
    raise StageError(stage)


class Owned:
    """Direct Popen handle and optional new session, never a discovered PID.

    Raw streams are drained and discarded. Only fixed non-secret markers become
    booleans. Reader memory is bounded even for a child emitting no newlines.
    """
    def __init__(self, args, *, env, cwd, group=False, password=None):
        self.group = group
        self.flags = {'go_pass': False, 'go_fail': False, 'go_skip': False,
                      'script_pass': False, 'shutdown': False}
        self.reader = None
        # prlimit execs the child (same PID/group). No thread-unsafe preexec_fn,
        # and the limit is inherited by emulators, Go, Playwright and the CLI.
        command = ['prlimit', '--nproc=512:512', '--', *args] if group else args
        self.process = subprocess.Popen(
            command, cwd=cwd, env=env, start_new_session=group,
            stdin=subprocess.PIPE if password is not None else subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        try:
            self.reader = threading.Thread(target=self.drain, daemon=True)
            self.reader.start()
            if password is not None:
                self.process.stdin.write(password)
                self.process.stdin.close()
        except BaseException:
            # The caller has not received this owner yet. Discharge custody
            # here even if reader creation/start or password write/close fails.
            try:
                self.stop()
            except BaseException:
                raise StageError('owned-child-setup-and-cleanup-failed') from None
            raise StageError('owned-child-setup-failed') from None

    def drain(self):
        tail = b''
        while True:
            block = self.process.stdout.read1(4096)
            if not block:
                break
            tail = (tail + block)[-8192:]
            text = tail.decode('utf8', 'replace')
            self.flags['go_pass'] |= '--- PASS: TestAccessDemoServer (' in text
            self.flags['go_fail'] |= '--- FAIL: TestAccessDemoServer' in text
            self.flags['go_skip'] |= '--- SKIP: TestAccessDemoServer' in text
            self.flags['script_pass'] |= 'Script exited successfully (code 0)' in text
            self.flags['shutdown'] |= 'Shutting down emulators.' in text
        self.process.stdout.close()

    def wait(self, seconds):
        result = self.process.wait(timeout=seconds)
        self.join_reader('owned-output-pipe-not-closed')
        return result

    def join_reader(self, stage):
        # ident stays None for a Thread.start failure. Joining that unstarted
        # thread raises and must never prevent terminating/reaping the child.
        if self.reader is not None and self.reader.ident is not None:
            self.reader.join(timeout=5)
            require(not self.reader.is_alive(), stage)

    def close_pipes(self):
        for name in ('stdin', 'stdout', 'stderr'):
            stream = getattr(self.process, name, None)
            if stream is not None:
                try:
                    stream.close()
                except (OSError, ValueError):
                    # A failed stdin write/flush can fail again on close; the
                    # other descriptors still have to be closed.
                    pass

    def stop(self):
        # A successfully exited group leader can still have descendants. Keep
        # its exclusively created process group until all children are gone.
        def send(sig):
            try:
                if self.group:
                    os.killpg(self.process.pid, sig)
                elif self.process.poll() is None:
                    self.process.send_signal(sig)
            except ProcessLookupError:
                pass
        send(signal.SIGTERM)
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            pass
        send(signal.SIGKILL)
        self.process.wait(timeout=5)
        self.join_reader('owned-cleanup-pipe-not-closed')
        self.close_pipes()
        if self.group:
            def gone():
                try:
                    os.killpg(self.process.pid, 0)
                    return False
                except ProcessLookupError:
                    return True
            await_condition(gone, 10, 'owned-process-group-not-empty')


def clean_environment():
    # Build-only private repo credentials never reach the browser/fixture.
    return {key: value for key, value in os.environ.items()
            if not (key in ('GH_TOKEN', 'GITHUB_TOKEN', 'GOOGLE_APPLICATION_CREDENTIALS')
                    or key.startswith('GIT_CONFIG_'))}


def stop_owned(owner):
    if owner is None:
        return True
    try:
        owner.stop()
        return True
    except Exception:
        # Attempt every other owned child's cleanup even when this one fails.
        return False


def headed_playwright_command():
    require(all(shutil.which(name) for name in ('xvfb-run', 'Xvfb', 'xauth')),
            'headed-browser-prerequisite-missing')
    return ['xvfb-run', '-a', '--server-args=-screen 0 1280x1024x24 -nolisten tcp',
            'pnpm', 'nx', 'run', 'datatug-app:e2e-access', '--skip-nx-cache']


def inside():
    private = Path(os.environ['DATATUG_ACCESS_PRIVATE_DIR'])
    report = Path(os.environ['DATATUG_ACCESS_REPORT_DIR'])
    env = clean_environment()
    env.update(DATATUG_ACCESS_DEMO_SERVER='owned-loopback-only',
               DATATUG_ACCESS_DEMO_DIST=str(ROOT / 'dist/apps/datatug-app/browser'),
               DATATUG_ACCESS_DEMO_CA_OUT=str(private / 'fixture-ca.pem'),
               DATATUG_ACCESS_CA=str(private / 'fixture-ca.pem'),
               GOMAXPROCS='2', NX_DAEMON='false', NX_PARALLEL='1',
               NODE_OPTIONS='--max-old-space-size=1536', TMPDIR=str(private))
    play_command = headed_playwright_command()
    fixture = Owned([os.environ['DATATUG_ACCESS_FIXTURE'],
                     '-test.run=^TestAccessDemoServer$', '-test.count=1',
                     '-test.timeout=12m', '-test.v'], env=env, cwd=private)
    play = None
    result = {'fixturePass': False, 'playwrightPass': False, 'cleanupPass': False,
              'fixturePid': fixture.process.pid}
    try:
        def ready():
            require(fixture.process.poll() is None, 'fixture-exited-before-ready')
            try:
                with urlopen('http://localhost:19000/access-fixture-info', timeout=1) as response:
                    scope = json.load(response)
                return (private / 'fixture-ca.pem').is_file() and set(scope) == {'spaceID', 'projectId', 'connectionId'}
            except (OSError, ValueError):
                return False
        await_condition(ready, 90, 'fixture-readiness-timeout')
        # Inherit the outer Firebase owner's exclusive group and512process cap.
        # xvfb-run cleans its exact Xvfb PID on normal command exit; outer group
        # TERM/KILL remains the authority if this inner owner exits abnormally.
        # Starting a new session here would escape that outer cleanup fence.
        play = Owned(play_command, env=env, cwd=ROOT)
        require(play.wait(360) == 0, 'browser-cli-journey-failed')
        raw_report = json.loads((private / 'playwright.json').read_text())
        # The existing shared oracle also runs; no auth-bearing report content
        # is printed. Our structural sanitized copy retains failures as failures.
        oracle = subprocess.run(['node', str(ROOT / 'tools/assert-playwright-report.mjs'),
                                 str(private / 'playwright.json'), '1'],
                                env=env, cwd=ROOT, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, timeout=10)
        (report / 'playwright.json').write_text(json.dumps(redact(raw_report), indent=2) + '\n')
        require(oracle.returncode == 0 and report_passes(raw_report), 'playwright-report-not-passing')
        result['playwrightPass'] = True
    finally:
        play_clean = stop_owned(play)
        try:
            if fixture.process.poll() is None:
                fixture.process.send_signal(signal.SIGINT)
            code = fixture.wait(30)
            result['fixturePass'] = (code == 0 and fixture.flags['go_pass']
                                     and not fixture.flags['go_skip'] and not fixture.flags['go_fail'])
        finally:
            result['cleanupPass'] = stop_owned(fixture) and play_clean
            (report / 'inside.json').write_text(json.dumps(result, indent=2) + '\n')
        # Preserve the failed report without copying any raw diagnostic strings.
        raw = private / 'playwright.json'
        if raw.exists():
            (report / 'playwright.json').write_text(json.dumps(redact(json.loads(raw.read_text())), indent=2) + '\n')
    require(result['fixturePass'], 'native-fixture-did-not-pass-unchanged-checks')
    require(result['cleanupPass'], 'native-owned-child-cleanup-failed')


def run():
    require(sys.platform == 'linux', 'linux-owned-runner-required')
    require(bool(os.environ.get('DBUS_SESSION_BUS_ADDRESS')), 'private-dbus-session-required')
    require(ports_free(), 'reserved-port-already-in-use')
    rules = Path(os.environ['DATATUG_ACCESS_RULES']).resolve()
    data = rules.read_bytes()
    blob = hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()
    require(blob == RULES, 'firebase-full-rules-pin-mismatch')
    report = ROOT / 'coverage/apps/datatug-access'
    report.mkdir(mode=0o700, parents=True, exist_ok=False)
    result = {'cloudSource': CLOUD, 'rulesBlob': blob, 'firebaseWrapperExit': None,
              'firebaseScriptPass': False, 'firebaseShutdown': False,
              'portsFree': False, 'keyringExit': None, 'cleanupPass': False, 'pass': False}
    keyring = wrapper = None
    with tempfile.TemporaryDirectory(prefix='datatug-access-', dir=os.environ['RUNNER_TEMP']) as temporary:
        private = Path(temporary)
        env = clean_environment()
        for name in ('runtime', 'data', 'keyring', 'empty-bin'):
            (private / name).mkdir(mode=0o700)
        env.update(XDG_RUNTIME_DIR=str(private / 'runtime'), XDG_DATA_HOME=str(private / 'data'),
                   GNOME_KEYRING_CONTROL=str(private / 'keyring'),
                   DATATUG_ACCESS_PRIVATE_DIR=str(private),
                   DATATUG_ACCESS_REPORT_DIR=str(report),
                   DATATUG_ACCESS_EMPTY_BIN=str(private / 'empty-bin'),
                   JAVA_TOOL_OPTIONS='-Xmx384m -XX:ActiveProcessorCount=2',
                   NODE_OPTIONS='--max-old-space-size=256')
        config = {'firestore': {'rules': str(rules)}, 'emulators': {
            'auth': {'host': '127.0.0.1', 'port': 19199},
            'firestore': {'host': '127.0.0.1', 'port': 19180},
            'hub': {'host': '127.0.0.1', 'port': 19440},
            'logging': {'host': '127.0.0.1', 'port': 19450},
            'ui': {'enabled': False}, 'singleProjectMode': True}}
        config_path = private / 'firebase.json'
        config_path.write_text(json.dumps(config))
        try:
            keyring = Owned(['gnome-keyring-daemon', '--foreground', '--unlock', '--components=secrets',
                             '--control-directory=' + str(private / 'keyring')],
                            env=env, cwd=private, group=True, password=(secrets.token_hex(32) + '\n').encode())
            def secret_service():
                require(keyring.process.poll() is None, 'secret-service-exited')
                # Ask the bus about ownership rather than pinging the service:
                # a ping can auto-activate a second unowned keyring daemon.
                owner = subprocess.run(['dbus-send', '--session', '--print-reply',
                                        '--dest=org.freedesktop.DBus', '/org/freedesktop/DBus',
                                        'org.freedesktop.DBus.GetConnectionUnixProcessID',
                                        'string:org.freedesktop.secrets'], env=env,
                                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=2)
                return owner.returncode == 0 and owner.stdout.decode().strip().endswith('uint32 ' + str(keyring.process.pid))
            await_condition(secret_service, 15, 'secret-service-readiness-timeout')
            command = shlex.join([sys.executable, str(Path(__file__).resolve()), 'inside'])
            wrapper = Owned([str(ROOT / 'node_modules/.bin/firebase'), 'emulators:exec',
                             '--only', 'auth,firestore', '--project', 'demo-datatug-access',
                             '--config', str(config_path), command], env=env, cwd=private, group=True)
            result['firebaseWrapperExit'] = wrapper.wait(600)
            result['firebaseScriptPass'] = wrapper.flags['script_pass']
            result['firebaseShutdown'] = wrapper.flags['shutdown']
            require(result['firebaseWrapperExit'] == 0 and result['firebaseScriptPass']
                    and result['firebaseShutdown'], 'firebase-wrapper-not-clean')
        finally:
            wrapper_clean = stop_owned(wrapper)
            keyring_clean = stop_owned(keyring)
            result['cleanupPass'] = wrapper_clean and keyring_clean
            if keyring:
                result['keyringExit'] = keyring.process.returncode
            try:
                await_condition(ports_free, 15, 'reserved-ports-not-released')
                result['portsFree'] = True
            finally:
                inner = json.loads((report / 'inside.json').read_text()) if (report / 'inside.json').exists() else {}
                result['pass'] = (result['firebaseWrapperExit'] == 0
                                  and result['firebaseScriptPass'] and result['firebaseShutdown']
                                  and result['portsFree'] and result['cleanupPass']
                                  and inner.get('cleanupPass') is True and inner.get('fixturePass') is True
                                  and inner.get('playwrightPass') is True)
                (report / 'runtime.json').write_text(json.dumps(result, indent=2) + '\n')
    require(result['pass'], 'owned-access-run-not-passing')
    print('Owned access journey, native fixture, emulator shutdown and eight-port cleanup passed.')


class ContractTests(unittest.TestCase):
    def test_report_cannot_hide_failures(self):
        good = {'stats': {'expected': 1, 'skipped': 0, 'unexpected': 0, 'flaky': 0}, 'errors': []}
        self.assertTrue(report_passes(good))
        for key in ('expected', 'skipped', 'unexpected', 'flaky'):
            for value in (None, '0', False, -1):
                bad = json.loads(json.dumps(good))
                bad['stats'][key] = value
                self.assertFalse(report_passes(bad))
        for key in ('skipped', 'unexpected', 'flaky'):
            bad = json.loads(json.dumps(good))
            bad['stats'][key] = 1
            self.assertFalse(report_passes(bad))
        self.assertFalse(report_passes({}))
        self.assertFalse(report_passes({**good, 'errors': [{'message': 'private code'}]}))

    def test_redaction_preserves_failure_structure(self):
        value = {'stats': {'expected': 0, 'unexpected': 1, 'flaky': 0, 'skipped': 0},
                 'errors': [{'message': 'ABCD-EFGH bearer private', 'stack': ['private']}],
                 'status': 'failed', 'duration': 12.5}
        redacted = redact(value)
        self.assertNotIn('private', json.dumps(redacted))
        self.assertNotIn('ABCD', json.dumps(redacted))
        self.assertEqual(redacted['stats'], value['stats'])
        self.assertEqual(len(redacted['errors']), 1)
        self.assertEqual(redacted['duration'], 12.5)
        self.assertFalse(report_passes(redacted))

    def test_deadline_fails_closed(self):
        with self.assertRaisesRegex(StageError, 'deadline'):
            await_condition(lambda: False, 0, 'deadline')
        await_condition(lambda: True, 1, 'unexpected')

    def test_stream_discards_secrets_and_requires_exact_native_marker(self):
        owner = Owned.__new__(Owned)
        owner.flags = {'go_pass': False, 'go_fail': False, 'go_skip': False,
                       'script_pass': False, 'shutdown': False}
        owner.process = SimpleNamespace(stdout=io.BytesIO(
            b'private bearer ' * 10000 + b'--- SKIP: TestAccessDemoServer\n'
            b'Script exited successfully (code 0)\nShutting down emulators.\n'))
        owner.drain()
        self.assertTrue(owner.flags['go_skip'])
        self.assertFalse(owner.flags['go_pass'])
        self.assertTrue(owner.flags['script_pass'])
        self.assertTrue(owner.flags['shutdown'])
        self.assertNotIn('private', repr(owner.__dict__))
        self.assertTrue(owner.process.stdout.closed)

    def test_cleanup_addresses_only_the_created_group(self):
        owner = Owned.__new__(Owned)
        owner.group = True
        owner.process = Mock(pid=123456)
        owner.reader = Mock()
        owner.reader.is_alive.return_value = False
        def killpg(pid, sig):
            self.assertEqual(pid, 123456)
            if sig == 0:
                raise ProcessLookupError()
        with patch('os.killpg', side_effect=killpg) as send:
            owner.stop()
        self.assertEqual([call.args for call in send.call_args_list], [
            (123456, signal.SIGTERM), (123456, signal.SIGKILL), (123456, 0)])
        owner.process.send_signal.assert_not_called()

    def test_runtime_strips_build_credentials(self):
        with patch.dict(os.environ, {'GH_TOKEN': 'private', 'GITHUB_TOKEN': 'private',
                                     'GIT_CONFIG_VALUE_0': 'private',
                                     'DBUS_SESSION_BUS_ADDRESS': 'owned'}, clear=True):
            self.assertEqual(clean_environment(), {'DBUS_SESSION_BUS_ADDRESS': 'owned'})

    def test_headed_prerequisites_fail_closed(self):
        for missing in ('xvfb-run', 'Xvfb', 'xauth'):
            with self.subTest(missing=missing), patch('shutil.which', side_effect=lambda name: None if name == missing else '/usr/bin/' + name):
                with self.assertRaisesRegex(StageError, '^headed-browser-prerequisite-missing$'):
                    headed_playwright_command()

    def test_headed_child_inherits_outer_cleanup_group(self):
        with patch('shutil.which', side_effect=lambda name: '/usr/bin/' + name), \
                patch('subprocess.Popen') as spawn, patch('threading.Thread'):
            command = headed_playwright_command()
            owner = Owned(command, env={'TMPDIR': '/owned/private'}, cwd=ROOT)
        self.assertEqual(command, ['xvfb-run', '-a',
                                  '--server-args=-screen 0 1280x1024x24 -nolisten tcp',
                                  'pnpm', 'nx', 'run', 'datatug-app:e2e-access', '--skip-nx-cache'])
        self.assertFalse(owner.group)
        self.assertFalse(spawn.call_args.kwargs['start_new_session'])
        self.assertEqual(spawn.call_args.args[0], command)
        self.assertEqual(spawn.call_args.kwargs['env']['TMPDIR'], '/owned/private')

    def test_linux_ci_group_uses_one_fixed_512_limit(self):
        with patch('subprocess.Popen') as spawn, patch('threading.Thread'):
            Owned(['owned-fixture'], env={}, cwd=ROOT, group=True)
        spawn.assert_called_once()
        self.assertEqual(spawn.call_args.args[0],
                         ['prlimit', '--nproc=512:512', '--', 'owned-fixture'])
        self.assertTrue(spawn.call_args.kwargs['start_new_session'])

    def test_cleanup_failure_is_not_success(self):
        failed = Mock()
        failed.stop.side_effect = RuntimeError('private exception')
        self.assertFalse(stop_owned(failed))
        self.assertTrue(stop_owned(None))
        clean = Mock()
        self.assertTrue(stop_owned(clean))
        clean.stop.assert_called_once_with()

    def test_partial_construction_keeps_custody_until_reaped(self):
        for group in (True, False):
            for fault in ('thread-create', 'thread-start', 'stdin-write', 'stdin-close'):
                with self.subTest(group=group, fault=fault):
                    process = Mock(pid=123456, stderr=None)
                    process.poll.return_value = None
                    process.wait.return_value = 0
                    reader = Mock(ident=None if fault == 'thread-start' else 42)
                    reader.is_alive.return_value = False
                    if fault == 'thread-start':
                        reader.start.side_effect = RuntimeError('private thread detail')
                    if fault == 'stdin-write':
                        process.stdin.write.side_effect = BrokenPipeError('private password detail')
                    if fault == 'stdin-close':
                        process.stdin.close.side_effect = BrokenPipeError('private flush detail')
                    def killpg(pid, sig):
                        self.assertEqual(pid, process.pid)
                        if sig == 0:
                            raise ProcessLookupError()
                    with patch('subprocess.Popen', return_value=process) as spawn, \
                            patch('threading.Thread', return_value=reader) as thread, \
                            patch('os.killpg', side_effect=killpg) as send_group:
                        if fault == 'thread-create':
                            thread.side_effect = RuntimeError('private creation detail')
                        with self.assertRaisesRegex(StageError, '^owned-child-setup-failed$'):
                            Owned(['fixture'], env={}, cwd='/owned', group=group,
                                  password=b'private-unlock-password\n')
                    spawn.assert_called_once()
                    self.assertEqual(process.wait.call_count, 2)
                    process.stdin.close.assert_called()
                    process.stdout.close.assert_called_once_with()
                    if fault in ('thread-create', 'thread-start'):
                        reader.join.assert_not_called()
                    else:
                        reader.join.assert_called_once_with(timeout=5)
                    if group:
                        self.assertEqual([call.args for call in send_group.call_args_list], [
                            (123456, signal.SIGTERM), (123456, signal.SIGKILL), (123456, 0)])
                        process.send_signal.assert_not_called()
                    else:
                        send_group.assert_not_called()
                        self.assertEqual([call.args for call in process.send_signal.call_args_list], [
                            (signal.SIGTERM,), (signal.SIGKILL,)])

    def test_only_definite_refusal_proves_all_eight_ports_free(self):
        with patch('socket.socket') as factory:
            connection = factory.return_value.__enter__.return_value
            connection.connect_ex.return_value = errno.ECONNREFUSED
            self.assertTrue(ports_free())
            self.assertEqual([call.args for call in connection.connect_ex.call_args_list],
                             [(('127.0.0.1', port),) for port in PORTS])
        for error in (0, errno.EACCES, errno.EPERM, errno.ETIMEDOUT,
                      errno.ENETUNREACH, errno.EHOSTUNREACH, 999999):
            with self.subTest(error=error), patch('socket.socket') as factory:
                factory.return_value.__enter__.return_value.connect_ex.return_value = error
                self.assertFalse(ports_free())
        for error in (PermissionError(), TimeoutError(), OSError()):
            with self.subTest(error=type(error).__name__), patch('socket.socket', side_effect=error):
                self.assertFalse(ports_free())


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=('run', 'inside', 'self-test'))
    mode = parser.parse_args().mode
    if mode == 'self-test':
        unittest.main(argv=[sys.argv[0]])
    else:
        def terminate(_signal, _frame):
            raise SystemExit(1)
        signal.signal(signal.SIGTERM, terminate)
        try:
            (run if mode == 'run' else inside)()
        except BaseException as error:
            # Do not render exception values/tracebacks: a library may quote an
            # auth request or header. Private logs are destroyed, never uploaded.
            stage = str(error) if isinstance(error, StageError) else type(error).__name__
            print('Owned access runner failed: ' + stage, file=sys.stderr)
            sys.exit(1)
