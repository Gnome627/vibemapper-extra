"""Каталог тайлов: что вообще бывает и как это выглядит.

Читает два файла игры:

    data/tiles/tileinfo.xml    102 типа: имя и файл текстуры
    data/tiles/tilesprops.xml  физический класс: ROCK / GROUND / GRASS / SAND

Физического класса мало
-----------------------

В `tilesprops.xml` бетон, плитка и технические покрытия лежат в
`ROCK_GENERAL` — вместе с горами. Для физики это верно (сцепление и трение
такие же), но для рисования никуда не годится: бетонная площадка не должна
краситься как скала.

Поэтому здесь заведён отдельный **визуальный** класс. Он не выдуман, а
разделён по замерам оригинальных карт: усреднённый цвет дневного лайтмапа и
средний уклон рельефа под каждой группой, девять карт, 295 тысяч ячеек.

    группа   R      G      B      яркость  зелень   уклон
    rock     0.879  0.840  0.901  0.859    -0.050   27.0
    grass    1.051  1.062  0.923  1.043    +0.074   13.1
    ground   1.109  1.039  1.054  1.062    -0.042   16.6
    sand     1.258  1.267  1.251  1.263    +0.012    4.6
    snow     1.650  1.743  2.486  1.799    -0.325   23.5
    water    0.226  0.597  1.052  0.538    -0.042    4.1
    tech     1.110  1.144  1.399  1.163    -0.111    6.2
    swamp    0.671  0.760  0.663  0.722    +0.092   19.1

Цвета относительные: 1.0 — средняя яркость карты. Так они не зависят от
того, какая карта светлее.

Два вывода, ради которых всё и затевалось:

  * **tech лежит на ровном, а не на склонах** — 6.2 градуса против 27 у
    камня. Значит генерировать его по крутизне нельзя, это площадки;
  * **tech заметно светлее среднего и уходит в серо-голубой**, а не в
    бежевый: яркость 1.16 при синеве 1.40. От камня (0.86, тёмный) он
    отличается сильно.

Вода отдельно: там, где тайл `water_ground`, оригинал красит лайтмап синим
(R 0.23 против 1.0 на суше). А вот по `water.raw` такого нет — мокрых ячеек
там втрое больше, чем тайлов воды, и над лишними лайтмап обычный
коричневый. То есть видимую воду задаёт тайлмап, а не `water.raw`.
"""

import io
import os
import re

PHYS_TO_GROUP = {
    "GRASS": "grass",
    "SAND": "sand",
    "ROCK": "rock",
    "GROUND": "ground",
}

GROUPS = ["grass", "ground", "rock", "tech", "sand", "swamp", "snow", "water"]

GROUP_TITLES = {
    "grass": "трава",
    "ground": "земля",
    "rock": "камень",
    "tech": "техноген",
    "sand": "песок",
    "swamp": "болото",
    "snow": "снег",
    "water": "вода",
}

# Замеры по девяти оригинальным картам, см. заголовок модуля.
GROUP_COLOR = {
    "rock":   (0.879, 0.840, 0.901),
    "grass":  (1.051, 1.062, 0.923),
    "ground": (1.109, 1.039, 1.054),
    "sand":   (1.258, 1.267, 1.251),
    "snow":   (1.650, 1.743, 2.486),
    "water":  (0.226, 0.597, 1.052),
    "tech":   (1.110, 1.144, 1.399),
    "swamp":  (0.671, 0.760, 0.663),
}

GROUP_SLOPE = {
    "rock": 27.0, "grass": 13.1, "ground": 16.6, "sand": 4.6,
    "snow": 23.5, "water": 4.1, "tech": 6.2, "swamp": 19.1,
}


# Настоящий снег — только эти два. Замер: у них яркость лайтмапа 1.90 и
# 1.69 при синеве 2.7 и 2.2, то есть бело-голубые. А `snow_marcescent_dark`,
# несмотря на имя, даёт 1.07 при зелени +0.02 — это увядшая трава, и в
# tilesprops.xml он честно лежит в GRASS_GENERAL. Красить его белым, как
# делала первая версия классификатора, — заметная ошибка на карте.
SNOW_TILES = {"snow_crag1", "snow_ground1"}


def visual_group(name, phys):
    """Визуальный класс тайла по имени и физическому классу.

    Порядок проверок важен: `sandtech1` — это техноген, а не песок, а
    `rocks_grass_dark` — камень, хотя в имени есть трава."""
    n = name.lower()
    if "water" in n:
        return "water"
    if n in SNOW_TILES:
        return "snow"
    if "swamp" in n:
        return "swamp"
    if "tech" in n or "concrete" in n or "stony_covering" in n:
        return "tech"
    return PHYS_TO_GROUP.get(phys, "ground")


def _phys_classes(root):
    path = os.path.join(root, "data", "tiles", "tilesprops.xml")
    text = io.open(path, encoding="cp1251").read()
    body = text[text.index("<tiles>"):]
    out = {}
    for name, typ in re.findall(r"<(\w+)\s+type=\"(\w+)\"", body):
        out[name.lower()] = typ.split("_")[0]
    return out


def load_catalogue(root):
    """Список тайлов: name, file, region, phys, group.

    Порядок — как в tileinfo.xml. Он же порядок, в котором игра нумерует
    типы, поэтому менять его нельзя."""
    path = os.path.join(root, "data", "tiles", "tileinfo.xml")
    text = io.open(path, encoding="cp1251").read()
    phys = _phys_classes(root)
    out = []
    pat = r"<type\s+name=\"([^\"]+)\"[^>]*>\s*<tile\s+file=\"([^\"]+)\""
    for name, file in re.findall(pat, text):
        key = file.replace("/", "\\").split("\\")[-1]
        key = key.rsplit(".", 1)[0].lower() if "." in key else key.lower()
        ph = phys.get(key, phys.get(name.lower(), "GROUND"))
        region = file.split("\\")[0] if "\\" in file else ""
        out.append({
            "name": name,
            "key": key,
            "file": file,
            "region": region,
            "phys": ph,
            "group": visual_group(key, ph),
        })
    return out


def by_region(catalogue):
    """Тайлы, разложенные по наборам region1..region4."""
    out = {}
    for t in catalogue:
        out.setdefault(t["region"], []).append(t)
    return out
