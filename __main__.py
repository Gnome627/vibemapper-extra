"""Точка входа: python -m vibemapper

Поднимает локальный сервер и открывает браузер. Зависимостей нет.
"""

from __future__ import annotations

import argparse
import os
import sys
import threading
import webbrowser

from .level import list_levels
from .server import serve


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m vibemapper",
        description="Редактор карт для HTA / Ex Machina",
    )
    parser.add_argument(
        "--root",
        default=os.getcwd(),
        help="корень установки игры (по умолчанию текущий каталог)",
    )
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument(
        "--no-browser", action="store_true", help="не открывать браузер"
    )
    parser.add_argument(
        "--standalone",
        action="store_true",
        help="работать без папки игры: её выберет пользователь в браузере "
             "(так запускается контейнер)",
    )
    args = parser.parse_args(argv)

    root = os.path.abspath(args.root)
    maps_dir = os.path.join(root, "data", "maps")

    """Папка игры не обязательна.

    Если её нет — например, в докере ничего не смонтировано — сервер всё равно
    поднимается и отдаёт статику, а браузер сам открывает папку игры через
    File System Access API. Это и есть режим folder из static/source.js.
    """
    names = list_levels(root) if os.path.isdir(maps_dir) else []
    if not names and not args.standalone:
        print(f"Не нашёл карт в {maps_dir}", file=sys.stderr)
        print(
            "Запускайте из корня установки игры, укажите его через --root "
            "или добавьте --standalone, чтобы выбрать папку прямо в браузере",
            file=sys.stderr,
        )
        return 1

    try:
        httpd = serve(root, args.host, args.port)
    except OSError as exc:
        print(f"Не удалось занять {args.host}:{args.port}: {exc}", file=sys.stderr)
        print("Попробуйте другой порт через --port", file=sys.stderr)
        return 1

    url = f"http://{args.host}:{args.port}/"
    if names:
        print(f"vibemapper: {root}")
        print(f"Карт найдено: {len(names)}")
    else:
        print("vibemapper: папка игры не задана")
        print("Папку игры нужно будет открыть в самом браузере")
    print(f"Открыть: {url}")
    print("Остановить: Ctrl+C")

    if not args.no_browser:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nОстановлено.")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
