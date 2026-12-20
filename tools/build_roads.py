# -*- coding: utf-8 -*-
"""Собирает общий каталог дорожных наборов из roads.xml всех карт.

Запуск из корня установки игры:
    python vibemapper/tools/build_roads.py [--check]

Пишет vibemapper/static/roads_full.xml в cp1251. С ключом --check ничего не
пишет, а только сверяет, что файл на диске совпадает с тем, что получилось бы
сейчас, — это и есть регрессия на случай, если каталог правили руками.

Зачем
-----

roads.xml в папке карты — не сами дороги, а СПИСОК ДОСТУПНЫХ НАБОРОВ, то есть
палитра. Сами дороги лежат в levelroads.xml и ссылаются на набор по имени.
У каждой карты палитра своя и урезанная: в r4m2 три набора, в r1m2 — тридцать.
Новой карте нужен полный список, иначе половина дорог просто не выбирается.

Расхождения между картами
-------------------------

Одноимённые наборы совпадают везде с точностью до одного атрибута: на старых
служебных картах (mainmenu, t, t1, zoo, pl) у части наборов нет WheelTrace —
текстуры следа от колёс. Берём вариант С атрибутом: он строго полнее.
Никаких других расхождений нет, поэтому объединение безопасно затирает
любой существующий roads.xml — имена и модели те же.
"""

import collections
import io
import os
import re
import sys

BS = chr(92)

GROUPS = [
    ("Базовые дороги: есть почти на всех картах", (
        "road_country", "road_gravel", "road_small_highway", "road_highway",
        "road_dark_small_highway", "road_dark_highway", "road_old_highway",
        "r_road", "cross_road_small", "cross_road_big")),
    ("Регион 2", ("r2_cross", "r2_country_dry", "r2_gravel", "r2_narrow_highway",
                  "r2_highway", "r2_dark_highway", "r2_old_highway")),
    ("Регион 3", ("r3_cross", "r3_country_dry", "r3_gravel", "r3_narrow_highway",
                  "r3_highway", "r3_dark_highway", "r3_old_highway")),
    ("Регион 4", ("r4_cross", "r4_country_dry", "r4_gravel", "r4_narrow_highway",
                  "r4_highway", "r4_dark_highway", "r4_old_highway")),
    ("Тестовые наборы Targem — рабочие, используются в r1m1 и r1m3", (
        "test_country_cross", "test_gravel_cross", "test_hightway_small",
        "test_hightway", "test_other_hightway", "test_old_hightway",
        "test_dark_hightway")),
    ("Обрывы. Лежат здесь же и ставятся тем же механизмом цепочки, "
     "но это не дороги", ("rock_cliff", "r2_cliff", "sand_cliff")),
]

TYPE_NOTE = {"1": "T-перекрёсток", "2": "X-перекрёсток", "3": "конец"}


def plural(n, one, few, many):
    """41 набор, 2 набора, 5 наборов — иначе в заголовке файла режет глаз."""
    if n % 100 // 10 == 1:
        return many
    last = n % 10
    return one if last == 1 else few if 2 <= last <= 4 else many


def scan(root):
    """{имя набора: (атрибуты, [(модель, тип)], [карты])} по всем картам."""
    maps = os.path.join(root, "data", "maps")
    found = collections.OrderedDict()
    for name in sorted(os.listdir(maps)):
        p = os.path.join(maps, name, "roads.xml")
        if not os.path.isfile(p):
            continue
        text = io.open(p, encoding="cp1251").read()
        for m in re.finditer(r"<Set\b(.*?)</Set>", text, re.S):
            body = m.group(1)
            head = body[:body.index(">")]
            sn = re.search(r'name="([^"]+)"', head).group(1)
            scale = re.search(r'scale="([^"]+)"', head)
            trace = re.search(r'WheelTrace="([^"]+)"', head)
            items = [(mm.group(1), mm.group(2))
                     for mm in re.finditer(
                         r'<Item\s+model="([^"]+)"(?:[^>]*?type="(\d)")?', body)]
            cur = found.get(sn)
            attrs = {"scale": scale.group(1) if scale else "1.000 1.000 1.000",
                     "trace": trace.group(1) if trace else None}
            if cur is None:
                found[sn] = [attrs, items, [name]]
                continue
            cur[2].append(name)
            # берём вариант с WheelTrace: он строго полнее
            if cur[0]["trace"] is None and attrs["trace"]:
                cur[0] = attrs
            if [i[0] for i in cur[1]] != [i[0] for i in items]:
                print("ВНИМАНИЕ: %s — разный список моделей в %s" % (sn, name))
    return found


def render(found):
    out = []
    out.append('<?xml version="1.0" encoding="windows-1251" standalone="yes" ?>')
    out.append("")
    out.append("<!-- Полный каталог дорожных наборов.")
    out.append("")
    out.append("     Собран vibemapper из roads.xml всех карт установки:")
    out.append("     %d %s без повторов. roads.xml — это палитра, а не сами"
               % (len(found), plural(len(found), "набор", "набора", "наборов")))
    out.append("     дороги; сами дороги лежат в levelroads.xml и ссылаются сюда")
    out.append("     по имени набора.")
    out.append("")
    out.append("     Пересобрать: python vibemapper/tools/build_roads.py -->")
    out.append("")
    out.append("<Roads>")
    seen = set()
    order = [n for _, names in GROUPS for n in names]
    missing = [n for n in found if n not in order]
    if missing:
        GROUPS.append(("Не разложено по группам", tuple(missing)))
    for title, names in GROUPS:
        real = [n for n in names if n in found]
        if not real:
            continue
        out.append("")
        out.append("    <!-- %s -->" % title)
        for sn in real:
            attrs, items, maps = found[sn]
            seen.add(sn)
            head = '    <Set name="%s" scale="%s"' % (sn, attrs["scale"])
            if attrs["trace"]:
                head += ' WheelTrace="%s"' % attrs["trace"]
            out.append("")
            out.append(head + ">")
            for model, typ in items:
                line = '        <Item model="%s"' % model
                if typ:
                    line += ' type="%s"' % typ
                line += "/>"
                if typ in TYPE_NOTE:
                    line += " <!-- %s -->" % TYPE_NOTE[typ]
                out.append(line)
            out.append("    </Set>")
    out.append("")
    out.append("</Roads>")
    out.append("")
    return "\r\n".join(out)


def main():
    root = os.getcwd()
    found = scan(root)
    text = render(found)
    dest = os.path.join(root, "vibemapper", "static", "roads_full.xml")
    if "--check" in sys.argv:
        if not os.path.exists(dest):
            print("нет", dest)
            return 1
        cur = io.open(dest, encoding="cp1251", newline="").read()
        if cur != text:
            print("roads_full.xml расходится с тем, что собирается из карт сейчас")
            return 1
        print("roads_full.xml совпадает с объединением карт: %d %s"
              % (len(found), plural(len(found), "набор", "набора", "наборов")))
        return 0
    io.open(dest, "w", encoding="cp1251", newline="").write(text)
    print("записано %s: %d %s, %d байт"
          % (dest, len(found), plural(len(found), "набор", "набора", "наборов"), len(text)))
    for sn, (attrs, items, maps) in found.items():
        print("   %-24s моделей %d, карт %2d%s"
              % (sn, len(items), len(maps), "" if attrs["trace"] else "  без WheelTrace"))
    return 0


sys.exit(main())
