#!/usr/bin/env python3
"""Snapshot messages and their immutable attachments into the daily backup directory."""
import errno
import json
import os
import shutil
import tempfile
import time
import uuid
from pathlib import Path


def snapshot(metadata, files, backups):
    if not metadata.is_file():
        return
    backups.mkdir(parents=True, exist_ok=True, mode=0o700)
    for attempt in range(3):
        with tempfile.TemporaryDirectory(dir=backups, prefix=".message-backup-") as staging:
            root = Path(staging)
            raw = metadata.read_bytes()
            data = json.loads(raw)
            if data["version"] != 1:
                raise ValueError("Unknown messaging storage version")
            blobs = root / "message-files"
            blobs.mkdir(mode=0o700)
            try:
                for thread in data["threads"]:
                    for message in thread["messages"]:
                        for file in message["files"]:
                            key = str(uuid.UUID(file["id"]))
                            if key != file["id"]:
                                raise ValueError("Invalid attachment ID")
                            try:
                                os.link(files / key, blobs / key)
                            except OSError as error:
                                if error.errno != errno.EXDEV:
                                    raise
                                shutil.copy2(files / key, blobs / key)
            except FileNotFoundError:
                if attempt < 2 and metadata.read_bytes() != raw:
                    continue
                raise
            (root / "messages.json").write_bytes(raw)
            destination = backups / ("messages-" + time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:8])
            root.rename(destination)
            break
    cutoff = time.time() - 30 * 86400
    for old in backups.glob("messages-????????-??????-????????"):
        if not old.is_symlink() and old.is_dir() and old.stat().st_mtime < cutoff:
            shutil.rmtree(old)


if __name__ == "__main__":
    os.umask(0o077)
    source = Path(os.environ.get("MESSAGES_FILE", "/var/lib/pioneer-sim/messages.json"))
    snapshot(source, Path(os.environ.get("MESSAGES_ATTACHMENTS_DIR", source.parent / "message-files")),
             Path(os.environ.get("MESSAGES_BACKUP_DIR", "/root/backups/pioneer-sim")))
