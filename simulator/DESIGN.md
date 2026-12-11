---
version: alpha
name: Pioneer learning workspace
description: A flight training workbook beside a live drone simulator.
colors:
  primary: "#ff6b00"
  light-background: "#f7f7f5"
  light-surface: "#ffffff"
  light-text: "#162235"
  light-muted: "#647286"
  light-border: "#e0e5ea"
  light-accent: "#c95e09"
  dark-background: "#1d1d1d"
  dark-surface: "#242424"
  dark-text: "#f1f1f1"
  dark-muted: "#b5b5b5"
  dark-border: "#353535"
  dark-accent: "#ffad68"
  success: "#1f9d62"
  danger: "#d13b2e"
typography:
  sans:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif"
  mono:
    fontFamily: "JetBrains Mono, Fira Code, monospace"
rounded:
  control: "8px"
  panel: "12px"
  dialog: "16px"
spacing:
  control-gap: "8px"
  content-gap: "24px"
  rail-width: "264px"
  reading-width: "1184px"
  content-gutter: "28px"
  overlay-inset: "6px"
components:
  course-workspace:
    description: "Fixed header, independent course rail and one lesson scroller"
  course-tabs:
    description: "Manual keyboard activation and independent language drafts"
  lesson-stepper:
    description: "Five authored learning stages, visible gates and completed marks"
---

# Pioneer UI design context

## Overview

Product surface for Russian-speaking students learning drone programming. The job is
to understand one concept, change a small program, and observe the actual apparatus.
The user's request and docs/step-by-step-learning.md define the curriculum. There is
no Japan-market or Japanese-language scope. Desktop is primary; narrow windows must
retain all lessons, instructions and actions.

The visual reference is an instructor's flight workbook: an indexed training route
beside the current exercise. The signature is the course rail and five-stage lesson
strip. Use numbering only for the real ordered curriculum. Keep the simulator's
existing graphite, orange and pale neutral identity. Avoid dashboard statistics,
marketing heroes inside a lesson, nested card piles and duplicate navigation.

