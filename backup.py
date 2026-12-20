"""Автобэкап перед первой записью в файл.

В установке игры нет git, поэтому бэкап — единственный способ откатиться.
Копия делается один раз, при первой правке файла: повторные сохранения не
затирают исходник, иначе после второго сохранения откатываться будет уже некуда.
"""

from __future__ import annotations

import os
import shutil
from datetime import datetime

BACKUP_DIR = "backup_original"


def _slug(root: str, path: str) -> str:
    """Путь относительно корня игры, где разделители заменены на `__`."""
    rel = os.path.relpath(os.path.abspath(path), os.path.abspath(root))
    return rel.replace(os.sep, "__").replace("/", "__")


def backup_path(root: str, path: str) -> str:
    here = os.path.dirname(os.path.abspath(__file__))
    return os.path.join(here, BACKUP_DIR, _slug(root, path))


def ensure_backup(root: str, path: str) -> tuple[bool, str]:
    """Копирует файл в bakup-каталог, если копии ещё нет.

    Возвращает (была_ли_создана_копия, путь_к_копии).
    """
    dest = backup_path(root, path)
    if os.path.exists(dest):
        return False, dest
    if not os.path.exists(path):
        return False, dest
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    shutil.copy2(path, dest)
    stamp = os.path.join(os.path.dirname(dest), "_index.txt")
    with open(stamp, "a", encoding="utf-8") as fh:
        fh.write(
            f"{datetime.now():%Y-%m-%d %H:%M:%S}\t{os.path.basename(dest)}\t{path}\n"
        )
    return True, dest


def restore(root: str, path: str) -> bool:
    """Возвращает файл из бэкапа. True, если копия нашлась."""
    src = backup_path(root, path)
    if not os.path.exists(src):
        return False
    shutil.copy2(src, path)
    return True


def list_backups() -> list[str]:
    here = os.path.dirname(os.path.abspath(__file__))
    d = os.path.join(here, BACKUP_DIR)
    if not os.path.isdir(d):
        return []
    return sorted(
        f for f in os.listdir(d) if not f.startswith("_")
    )
