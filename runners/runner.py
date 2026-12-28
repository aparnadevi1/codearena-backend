"""Trusted judge supervisor. Source, inputs and expected outputs are data, never shell commands."""
import json
import math
import os
import resource
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import traceback

OUTPUT_LIMIT = 65536


def child_limits(memory_mb, seconds, java=False, compiling=False):
    def apply():
        os.setsid()
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        file_limit = 16 * 1024 * 1024 if compiling else OUTPUT_LIMIT
        resource.setrlimit(resource.RLIMIT_FSIZE, (file_limit, file_limit))
        resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))
        resource.setrlimit(resource.RLIMIT_CPU, (math.ceil(seconds) + 1, math.ceil(seconds) + 1))
        if not java:
            maximum = memory_mb * 1024 * 1024
            resource.setrlimit(resource.RLIMIT_AS, (maximum, maximum))
        os.setgroups([])
        os.setgid(10001)
        os.setuid(10001)
    return apply


def run(command, input_text, timeout, memory, java=False, compiling=False):
    # Files bound output without an unbounded PIPE buffer in supervisor memory.
    with tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr, tempfile.TemporaryFile() as stdin:
        stdin.write(input_text.encode())
        stdin.seek(0)
        start = time.monotonic()
        process = subprocess.Popen(command, cwd='/workspace/run', stdin=stdin, stdout=stdout, stderr=stderr,
                                   close_fds=True, env={'PATH': os.environ['PATH'], 'HOME': '/workspace/run', 'LANG': 'C.UTF-8'},
                                   preexec_fn=child_limits(memory, timeout, java, compiling))
        timed_out = False
        try:
            process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            timed_out = True
        finally:
            # Also terminate descendants left behind after the main process exits.
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait()
            # Remove children that escaped the original process group with setsid().
            for entry in os.scandir('/proc'):
                if entry.name.isdigit():
                    try:
                        if entry.stat().st_uid == 10001:
                            os.kill(int(entry.name), signal.SIGKILL)
                    except (ProcessLookupError, FileNotFoundError):
                        pass
        elapsed = round((time.monotonic() - start) * 1000)
        stdout.seek(0)
        stderr.seek(0)
        out = stdout.read(OUTPUT_LIMIT).decode('utf-8', errors='replace')
        err = stderr.read(OUTPUT_LIMIT).decode('utf-8', errors='replace')
        if timed_out or process.returncode == -signal.SIGXCPU:
            verdict = 'TIME_LIMIT_EXCEEDED'
        elif len(out.encode()) >= OUTPUT_LIMIT or len(err.encode()) >= OUTPUT_LIMIT or process.returncode == -signal.SIGXFSZ:
            verdict = 'OUTPUT_LIMIT_EXCEEDED'
        elif process.returncode != 0:
            verdict = 'MEMORY_LIMIT_EXCEEDED' if any(s in err for s in ['MemoryError', 'bad_alloc', 'OutOfMemoryError', 'Cannot allocate memory']) else 'RUNTIME_ERROR'
        else:
            verdict = 'ACCEPTED'
        return {'verdict': verdict, 'stdout': out[:1024], 'stderr': err[:1024], 'timeMs': elapsed}, out


def normalize(text):
    return text.replace('\r\n', '\n').rstrip()


def main():
    raw = sys.stdin.buffer.read(16 * 1024 * 1024 + 1)
    if len(raw) > 16 * 1024 * 1024:
        raise ValueError('Payload too large')
    payload = json.loads(raw)
    language = payload['language']
    source = {'python': 'main.py', 'cpp': 'main.cpp', 'java': 'Main.java'}[language]
    os.makedirs('/workspace/run', exist_ok=True)
    os.chown('/workspace/run', 10001, 10001)
    with open('/workspace/' + source, 'w') as handle:
        handle.write(payload['sourceCode'])
    os.chmod('/workspace/' + source, 0o444)
    compile_cmd = {
        'python': ['python3', '-I', '-c', "import py_compile; py_compile.compile('/workspace/main.py', cfile='/workspace/run/check.pyc', doraise=True)"],
        'cpp': ['g++', '-std=c++17', '-O2', '/workspace/main.cpp', '-o', '/workspace/run/main'],
        'java': ['javac', '-J-Xmx256m', '-d', '/workspace/run', '/workspace/Main.java']
    }[language]
    compiled, _ = run(compile_cmd, '', 20, 512, java=(language == 'java'), compiling=True)
    if compiled['verdict'] != 'ACCEPTED':
        return {'verdict': 'COMPILATION_ERROR', 'message': compiled['stderr'] or compiled['stdout'] or compiled['verdict'], 'cases': [], 'passed': 0, 'total': len(payload['testCases'])}
    command = {
        'python': ['python3', '-I', '-B', '/workspace/main.py'],
        'cpp': ['/workspace/run/main'],
        'java': ['java', '-XX:+UseSerialGC', '-XX:ActiveProcessorCount=1', '-XX:MaxMetaspaceSize=128m', f"-Xmx{payload['memoryLimitMb']}m", '-cp', '/workspace/run', 'Main']
    }[language]
    cases = []
    for case in payload['testCases']:
        result, output = run(command, case['input'], payload['timeLimitMs'] / 1000, payload['memoryLimitMb'], java=(language == 'java'))
        if result['verdict'] == 'ACCEPTED' and normalize(output) != normalize(case['expectedOutput']):
            result['verdict'] = 'WRONG_ANSWER'
        cases.append(result)
    verdict = next((case['verdict'] for case in cases if case['verdict'] != 'ACCEPTED'), 'ACCEPTED')
    return {'verdict': verdict, 'cases': cases, 'passed': sum(case['verdict'] == 'ACCEPTED' for case in cases), 'total': len(cases)}


if __name__ == '__main__':
    try:
        print(json.dumps(main(), ensure_ascii=False))
    except Exception:
        traceback.print_exc(file=sys.stderr)
        # Infrastructure details stay out of client responses.
        print(json.dumps({'verdict': 'SYSTEM_ERROR', 'message': 'Runner failed', 'cases': [], 'passed': 0}))
