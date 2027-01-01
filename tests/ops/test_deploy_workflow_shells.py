"""Regression tests for remote SSH commands extracted from .github/workflows/deploy.yml.

Uses Python stdlib only and isolated temporary fixtures; never invokes real ssh,
scp, or network git.
"""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import uuid

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW_PATH = ROOT / '.github' / 'workflows' / 'deploy.yml'
UPLOAD_STEP = 'Upload artifact and deploy on server'
BASE_PATH_STEP = 'Resolve target BASE_PATH from server'
SHA = 'a' * 40
OTHER_SHA = 'b' * 40
ARTIFACT_SHA256 = 'c' * 64


def extract_step_run(workflow_path: Path, step_name: str) -> str:
    """Extract the `run: |` block scalar of a named GitHub Actions step."""
    lines = workflow_path.read_text(encoding='utf-8').splitlines()
    step_indent = None
    step_start = None
    name_re = re.compile(r'^(\s*)-\s+name:\s*(.+?)\s*$')
    for idx, line in enumerate(lines):
        match = name_re.match(line)
        if not match:
            continue
        raw_name = match.group(2)
        if len(raw_name) >= 2 and raw_name[0] == raw_name[-1] and raw_name[0] in ("'", '"'):
            raw_name = raw_name[1:-1]
        if raw_name == step_name:
            step_indent = len(match.group(1))
            step_start = idx + 1
            break
    if step_start is None or step_indent is None:
        raise AssertionError(f'Step {step_name!r} not found in {workflow_path}')

    run_re = re.compile(r'^(\s*)run:\s*\|\s*$')
    run_indent = None
    body_start = None
    for idx in range(step_start, len(lines)):
        line = lines[idx]
        if line.strip() == '':
            continue
        indent = len(line) - len(line.lstrip(' '))
        if indent <= step_indent:
            break
        match = run_re.match(line)
        if match:
            run_indent = len(match.group(1))
            body_start = idx + 1
            break
    if body_start is None or run_indent is None:
        raise AssertionError(f'`run: |` block not found for step {step_name!r}')

    raw_body = []
    for idx in range(body_start, len(lines)):
        line = lines[idx]
        if line.strip() == '':
            raw_body.append('')
            continue
        indent = len(line) - len(line.lstrip(' '))
        if indent <= run_indent:
            break
        raw_body.append(line)

    while raw_body and raw_body[-1] == '':
        raw_body.pop()
    non_empty = [line for line in raw_body if line != '']
    if not non_empty:
        raise AssertionError(f'Empty `run: |` block for step {step_name!r}')
    body_indent = min(len(line) - len(line.lstrip(' ')) for line in non_empty)
    dedented = [line[body_indent:] if line != '' else '' for line in raw_body]
    return '\n'.join(dedented) + '\n'


class DeployWorkflowShellsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.upload_step_script = extract_step_run(WORKFLOW_PATH, UPLOAD_STEP)
        cls.base_path_step_script = extract_step_run(WORKFLOW_PATH, BASE_PATH_STEP)
        cls.shells = []
        zsh_path = shutil.which('zsh')
        if zsh_path:
            cls.shells.append(('zsh', [zsh_path]))
        bash_path = shutil.which('bash')
        sh_path = shutil.which('sh')
        if not bash_path:
            raise AssertionError('bash is required for deploy workflow shell tests')
        if not sh_path:
            raise AssertionError('sh is required for deploy workflow shell tests')
        cls.shells.append(('bash', [bash_path]))
        cls.shells.append(('bash -O failglob', [bash_path, '-O', 'failglob']))
        cls.shells.append(('sh', [sh_path]))
        labels = []
        if zsh_path:
            labels.append(f'zsh ({zsh_path})')
        else:
            labels.append('zsh (not installed)')
        labels.append(f'bash ({bash_path})')
        labels.append('bash -O failglob')
        labels.append(f'sh ({sh_path})')
        print(f'[deploy-workflow-shells] active shells: {", ".join(labels)}', flush=True)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='yyh-wf-shells-')
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)

    def _write_exec(self, path: Path, content: str) -> Path:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding='utf-8')
        path.chmod(0o755)
        return path

    def _unique_run_id(self) -> str:
        return f'ops-{os.getpid()}-{uuid.uuid4().hex[:8]}'

    def _register_tmp_artifacts(self, run_id: str, attempt: str, sha: str):
        remote_tar = Path(f'/tmp/yyh-deploy-{run_id}-{attempt}-{sha}.tar.gz')
        remote_manifest = Path(f'/tmp/yyh-deploy-{run_id}-{attempt}-{sha}.manifest.json')
        self.addCleanup(lambda p=remote_tar: p.unlink(missing_ok=True))
        self.addCleanup(lambda p=remote_manifest: p.unlink(missing_ok=True))
        return remote_tar, remote_manifest

    def _capture_upload_ssh_commands(self, deploy_path: Path, sha: str, run_id: str, attempt: str = '1'):
        stub_bin = self.base / f'capture-bin-{run_id}'
        capture_file = self.base / f'capture-{run_id}.jsonl'
        scp_log = self.base / f'scp-{run_id}.jsonl'
        local_tar = self.base / f'local-{run_id}.tar.gz'
        local_manifest = self.base / f'local-{run_id}.manifest.json'
        local_tar.write_text('tar-fixture', encoding='utf-8')
        local_manifest.write_text('{}', encoding='utf-8')
        remote_tar, remote_manifest = self._register_tmp_artifacts(run_id, attempt, sha)

        self._write_exec(
            stub_bin / 'scp',
            f"""#!{sys.executable}
import json, sys
with open({str(scp_log)!r}, 'a', encoding='utf-8') as f:
    f.write(json.dumps(sys.argv[1:]) + '\\n')
""",
        )
        self._write_exec(
            stub_bin / 'ssh',
            f"""#!{sys.executable}
import json, sys
args = sys.argv[1:]
assert len(args) >= 4 and args[0] == '-p' and args[1] == '2222' and args[2] == 'stub@stub.invalid', args
record = {{'argv': args, 'command': ' '.join(args[3:]), 'stdin': sys.stdin.read()}}
with open({str(capture_file)!r}, 'a', encoding='utf-8') as f:
    f.write(json.dumps(record) + '\\n')
""",
        )
        env = dict(
            os.environ,
            PATH=str(stub_bin) + os.pathsep + os.environ.get('PATH', '/usr/bin:/bin'),
            DEPLOY_HOST='stub.invalid',
            DEPLOY_USER='stub',
            DEPLOY_PORT='2222',
            DEPLOY_PATH=str(deploy_path),
            DEPLOY_SHA=sha,
            GITHUB_RUN_ID=run_id,
            GITHUB_RUN_ATTEMPT=attempt,
            ARTIFACT_TAR=str(local_tar),
            ARTIFACT_MANIFEST=str(local_manifest),
            ARTIFACT_SHA256=ARTIFACT_SHA256,
        )
        result = subprocess.run(
            ['/bin/bash', '-e', '-c', self.upload_step_script],
            env=env,
            stdin=subprocess.DEVNULL,
            text=True,
            capture_output=True,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        scp_calls = [json.loads(line) for line in scp_log.read_text(encoding='utf-8').splitlines()]
        ssh_calls = [json.loads(line) for line in capture_file.read_text(encoding='utf-8').splitlines()]
        self.assertEqual(len(scp_calls), 2, scp_calls)
        self.assertEqual(len(ssh_calls), 2, ssh_calls)
        bootstrap_cmd = ssh_calls[0]['command']
        cleanup_remote_cmd = ssh_calls[1]['command']
        self.assertIn('./scripts/.deploy-next.sh', bootstrap_cmd)
        self.assertNotIn('./scripts/.deploy-next.sh', cleanup_remote_cmd)
        self.assertIn('cleanup_staging', cleanup_remote_cmd)
        return bootstrap_cmd, cleanup_remote_cmd, remote_tar, remote_manifest

    def _make_git_stub_bin(self, tag: str) -> Path:
        stub_bin = self.base / f'git-bin-{tag}'
        self._write_exec(
            stub_bin / 'git',
            """#!/bin/bash
set -eu
if [[ "${1:-}" == "fetch" && "${2:-}" == "origin" ]]; then
  exit 0
fi
if [[ "${1:-}" == "show" ]]; then
  cat <<'EOF'
#!/usr/bin/env bash
set -eu
printf '%s\\n' "$@" > "$DEPLOY_ARGS_LOG"
exit "${FAKE_DEPLOY_EXIT:-0}"
EOF
  exit 0
fi
printf 'unexpected git invocation: %s\\n' "$*" >&2
exit 98
""",
        )
        return stub_bin

    def _prepare_fixture(self, deploy_path: Path, remote_tar: Path, remote_manifest: Path, create_releases: bool, staging_dirs, keep_dirs):
        (deploy_path / 'repo' / 'scripts').mkdir(parents=True, exist_ok=True)
        deploy_next = deploy_path / 'repo' / 'scripts' / '.deploy-next.sh'
        deploy_next.write_text('#!/usr/bin/env bash\nexit 0\n', encoding='utf-8')
        deploy_next.chmod(0o755)
        remote_tar.write_text('remote-tar', encoding='utf-8')
        remote_manifest.write_text('remote-manifest', encoding='utf-8')

        if create_releases:
            releases = deploy_path / 'releases'
            releases.mkdir(parents=True, exist_ok=True)
            for name in staging_dirs:
                nested = releases / name / 'nested'
                nested.mkdir(parents=True, exist_ok=True)
                (nested / 'file').write_text('remove-me', encoding='utf-8')
            for name in keep_dirs:
                d = releases / name
                d.mkdir(parents=True, exist_ok=True)
                (d / 'keep').write_text('keep-me', encoding='utf-8')
        return deploy_next

    def _run_cleanup_scenarios(self, mode: str, scenarios):
        for shell_label, shell_cmd in self.shells:
            for case_name, create_releases, staging_dirs, keep_dirs, expected_exit in scenarios:
                with self.subTest(mode=mode, shell=shell_label, case=case_name):
                    run_id = self._unique_run_id()
                    deploy_path = self.base / f'{mode}-{run_id}'
                    bootstrap_cmd, cleanup_remote_cmd, remote_tar, remote_manifest = (
                        self._capture_upload_ssh_commands(deploy_path, SHA, run_id)
                    )
                    deploy_next = self._prepare_fixture(
                        deploy_path, remote_tar, remote_manifest, create_releases, staging_dirs, keep_dirs
                    )
                    cmd = cleanup_remote_cmd if mode == 'cleanup_remote' else bootstrap_cmd
                    env = dict(os.environ)
                    args_log = self.base / f'args-{run_id}.log'
                    if mode == 'bootstrap':
                        git_bin = self._make_git_stub_bin(run_id)
                        env['PATH'] = str(git_bin) + os.pathsep + env.get('PATH', '/usr/bin:/bin')
                        env['DEPLOY_ARGS_LOG'] = str(args_log)
                        env['FAKE_DEPLOY_EXIT'] = str(expected_exit)

                    result = subprocess.run(
                        [*shell_cmd, '-c', cmd],
                        env=env,
                        stdin=subprocess.DEVNULL,
                        text=True,
                        capture_output=True,
                    )
                    self.assertEqual(
                        result.returncode,
                        expected_exit,
                        f'mode={mode} shell={shell_label} case={case_name} rc={result.returncode} '
                        f'stdout={result.stdout!r} stderr={result.stderr!r}',
                    )
                    self.assertEqual(
                        result.stderr,
                        '',
                        f'unexpected stderr for mode={mode} shell={shell_label} case={case_name}: {result.stderr!r}',
                    )
                    self.assertFalse(deploy_next.exists(), '.deploy-next.sh was not removed')
                    self.assertFalse(remote_tar.exists(), 'remote tar was not removed')
                    self.assertFalse(remote_manifest.exists(), 'remote manifest was not removed')
                    if create_releases:
                        releases = deploy_path / 'releases'
                        for name in staging_dirs:
                            self.assertFalse((releases / name).exists(), f'{name} was not removed')
                        for name in keep_dirs:
                            self.assertEqual((releases / name / 'keep').read_text(encoding='utf-8'), 'keep-me')
                    else:
                        self.assertFalse((deploy_path / 'releases').exists())
                    if mode == 'bootstrap':
                        recorded = args_log.read_text(encoding='utf-8').splitlines()
                        self.assertEqual(
                            recorded,
                            [
                                '--ref',
                                SHA,
                                '--artifact',
                                str(remote_tar),
                                '--artifact-manifest',
                                str(remote_manifest),
                                '--artifact-sha256',
                                ARTIFACT_SHA256,
                            ],
                        )

    def test_cleanup_remote_scenarios(self):
        scenarios = [
            (
                'zero_matches',
                True,
                [],
                [OTHER_SHA, f'.staging-{OTHER_SHA}.99999', f'.staging-{OTHER_SHA}-bar'],
                0,
            ),
            (
                'partial_dash_only',
                True,
                [f'.staging-{SHA}-foo'],
                [f'.staging-{OTHER_SHA}-foo'],
                0,
            ),
            (
                'partial_dot_only',
                True,
                [f'.staging-{SHA}.12345'],
                [f'.staging-{OTHER_SHA}.12345'],
                0,
            ),
            (
                'both_patterns',
                True,
                [f'.staging-{SHA}.12345', f'.staging-{SHA}-foo'],
                [OTHER_SHA, f'.staging-{OTHER_SHA}.12345', f'.staging-{OTHER_SHA}-foo'],
                0,
            ),
            ('missing_releases_dir', False, [], [], 0),
        ]
        self._run_cleanup_scenarios('cleanup_remote', scenarios)

    def test_bootstrap_trap_scenarios(self):
        scenarios = [
            (
                'zero_matches_ok',
                True,
                [],
                [OTHER_SHA, f'.staging-{OTHER_SHA}.99999', f'.staging-{OTHER_SHA}-bar'],
                0,
            ),
            (
                'partial_dash_only_ok',
                True,
                [f'.staging-{SHA}-foo'],
                [f'.staging-{OTHER_SHA}-foo'],
                0,
            ),
            (
                'partial_dot_only_ok',
                True,
                [f'.staging-{SHA}.12345'],
                [f'.staging-{OTHER_SHA}.12345'],
                0,
            ),
            (
                'both_patterns_ok',
                True,
                [f'.staging-{SHA}.12345', f'.staging-{SHA}-foo'],
                [OTHER_SHA, f'.staging-{OTHER_SHA}.12345', f'.staging-{OTHER_SHA}-foo'],
                0,
            ),
            ('missing_releases_dir_ok', False, [], [], 0),
            (
                'fail_42_zero_matches',
                True,
                [],
                [OTHER_SHA, f'.staging-{OTHER_SHA}.99999'],
                42,
            ),
            (
                'fail_42_partial_dash_only',
                True,
                [f'.staging-{SHA}-foo'],
                [f'.staging-{OTHER_SHA}-foo'],
                42,
            ),
            (
                'fail_42_both_patterns',
                True,
                [f'.staging-{SHA}.12345', f'.staging-{SHA}-foo'],
                [OTHER_SHA, f'.staging-{OTHER_SHA}.12345', f'.staging-{OTHER_SHA}-foo'],
                42,
            ),
            ('fail_42_missing_releases_dir', False, [], [], 42),
        ]
        self._run_cleanup_scenarios('bootstrap', scenarios)

    def test_upload_step_end_to_end_quoting_and_exit_code(self):
        for shell_label, shell_cmd in self.shells:
            for deploy_exit, staging_dirs in ((0, []), (42, [f'.staging-{SHA}-foo'])):
                with self.subTest(shell=shell_label, deploy_exit=deploy_exit):
                    run_id = self._unique_run_id()
                    deploy_path = self.base / f'deploy dir {run_id}' / "it's app"
                    keep_dirs = [f'.staging-{OTHER_SHA}-keep']
                    (deploy_path / 'repo' / 'scripts').mkdir(parents=True, exist_ok=True)
                    releases = deploy_path / 'releases'
                    releases.mkdir(parents=True, exist_ok=True)
                    for name in staging_dirs:
                        nested = releases / name / 'nested'
                        nested.mkdir(parents=True, exist_ok=True)
                        (nested / 'file').write_text('remove-me', encoding='utf-8')
                    for name in keep_dirs:
                        d = releases / name
                        d.mkdir(parents=True, exist_ok=True)
                        (d / 'keep').write_text('keep-me', encoding='utf-8')

                    remote_tar, remote_manifest = self._register_tmp_artifacts(run_id, '1', SHA)
                    local_tar = self.base / f'e2e-{run_id}.tar.gz'
                    local_manifest = self.base / f'e2e-{run_id}.manifest.json'
                    local_tar.write_text('tar-bytes', encoding='utf-8')
                    local_manifest.write_text('{}', encoding='utf-8')
                    args_log = self.base / f'e2e-args-{run_id}.log'
                    stub_bin = self._make_git_stub_bin(f'e2e-{run_id}')

                    self._write_exec(
                        stub_bin / 'scp',
                        f"""#!{sys.executable}
import shutil, sys
src = sys.argv[-2]
dest = sys.argv[-1].split(':', 1)[1]
shutil.copyfile(src, dest)
""",
                    )
                    self._write_exec(
                        stub_bin / 'ssh',
                        f"""#!{sys.executable}
import os, subprocess, sys
args = sys.argv[1:]
assert args[:3] == ['-p', '2222', 'stub@stub.invalid'], args
cmd = ' '.join(args[3:])
res = subprocess.run({shell_cmd!r} + ['-c', cmd], env=os.environ)
sys.exit(res.returncode)
""",
                    )
                    env = dict(
                        os.environ,
                        PATH=str(stub_bin) + os.pathsep + os.environ.get('PATH', '/usr/bin:/bin'),
                        DEPLOY_HOST='stub.invalid',
                        DEPLOY_USER='stub',
                        DEPLOY_PORT='2222',
                        DEPLOY_PATH=str(deploy_path),
                        DEPLOY_SHA=SHA,
                        GITHUB_RUN_ID=run_id,
                        GITHUB_RUN_ATTEMPT='1',
                        ARTIFACT_TAR=str(local_tar),
                        ARTIFACT_MANIFEST=str(local_manifest),
                        ARTIFACT_SHA256=ARTIFACT_SHA256,
                        DEPLOY_ARGS_LOG=str(args_log),
                        FAKE_DEPLOY_EXIT=str(deploy_exit),
                    )
                    result = subprocess.run(
                        ['/bin/bash', '-e', '-c', self.upload_step_script],
                        env=env,
                        stdin=subprocess.DEVNULL,
                        text=True,
                        capture_output=True,
                    )
                    self.assertEqual(result.returncode, deploy_exit, result.stdout + result.stderr)
                    self.assertEqual(result.stderr, '', result.stderr)
                    self.assertFalse((deploy_path / 'repo' / 'scripts' / '.deploy-next.sh').exists())
                    self.assertFalse(remote_tar.exists())
                    self.assertFalse(remote_manifest.exists())
                    for name in staging_dirs:
                        self.assertFalse((releases / name).exists())
                    self.assertEqual((releases / f'.staging-{OTHER_SHA}-keep' / 'keep').read_text(encoding='utf-8'), 'keep-me')

    def test_resolve_base_path_remote_command_across_shells(self):
        node_path = shutil.which('node')
        self.assertIsNotNone(node_path, 'node is required to verify Resolve target BASE_PATH snippet')
        deploy_path = self.base / 'app dir'
        (deploy_path / 'repo').mkdir(parents=True, exist_ok=True)
        (deploy_path / '.env').write_text(
            'SITE_URL=https://example.invalid/yyh\nPAYLOAD_SECRET=do-not-leak\n',
            encoding='utf-8',
        )

        capture_bin = self.base / 'base-path-capture-bin'
        capture_file = self.base / 'base-path-ssh.json'
        github_output = self.base / 'github-output'
        self._write_exec(
            capture_bin / 'ssh',
            f"""#!{sys.executable}
import json, sys
args = sys.argv[1:]
assert args[:3] == ['-p', '2222', 'stub@stub.invalid'], args
record = {{'command': ' '.join(args[3:]), 'stdin': sys.stdin.read()}}
with open({str(capture_file)!r}, 'w', encoding='utf-8') as f:
    f.write(json.dumps(record))
sys.stdout.write('/yyh')
""",
        )
        self._write_exec(
            capture_bin / 'pnpm',
            f"""#!{sys.executable}
import sys
assert sys.argv[1:] == ['exec', 'node', 'scripts/deploy-artifact.ts', 'validate-base-path', '/yyh'], sys.argv[1:]
""",
        )
        capture_env = dict(
            os.environ,
            PATH=str(capture_bin) + os.pathsep + os.environ.get('PATH', '/usr/bin:/bin'),
            DEPLOY_HOST='stub.invalid',
            DEPLOY_USER='stub',
            DEPLOY_PORT='2222',
            DEPLOY_PATH=str(deploy_path),
            GITHUB_OUTPUT=str(github_output),
        )
        capture_res = subprocess.run(
            ['/bin/bash', '-e', '-c', self.base_path_step_script],
            env=capture_env,
            stdin=subprocess.DEVNULL,
            text=True,
            capture_output=True,
        )
        self.assertEqual(capture_res.returncode, 0, capture_res.stdout + capture_res.stderr)
        self.assertEqual(github_output.read_text(encoding='utf-8').strip(), 'base_path=/yyh')
        captured = json.loads(capture_file.read_text(encoding='utf-8'))

        exec_bin = self.base / 'base-path-exec-bin'
        self._write_exec(
            exec_bin / 'pnpm',
            f"""#!{sys.executable}
import os, sys
if sys.argv[1:] == ['exec', 'node', '-']:
    os.execv({node_path!r}, [{node_path!r}, '-'])
sys.stderr.write(f'unexpected pnpm args: {{sys.argv[1:]}}\\n')
sys.exit(99)
""",
        )
        exec_env = {
            'PATH': str(exec_bin) + os.pathsep + os.environ.get('PATH', '/usr/bin:/bin'),
        }
        for shell_label, shell_cmd in self.shells:
            with self.subTest(shell=shell_label):
                result = subprocess.run(
                    [*shell_cmd, '-c', captured['command']],
                    input=captured['stdin'],
                    env=exec_env,
                    text=True,
                    capture_output=True,
                )
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertEqual(result.stdout, '/yyh')
                self.assertEqual(result.stderr, '')
                self.assertNotIn('do-not-leak', result.stdout + result.stderr)


if __name__ == '__main__':
    unittest.main()
