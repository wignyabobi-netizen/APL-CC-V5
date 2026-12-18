import errno
import fcntl
import base64
import json
import os
import pty
import select
import signal
import struct
import sys
import termios


def set_winsize(fd, cols, rows):
    try:
        cols = max(20, min(500, int(cols)))
        rows = max(5, min(200, int(rows)))
        winsize = struct.pack('HHHH', rows, cols, 0, 0)
        fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)
    except Exception:
        pass


def main():
    if len(sys.argv) < 4:
        sys.stderr.write('Usage: pty-posix.py <cols> <rows> <command> [...args]\n')
        sys.exit(2)

    cols = int(sys.argv[1])
    rows = int(sys.argv[2])
    cmd = sys.argv[3]
    argv = [cmd] + sys.argv[4:]

    pid, master_fd = pty.fork()
    if pid == 0:
        try:
            set_winsize(0, cols, rows)
            os.execvp(cmd, argv)
        except Exception as exc:
            sys.stderr.write(f'Failed to exec {cmd}: {exc}\n')
            os._exit(127)

    set_winsize(master_fd, cols, rows)

    def terminate_child():
        try:
            os.killpg(pid, signal.SIGTERM)
        except OSError:
            try:
                os.kill(pid, signal.SIGTERM)
            except OSError:
                pass

    signal.signal(signal.SIGTERM, lambda _s, _f: terminate_child())
    signal.signal(signal.SIGINT, lambda _s, _f: terminate_child())

    stdin_fd = sys.stdin.fileno()
    stdout_fd = sys.stdout.fileno()
    stdin_buf = b''
    stdin_open = True
    terminate_requested = False

    while True:
        read_fds = [master_fd]
        if stdin_open:
            read_fds.append(stdin_fd)

        try:
            rlist, _, _ = select.select(read_fds, [], [], 0.25)
        except InterruptedError:
            continue
        except OSError:
            break

        if master_fd in rlist:
            try:
                chunk = os.read(master_fd, 8192)
            except OSError as exc:
                if exc.errno == errno.EIO:
                    break
                break
            if not chunk:
                break
            try:
                os.write(stdout_fd, chunk)
            except OSError:
                break

        if stdin_open and stdin_fd in rlist:
            try:
                data = os.read(stdin_fd, 4096)
            except OSError:
                data = b''
            if not data:
                stdin_open = False
                continue
            stdin_buf += data
            while b'\n' in stdin_buf:
                line, stdin_buf = stdin_buf.split(b'\n', 1)
                text = line.decode('utf-8', errors='replace').strip()
                if not text:
                    continue
                try:
                    msg = json.loads(text)
                except Exception:
                    continue
                mtype = msg.get('type')
                if mtype == 'input':
                    b64 = msg.get('b64')
                    if isinstance(b64, str) and b64:
                        raw = base64.b64decode(b64)
                        if raw:
                            try:
                                os.write(master_fd, raw)
                            except OSError:
                                pass
                elif mtype == 'resize':
                    set_winsize(master_fd, msg.get('cols', cols), msg.get('rows', rows))
                elif mtype == 'terminate':
                    terminate_requested = True
                    terminate_child()

    if terminate_requested:
        try:
            done_pid, _ = os.waitpid(pid, os.WNOHANG)
            if done_pid == 0:
                os.killpg(pid, signal.SIGKILL)
        except OSError:
            pass

    try:
        os.close(master_fd)
    except OSError:
        pass

    try:
        _, status = os.waitpid(pid, 0)
        if os.WIFEXITED(status):
            sys.exit(os.WEXITSTATUS(status))
        if os.WIFSIGNALED(status):
            sys.exit(128 + os.WTERMSIG(status))
    except OSError:
        pass
    sys.exit(0)


if __name__ == '__main__':
    main()
