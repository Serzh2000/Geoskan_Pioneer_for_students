---
tags: [модуль, клиент, скриптинг]
---

# Python (`public/modules/python/`)

Программы из редактора запускаются в Pyodide, а программы из IDE могут подключаться к симулятору через мост.

## Python в браузере

- `pyodide-loader.ts` — загрузка Pyodide (Python в WASM).
- `browser-runtime.ts` — запуск скрипта прямо в браузере.
- `pioneer-js-bridge*.ts` — эмуляция `pioneer_sdk` поверх JS/`simState`
  (`pioneer-js-bridge.ts`, `-camera.ts`, `-camera-render.ts`,
  `-camera-shared.ts`, `-cv.ts`) — включая имитацию камеры и CV-примитивов.
- `pioneer-sdk-module.ts`, `pioneer-sdk-cv-prelude.ts` — подмена модуля
  `pioneer_sdk` внутри Pyodide-окружения.

## Внешний Python
- `external-bridge.ts`, `external-bridge-runtime.ts`,
  `external-bridge-binding.ts` — обвязка над [[External Python Bridge]]
  (пользователь запускает Python отдельно, вне браузера).

## Связанное

[[Editor]] · [[Autopilot]] · [[Lua]] (параллельная реализация того же API) ·
[[External Python Bridge]] · [[MAVLink Bridge]]
