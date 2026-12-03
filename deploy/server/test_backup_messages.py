import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from uuid import uuid4

spec = importlib.util.spec_from_file_location("backup", Path(__file__).with_name("backup-messages.py"))
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)


class MessageSnapshot(unittest.TestCase):
    def test_restorable_after_deletion_and_no_partial_backup_on_error(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source, files, backups = root / "messages.json", root / "message-files", root / "backups"
            backup.snapshot(source, files, backups)
            self.assertFalse(backups.exists())
            files.mkdir()
            key = str(uuid4())
            data = {"version": 1, "threads": [{"messages": [{"files": [{"id": key}]}]}]}
            source.write_text(json.dumps(data))
            (files / key).write_bytes(b"example")
            backup.snapshot(source, files, backups)
            (files / key).unlink()
            with self.assertRaises(FileNotFoundError):
                backup.snapshot(source, files, backups)
            saved, = backups.iterdir()
            self.assertEqual((saved / "message-files" / key).read_bytes(), b"example")
            self.assertEqual(json.loads((saved / "messages.json").read_bytes()), data)


if __name__ == "__main__":
    unittest.main()
