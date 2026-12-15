# Программирование дронов и создание автономных беспилотных миссий

**[Открыть учебник (PDF)](main.pdf)** · [Примеры к главам](../examples/) · [Веб-симулятор](https://simulator.sakoryagin.ru/)

Учебник посвящён двум моделям «Геоскан Пионер» — Базовому и Мини 2. Вводная глава поможет выбрать среду для занятий и запустить первую программу.

## Разделы учебника

| Часть | Материалы для практики |
| --- | --- |
| I. Программирование на Lua | [Примеры](../examples/lua/) и [решения заданий](../examples/lua-tasks/) |
| II. Программирование на Python | [Основы языка](../examples/python/01_python_basics/), [библиотека pioneer_sdk](../examples/python/02_pioneer_sdk/) и [ответы к упражнениям](../examples/python-answers/) |
| III. Профессиональные навигационные системы | [Программы](../examples/python/advanced_navigation/), [карты и словари маркеров](data/) |
| IV. Пионер Мини 2 | [Python на борту](../examples/python-onboard/pioneer_sdk2/), [нейросети](../examples/python-onboard/pioneer_rknn/) и [Pioneer Bricks](../examples/python-onboard/bricks/) |
| V. ROS 2 и рой на Пионере | [ROS 2](../examples/python-onboard/ros2/) и [управление группой дронов](../examples/python-onboard/swarm/) |

Полётные программы для Мини 2, примеры ROS 2 и управления роем в рамках курса на реальных дронах не проверялись.

## Как собрать PDF на Windows

1. Скачайте репозиторий целиком. Папки `book/` и `examples/` должны лежать рядом, поскольку LaTeX берёт тексты программ из `examples/`.
2. Установите TeX Live 2024 или новее с XeLaTeX, minted v3 и Biber. Для Python 3 понадобятся пакеты `pygments` и `latexminted`.
3. Из папки `book/` запустите [build.bat](build.bat). Скрипт обновит номер сборки и создаст файл `build/main.pdf`.

Порядок глав задан в [main.tex](tex/main.tex), оформление — в [preamble.tex](tex/styles/preamble.tex). Источники собраны в [references.bib](tex/styles/references.bib).
