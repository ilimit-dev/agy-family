"""Extract only ordinary npm package files, without archive-controlled links or permissions."""
import os
import sys
import tarfile
from pathlib import Path

root = Path(sys.argv[1])
total = 0
with tarfile.open(fileobj=sys.stdin.buffer, mode='r|gz') as archive:
    for index, member in enumerate(archive):
        parts = member.name.split('/')
        if (index >= 12000 or parts[0] != 'package' or
                any(part in ('', '.', '..') for part in parts)):
            raise ValueError('invalid archive path')
        dest = root.joinpath(*parts[1:])
        if member.isdir():
            dest.mkdir(parents=True, exist_ok=True)
            continue
        total += member.size
        if not member.isfile() or len(parts) < 2 or total > 128 * 1024 * 1024:
            raise ValueError('invalid archive member')
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open('xb') as out, archive.extractfile(member) as src:
            while chunk := src.read(65536):
                out.write(chunk)
            out.flush()
            os.fsync(out.fileno())
for base, _, _ in os.walk(root, topdown=False):
    fd = os.open(base, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)