Token ownership is **runtime canonical (Model B)**. This file mirrors accepted
values; it does not generate CSS. Theme sources are public/styles/core/base.css and
public/styles/panels/panel-chrome.css. The shared composition kit for every side panel
and the textbook is public/styles/panels/panel-kit.css (`pk-section`, `pk-chip`,
`pk-seg`, `pk-row`, `pk-field`, `pk-toggle`, `pk-meter`, `pk-device`, `pk-disclosure`).
The textbook's whole recipe is one file, public/styles/panels/guide-panel.css; the
former 26-file layer stack (page/*, page-workbench, lesson-polish, course-shell,
flight-workbook, journal-academy, theme/dark-panels) is gone. The design mock and the
written contract live in docs/design/rail-redesign.html and docs/design/rail-redesign-tasks.md.
Behavior ownership is recorded in UX-CONTRACT.md.

## Colors

The base orange is reserved for the next meaningful action. Text accent and focus
use the theme-specific work accent. Surface, text, muted, border and soft tones
are consumed through --work-*; they change together with the global theme. Success
and error are accompanied by text, never communicated by color alone.

## Typography

Reuse --font-sans for Cyrillic reading and controls; use --font-mono for lesson
indices, counts and technical captions. Explanatory text uses 15 px
with 1.8 line height, practice text 13 px with 1.65 line height. The lesson title uses
25–32 px and 700 weight; its lead uses 17 px/1.75. Do not load a new font
for one feature. API names keep their real spelling; instructions and accessible
labels are Russian. Headings are sentence case, not promotional slogans.

## Layout

At desktop widths the header and context line remain fixed. The 264 px course rail
and lesson body each own their scroll; lesson copy itself has natural height.
The lesson is bounded once to 1184 px. The outer content wrapper has no additional
width cap or auto margins. Desktop body gutters are 28 px, 24 px below 1250 px and
16 px below 560 px. The desktop overlay inset is 6 px. Structural stage sections
have 24 px between them, including observation versus result/scene. The compact
header is 56 px plus an optional 28 px context line; the desktop route strip has
48 px checkpoints and 14 px vertical padding. Empty context takes no desktop space.
At 1250 px the rail becomes 240 px and practice
stacks instructions above the editor. Below 900 px, Oглавление switches between
the full course rail and the lesson, keeping the same lesson state. At 560 px the
five-stage strip wraps into two rows. No horizontal document overflow is acceptable.

The editor has a stable 400 px minimum frame during loading and after mounting,
reduced to 280 px for short windows. Reserve a
short draft-status line. Primary actions must remain reachable at short heights.
The application scrollbar baseline is global in base.css with visible thin thumbs,
engine fallbacks and a forced-colors escape path.

## Elevation & Depth

Use tonal differences and one-pixel borders inside the workbook. A flat lesson
heading precedes one stage surface; avoid wrapping every sentence in another card.
The course overlay preserves the established modal layer above the simulator.
Sticky stage navigation belongs to the lesson scroller, never the whole page.
The five checkpoints form a flight route: a real ordered index, one short stage
label and a small verb describing its purpose. Thin connectors encode sequence;
completion uses the existing real checkmark and success tone. At compact widths
the verb disappears while the checkpoint label remains visible.
API explanations are flat reference rows separated by rules. The expected task
is one surface with an accent edge. This keeps the reading hierarchy clear without
stacking rounded cards inside rounded cards. On wide lesson surfaces its task
sits in a 300 px side column; at smaller sizes it follows the explanation.

## Shapes

Controls use 8 px corners, stage panels 12 px and the outer dialog 16 px. Mobile
uses the viewport without rounded outer corners. Step indices use small circles
because they represent checkpoints; status captions do not need pills.

## Components

| Role | Runtime owner / mapping | Consumers |
| --- | --- | --- |
| Brand action | base.css --accent-color / --accent-color-strong | Primary lesson action |
| Surfaces and reading | base.css --panel-bg/--control-bg/--panel-bg-strong, panel-chrome.css --pc-* | Course rail and stages, every side panel |
| Focus / active topic | --accent-soft fill + --pc-accent text | Route stops, outline, segmented switches, rows |
| Body / indices | base.css --font-sans / --font-mono | Copy / counts / step numbers |
| Panel composition | panel-kit.css pk-section/pk-row/pk-field/pk-seg/pk-chip/pk-toggle/pk-meter/pk-device | All side panels and the textbook |
| Course geometry | guide-panel.css: 56 px header, 264 px outline, 720 px reading column, full-width practice | Textbook shell |
| Scrollbars | base.css --scrollbar-thumb/track/hover/active | All application scrollers |

Enabled buttons and summary controls have hover, focus and pressed states. Busy
is described in a live status; disabled controls remain legible and their reason is
nearby. Selected tabs have a bottom accent and aria-selected; current lesson has
an inset rail marker and aria-current. Native selects deliberately retain platform
popup behavior. No screen-local select implementation is introduced.

Tabs, outline, stage gates, draft recovery and modal focus are shared across lessons.
Motion is limited to existing short state transitions; reduced motion disables it.
No ambient animation is needed in a reading or coding exercise.

## Do's and Don'ts

- Keep one route to the current lesson and one ordered stage strip.
- Reserve space for row actions; revealing a hover action must not move another button under the pointer.
- Keep Python/Lua drafts separate; display course progress once, excluding extras.
- Keep code, explanations and error recovery readable in both themes.
- Do not put the full curriculum, a second lesson grid and a start banner above every exercise.
- Do not imply Blockly has 108 lessons or that completing Lua validates Python code.
- Do not use hardcoded blue as an alternative active-state system.

## Simulator tools · October 2026

Use the existing Inter/monospace typography, graphite and orange control language.
The desktop tool disclosure has one fixed slot above the rail icons. Its position
and hit target never depend on scene width; hover does not reveal panels. An open
panel and a pinned rail both close through that disclosure. Narrow layouts keep
their existing always-visible tool navigation.

The editor owns a VS Code style bottom console (260px initially, bounded to 65% of
available content height while docked, with a full-height maximize action). The reference and notification drawers share a side
slot within the code area; neither covers terminal output. Utility buttons share
pressed/expanded state, localized action labels and focus restoration. Escape
closes one visible utility at a time. The simulator console accepts commands;
the Output tab retains the flight journal and the Problems tab shows actual warnings/errors.

Telemetry is one flight readout with altitude as the dominant value, speed and
flight time as peers, and a battery meter. Hardware indicators form two separate
sections. Their dark physical board and unlit pixels stay dark in both themes;
inline emitted RGB values remain owned by the simulator. Values never become
live announcements at the 50ms update cadence. Styling belongs to telemetry.css.

The scene manager prioritizes its searchable object tree and selection properties.
Terrain templates and JSON transfer use native disclosures, with the selected
terrain visible in the closed summary. Selection never creates a terrain; the
separate Add action does. Object actions and protected-object behavior retain the
existing owners. Styling belongs to the existing workbench/polish recipes.
Telemetry starts at 320px and the scene manager at 420px; each remembers its own
resized width independently of editor autofit.

## Sidebar component ownership · October 2026

All side panels share one header recipe in `layout/panel-shell.css`: 52 px height,
sentence-case 15 px/650 title and a 36 px close control. Optional subtitle layout is
a content variant; editor toolbar geometry stays with the editor owner. Common
body padding and section spacing are `base.css --panel-content-pad/gap` at 16 px.
Narrow layouts use the existing responsive header-height token.

`panels/panel-chrome.css` owns the shared `--pc-*` surface and text tones, keyboard
focus and reduced motion. It contains no second header recipe. Light muted text
is #566274; light accent/success/warning/danger are #a84a00/#17744a/#8d4b07/#b3261e.
Dark counterparts are #a8a8a8 and #ffad68/#6fd69c/#f6c260/#ff9a90. The raw orange
brand token owns solid actions; semantic text tokens keep small labels readable.

`core/forms.css` owns global fields and `.btn-primary/.btn-secondary`: 36 px
minimum controls, 8 px corners, visible hover/focus/pressed/disabled states and
no translated hover motion. Native selects retain native popup behavior. Feature
recipes set only their required geometry and business-specific states. Global
scrollbars stay owned by `base.css`; side panels never hide thumbs until hover.

Journal typography, filters and event rows live in `panels/logs.css`. Telemetry owns
physical LED surfaces in `panels/telemetry.css` and consumes the same panel tokens.
Historical dark workspace/header/telemetry overrides are removed after token migration.

## Panel kit · October 2026

Every rail panel (Телеметрия, Рой, Менеджер сцены, Пульт, Настройки) and the textbook
are composed from `panels/panel-kit.css`. The header is 52 px with a title, one status
chip slot (`pk-chip`, tone by fill) and the 36 px close control; the body is flat
`pk-section` blocks separated by one rule, never cards inside cards. The only card is
`pk-device` for physical surfaces (LED boards, scene previews, code). Lists use 44 px
`pk-row` with selection by `--accent-soft` fill and in-row actions that keep their
slot; fields use `pk-field` with the label above a 36 px control; mode switches are
`pk-seg`, on/off settings are `pk-toggle` + `pk-switch`. State is always a fill: no
underlines, edge stripes, gradients, glows or `!important`. The three world panels
(Сцена, Рой, Полёт) each open at 384 px, so switching tools keeps the scene in place.
Each remembers its own manually resized width. Their titles are 19 px, and the header
status is unboxed text with a dot for flight state. General tools default to 360 px.
The code editor always fills the workspace;
controller setup uses a full-window dialog matching the textbook. Other tool panels
keep the scene visible beside them. The rail separates workspace
panels from utility buttons with a rule and labels every button through one
`data-tooltip` mechanism; the theme button is an action, never an active tab.

## Рабочие контролы · 14 октября 2026

Переключатели камеры используют `pk-seg` и общие `--pc-*`/`--pk-*` токены,
доступные также внутри `.scene-container`. Выбор обозначается сплошной оранжевой заливкой
и тёмным текстом; клавиатурный фокус имеет отдельный контур.
Кнопки камеры сохраняют 36 px высоты, при грубом указателе — 44 px.
Контролы редактора имеют 40 px в узком окне и 44 px при грубом указателе.
Компас сохраняет размер видимых дисков, области нажатия расширены до 24 px.
В учебной сцене группы режимов переносятся целиком вместо скрытия горизонтальным скроллом.

У списка примеров есть постоянный слот подписи 24 px: загрузка и недоступность
показаны текстом рядом с полем. Пустой слот сохраняет геометрию при успешной загрузке.


## Навигация и справочник · 14 октября 2026

На компьютере редактор может делить рабочую область со сценой. Во вкладке «Код»
файл, модель и язык собраны в шапке на общей поверхности. Кнопка «Запустить»
подписана и стоит внизу рядом с состоянием дрона, стопом и сбросом.
На сцене эти же кнопки доступны справа снизу. Ctrl/Cmd+Enter работает внутри редактора.
«Пульт» использует окно с геометрией учебника: отступ 16 px, ширина до 1480 px,
вся доступная высота и прокрутка содержимого. Настройки каналов сохранены.

Справочник открывается из шапки редактора. В широкой вкладке он занимает колонку
рядом с кодом, в узкой — область редактирования. В справочнике указана активная
среда. Ученик может выбрать раздел или найти функцию через поиск с клавиатуры.
Синтаксис, параметры и примеры видны в раскрытой записи.
«Объекты» и «Окружение» стоят рядом с «Орбитой» и «Полётом»
в нижнем ряду и используют такой же pk-seg; на узком экране группы размещены выше блока запуска. Рельса 72 px: все
подписи центрированы в области 64 px и помещаются целиком.

Панель расстановки объектов располагается выше блока запуска; запуск, стоп и
сброс остаются доступными в этом режиме. На коротком экране каталог прокручивается
внутри своей панели. Открытие справочника переводит фокус в поиск.

## Инструменты рабочей области

«Сцена», «Рой», «Полёт», «Дрон», «Аккаунт» и «Настройки» используют одну шапку
с названием слева, статусом при наличии справа и кнопкой закрытия. Общая ширина
при первом открытии на компьютере составляет 384 px. Сохранённая ширина
применяется отдельно для каждой панели. На телефоне панели занимают ширину окна.

У шапки и содержимого общий отступ 16 px. Основные группы занимают ширину
панели и используют тонкую рамку, общую полосу заголовка и внутренний отступ
12 px. Подписи, значения и поля внутри группы выравниваются по одним колонкам.
Оранжевый выделяет основное действие и выбранные элементы. График полёта
и приборы дрона используют смысловые цвета данных, а поля и переключатели
используют общие токены темы.

## Панель запуска

Панель открывается на «Выводе». Строки программы и события полёта используют
моноширинный шрифт. Вкладка «Команды» показывает примеры и элементы управления
сеансами рядом с полем ввода. Высоту можно изменить разделителем или развернуть
панель на всю область кода. Сообщение симулятора использует постоянную область
внизу. По кнопке «Подробнее» открывается история сообщений.

Выбор камеры имеет сплошную акцентную заливку,
контрастный тёмный текст и переход 160 мс; уменьшение движения отключает переход.

## Book view · October 2026

Every lesson list of the textbook is also laid out as a book: the numbered course (Lua 72, Python 108), the ten
extra practice tasks of each text track (the last chapter «Доп»), and the ten Blockly assignments (their workspace
sits on the code sheet). Every topic has the same three parts, which the student may open in any order:

1. **Теория** — the fragment the lesson is built for, explained, with an example read piece by piece.
2. **Демонстрация** — the same example runs in the simulator while the student watches.
3. **Практика** — the lesson's task, the code sheet (or the Blockly workspace) and the check. A passed check
   ends the lesson (a stamp and the way to the next one); there are no gates between the parts.

The examples are authored per lesson in `book/examples/` (one file per chapter, `topics.ts` for the extra
tasks and Blockly) and are run by `tests/mission-guide-examples.test.ts` in the same harness as the lessons, so none
of them can fail to run or give away the task. The plain page keeps the five-stage walkthrough and is reachable with
«Показать обычный вид урока»; the choice is remembered in `pioneer:mission-guide:book:v1`, the part a lesson was left on
in `pioneer:mission-guide:book-step:v1`. Owners: `modules/ui/mission-guide/book/` and `panels/book.css`.

The page is paper in both themes (cream, ink, a large serif); the desk and the bar above it follow the application
theme. Inside the sheet the application's tokens are set back to their light values, so the shared components (buttons,
verdicts, diagnostics, fields) draw themselves light on the paper without overrides. Orange stays the next action: the
primary button of the spread. Navigation is bookmarks: numbered lesson tabs and the language (a segmented control) in the
bar, the three parts as folder tabs on the top edge of the sheet (the open one is the sheet's own paper), chapter tabs on
the outer edge (the open chapter spells its title vertically); each row is named in the margin. Tab state is fill, never an
underline. Labels are sentence case; the only capitals are the running head of a printed page, which says the lesson and
the part. The practice page is built from three parts: the lead (what to achieve), the recipe (what to build, a numbered
sequence whose bold values are the numbers to type), and the bench (the editor or the Blockly workspace with its own
action strip and status line); hints, the ready solution and references are quiet rows under it. The result page holds
the scene and the verdict, which already carries the goal, so the goal is never printed twice. Below 1060 px the two
pages stack.

Volume identity (`panels/book-volumes.css`, `book/volume-marks.ts`, driven by `data-book-volume` on `.book`): the three volumes are
three books on one shelf with the same design language. Each has a binding colour (Python deep teal-green #1d6a5a, Lua indigo
#3d4a9c, Blockly raspberry #9a2c52; never orange, which stays the next action) and a drawn mark (a prompt, a crescent, a brick).
The identity lives in the object, not in fills across the text: the page edges are tinted and the last two edge layers are the
cover board (`--bk-cover`, `--bk-cover-2`), a ribbon of the volume (mark and name in Caveat) hangs from the top edge beside the
gutter (at the right edge when the pages stack) and is outside the pages, so a turning leaf passes over it; the inactive folder
tabs are cut from the volume's paper; the running head says «Том Python · …» with the mark, the page foot names the volume; in the
bar's volume control every segment carries its mark and the open one is filled with its own colour. Colour is never the only
sign (mark and written name), text and marks on the cream paper keep contrast above 4.5:1.

Sanctioned exception to "no new font": the reading text is a serif (Source Serif 4, OFL) and the margin labels a
handwriting (Caveat, OFL), both bundled in `assets/fonts/book/` and scoped to `.book`. Controls, verdicts,
diagnostics, flight record and the editor keep Inter/mono.

The book is a physical object, and that is the one place its shading differs from the flat panels: the open spread
rests on stacked page edges (box-shadow layers, thicker on the side with more pages, from the share of the volume
already read) and its gutter is shaded with a narrow gradient. Pages that can be turned carry a peeled corner (`.book-curl`, bottom outer corners; `book/curls.ts`, `panels/book-turn.css`): a
curved fold, the back of the paper (cream, darker into the crease, with the page grain) over the sheet beneath it, a soft
shadow under the flap. It is a corner at rest and peels further as the pointer comes near the corner of the sheet (not only
over the corner itself; the sheet writes the proximity into `--near`), fully on hover, focus and press; only the folded
part answers the pointer, nothing under it is tinted, and it is absent where the page cannot be turned. Turning plays an 880 ms page curl (`book/turn.ts`) staged on top of the already redrawn spread from copies of the
old pages (the live scene, editor and workspace are left out of the copies; the scene's place on the turning page is the dark
floor of the scene): a straight fold sweeps from the pressed corner (it starts as the diagonal of the peeled corner and
straightens toward the spine), the part of the paper beyond it is laid back over the rest, its back showing the next page the
right way round. Where the paper turns over the fold it is rolled round a cylinder, a narrow band of the back, squeezed,
lit and shaded as a curve whose radius grows while the leaf is in the air and shrinks to nothing as it lies down; the leaf
casts a soft shadow on the page it uncovers and the gutter keeps its shading. Every frame is computed in script (requestAnimationFrame)
and writes only clip paths and transforms of a few copies. The live overlays of the new spread (scene gizmo, camera buttons,
view-mode bar) are hidden while `data-turning` is set on the sheet and fade back in once the leaf has landed, so nothing of the
new page floats above the turning paper. It plays only between spreads of one
volume in the two-column layout and never under `prefers-reduced-motion`.

### Book view: the printed viewport, drawn actions, printed paper

The demonstration page has one figure, the plate «Сцена симулятора» (`book/scene-plate.ts`, `book/scene-print.ts`,
`panels/book-scene.css`): the viewport of the simulator. Before the example runs it is an ink print of that very viewport,
an engraving of what the 3D scene looks like now (the drone on its pad, the grid, the horizon): the live WebGL frame is
rendered once and read in the same task (`renderer.render` then `drawImage`, so no `preserveDrawingBuffer`), turned into
contour lines (difference of two blurs, heavier where the contrast is) and two-direction hatching by luminance band, in the
ink colour on transparent canvases with a slight wobble; it is cached by size and what the viewport shows and taken again
when the scene reset brings the drone back. When the example runs, the pen tears the print off along a ragged paper edge
(a CSS mask sweep of about a second: the sheet with the lines first, the hatching a moment behind) and the live scene, with
its volume, colour and motion, is there under it. Stopping prints the scene again and lays the print back over it. The live
scene stays mounted in `#mission-guide-scene-preview-host` the whole time and is never masked (a WebGL canvas under a mask
can paint black); in the print state a sheet of paper lies over it and the host takes no pointer, so its controls (gizmo,
camera buttons, view bar) are hidden by the paper and are the page's own again once the scene is live. Under
`prefers-reduced-motion` the states switch at once. The LED strip with sliders on the theory page (`book/ledbar.ts`) is
the one other figure.

The actions of a page are drawn pictograms with a handwritten caption (`book/glyphs.ts`, `.book-stamp-btn`), not buttons;
orange marks the next action. The task is set in a frame with the label on its edge and one sentence to a numbered line
(`renderAssignment`). A question is answered by a tick in a box that a pencil draws (`.ck-*`), never by a drop-down. The
pages have a paper grain that lies over the ink as well as under it (`--bk-grain`, `.book__sheet::after`); frames, the
plate and the editor (theme `pioneer-paper`, transparent background) are the page itself, not cards on it.


## Ordinary textbook practicum · November 2026

The ordinary textbook has two freely selectable screens, owned by
render/walkthrough.ts: renderPracticum. «Разобраться» shows the explanation and
lesson objective openly, alongside an optional prediction. It ends with «К практике».
«Практика» gives the task its own full-width section above the editor and scene;
the two working surfaces have equal height and share the available width, rather
than squeezing into two columns beside a third instruction column. Inspection
lessons put the scene before the answer sheet, including on narrow windows.
The runtime result, takeaway and explicit completion stay below the working area.

Navigation uses panel-kit.css pk-seg/pk-seg__btn, with a visible selected fill and
shared focus/disabled states. Reading uses the existing sans font, 18 px lead and
15 px supporting copy, never a collapsed explanation. Tokens remain runtime-owned.
Prediction uses native buttons with aria-pressed and never gates practice or
invalidates a run. The shared renderer and guide-panel.css own the composition.
The book keeps independent reading/demonstration/practice navigation and styling.
Screen choice, drafts and inspection answers survive in-app screen switches;
no page-reload persistence is promised for drafts. Switching disables during runs.


Practice density revision: keep title and book switch on one row, compact the task
and run controls, and reserve equal 260–400 px code/scene frames. Do not show an
idle result duplicating the task. Actual diagnostics stay visible; the flight
journal and takeaway are optional disclosures. Reading retains natural spacing.


Practicum grouping: explanation and optional prediction are separate peer groups;
the lesson task and «К практике» share one full-width action group beneath them.
Practice instructions use one compact tonal band; inspection answers and their
check/reset controls share one bordered panel. Completion navigation is a flat
footer. Grouping must preserve the compact code/scene geometry.


Inspection scene proportion: on windows taller than 760 px, cap the viewport
column at 960 px beside the 300 px answer panel and center the pair. Scene height
is 44vh bounded to 360–500 px. Short windows keep the compact practice geometry.


Inspection worksheet revision: renderPracticum uses explicit optional answers slots
to place a single scene beside a 360 px worksheet. Task, answers, check/reset and
compact feedback belong to that worksheet; do not spread them over full-width
bands. Suppress duplicate run banners and flight journals for inspection-only
lessons. Coding lessons retain their established layout.


Reading order is explicitly numbered: 1 Разберитесь, 2 Предположите (optional),
3 Что нужно сделать. Inspection scene aligns with the lesson content/tab rail;
the first column uses all remaining space beside the 360 px worksheet, without
centering or a separate maximum width.


The ordinary textbook moves its active lesson header (title, completion mark and
course/lesson position) into #mission-guide-title after each render. Book view
restores the generic «Учебник пилота» label. Body starts with the screen switch;
book-view control shares that row. The original heading ID and course navigation
ownership remain unchanged.


Successful practice now replaces task/editor/scene with a compact review containing
the verdict, retry, optional journal/takeaway and explicit completion. Failure and
pending checks retain the workspace. «Вернуться к практике» preserves draft and
runtime evidence and dismisses only that exact successful result; a later successful
run opens its review again. A changed source cannot display stale success.
Book behavior remains independent. The two existing screen switches remain.
