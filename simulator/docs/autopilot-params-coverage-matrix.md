# Матрица параметров автопилота

В поставляемых профилях 291 уникальный ключ. Для 115 ключей в последнем столбце приведены наблюдаемый эффект и тест, который его проверяет. Например, скорость взлёта проверяется по движению дрона, а смещение магнитометра — по показанию конкретной оси. Ещё 176 значений сохраняются и экспортируются для платы. В мастере они помечены «Только профиль».

| Набор | Всего | Есть индивидуальное описание | Подключены к модели через панель |
|---|---:|---:|---:|
| Классический 1.6.7178 и встроенный учебный профиль | 193 | 182 | 80 |
| Каждый из трёх профилей python-jump, radio и pi-OS | 248 | 209 | 111 |
| Имена из словаря Mini 2 | 232 | 188 | 97 |
| Объединение без повторов | 291 | 222 | 115 |

Столбец «Наборы» использует обозначения **К** для классического профиля, **П** для трёх готовых профилей с одинаковым набором имён и **М** для словаря Mini 2. Принадлежность к словарю описывает доступные имена. Активные значения задают общий профиль симулятора и индивидуальные настройки программного интерфейса дрона.

Столбец «Справка» отражает то, что показывает редактор. **Geoscan** означает описание из руководства производителя. **Station** означает индивидуальную подсказку Station 1/2. **Группа** означает автоматическую подпись группы. В прежней матрице «Нет» в столбце сайта относилось к одной странице руководства, при этом для многих таких ключей в редакторе есть справка Station. `Flight_com_landingAlt` упоминается в описании скорости посадки. [Руководство Geoscan](https://docs-beta.geoscan.ru/pioneer/instructions/pioneer-standart/settings/autopilot_parameters.html) · [Источники справки](../public/modules/ui/settings/autopilot-params-model/template.ts)

«Только профиль» означает, что панель хранит и экспортирует значение для данной платы. У идентификаторов и аппаратных регистров это ожидаемо. Для программного RC SDK2 отдельно указаны ключи, которые читает его собственный словарь. [Проверка полёта и ограничения модели](autopilot-params-integration.md) · [Исполняемая схема](../public/modules/autopilot/parameter-schema.ts)

## Battery

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `Battery_overCurrent` | М | Группа | Только профиль. |
| `Battery_overHeat` | М | Группа | Только профиль. |

## BoardPioneerMiniV2

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `BoardPioneerMiniV2_motor_addrs` | М | Группа | Только профиль. |
| `BoardPioneerMiniV2_motor_beep` | М | Группа | Только профиль. |
| `BoardPioneerMiniV2_motor_dirs` | М | Группа | Только профиль. |
| `BoardPioneerMiniV2_motor_poles` | М | Группа | Только профиль. |
| `BoardPioneerMiniV2_motor_step` | М | Группа | Только профиль. |

## BoardPioneer

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `BoardPioneer_auxUMux` | К, П | Station | Только профиль. |
| `BoardPioneer_baudrate` | К, П | Station | Только профиль. |
| `BoardPioneer_logger` | К, П | Station | Только профиль. |
| `BoardPioneer_modules_actionCam` | К | Группа | Только профиль. |
| `BoardPioneer_modules_esp32` | П | Station | Только профиль. |
| `BoardPioneer_modules_gnss` | К, П | Station | Разрешает плату ГНСС Базового Пионера. При 0 глобальная команда отклоняется, при 1 принятая глобальная команда подключает виртуальный приёмник. Mini 2 использует собственную модель ГНСС. [Полёт с параметром](../tests/autopilot-teaching-gnss.test.ts). |
| `BoardPioneer_modules_ledBoard` | П | Группа | Только профиль. |
| `BoardPioneer_modules_ultrasonic` | К, П | Station | Только профиль. |
| `BoardPioneer_motor_addrs` | П | Группа | Только профиль. |
| `BoardPioneer_motor_beepPwmUs` | П | Группа | Только профиль. |
| `BoardPioneer_motor_dirs` | П | Группа | Только профиль. |
| `BoardPioneer_motor_poles` | П | Группа | Только профиль. |
| `BoardPioneer_pwmTest` | П | Station | Только профиль. |
| `BoardPioneer_radiocraft` | К, П | Station | Только профиль. |
| `BoardPioneer_rc` | П | Station | Только профиль. |
| `BoardPioneer_rotation` | П | Station | Только профиль. |
| `BoardPioneer_scriptDelayMs` | К | Группа | Только профиль. |

## Board

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `Board_number` | К, П, М | Station | Только профиль. |
| `Board_serial` | К, П, М | Station | Только профиль. |
| `Board_type` | К, П, М | Station | Только профиль. |
| `Board_version_major` | К, П, М | Station | Только профиль. |
| `Board_version_minor` | К, П, М | Station | Только профиль. |

## Copter

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `Copter_alt_b` | К, П, М | Station | Вес заданной скорости в пропорциональной части вертикального контура AUTO. [Тест](../tests/fsm.test.ts) |
| `Copter_alt_heightOff` | К, П, М | Station | Только профиль. |
| `Copter_alt_i` | К, П, М | Station | Интегральная коррекция ошибки вертикальной скорости AUTO с ограничением накопления и сбросом при смене фазы. [Тест](../tests/fsm.test.ts) |
| `Copter_alt_maxDelta` | П, М | Station | Ограничивает скорость изменения вертикальной тяги. Взлёт с меньшим значением медленнее набирает вертикальную скорость. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_alt_minHeight` | К, П, М | Geoscan | Порог достоверности нижнего дальномера в Lua, SDK и ROS 2. Независимый Ranger и барометр имеют собственные показания. Регулятор позиционирования использует координаты сцены. [Тест](../tests/autopilot-range-shock.test.ts) |
| `Copter_alt_p` | К, П, М | Station | Пропорциональная коррекция ошибки вертикальной скорости AUTO. [Тест](../tests/fsm.test.ts) |
| `Copter_alt_useGnssAlt` | П, М | Station | Только профиль. |
| `Copter_alt_wBaro` | К, П, М | Station | Полоса фильтра барометрической высоты. В учебной модели выражена в Гц. Меняет задержку измерения и высоту начала посадки по показанию Lua. [Тест](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `Copter_alt_wRange` | К, П, М | Station | Только профиль. |
| `Copter_alt_wRtk` | К, П, М | Station | Только профиль. |
| `Copter_flyWithoutRc` | К, П, М | Geoscan | Допуск к подготовке без пульта при 1. При 0 требуется связь. В SDK2 входит также в комплект условий приёма виртуальных RC-команд. [Тест](../tests/autopilot-rc-parameters.test.ts) |
| `Copter_landedState` | К, П, М | Station | Только профиль. |
| `Copter_landingTimeout` | П, М | Группа | Только профиль. |
| `Copter_man_aidManAttScale` | П, М | Группа | Только профиль. |
| `Copter_man_aidManVelScale` | П, М | Группа | Только профиль. |
| `Copter_man_attScale` | К, П, М | Geoscan | Масштаб скорости и угла крена/тангажа при управлении стиками в STABILIZE. [Тест](../tests/autopilot-rc-parameters.test.ts) |
| `Copter_man_flip` | К, П, М | Station | Только профиль. |
| `Copter_man_flipAccT` | П, М | Station | Только профиль. |
| `Copter_man_flipAngRate` | П, М | Station | Только профиль. |
| `Copter_man_rcMode0` | К, П, М | Station | Назначение режима для первого положения CH5. В парном тесте меняет горизонтальное перемещение при одинаковом стике. [Тест](../tests/autopilot-rc-parameters.test.ts) |
| `Copter_man_rcMode1` | К, П, М | Station | Назначение режима для второго положения CH5. HEADLESS сохраняет направление в мировых осях при повороте дрона. [Тест](../tests/autopilot-rc-parameters.test.ts) |
| `Copter_man_rcMode2` | К, П, М | Station | Назначение режима для третьего положения CH5. Меняет режим и реакцию на стик с учётом диапазона, заданного в мастере. [Тест](../tests/autopilot-rc-parameters.test.ts) |
| `Copter_man_thrLanding` | М | Группа | Только профиль. |
| `Copter_man_velScale` | К, П, М | Geoscan | Масштаб горизонтальной скорости стиков в ALTHOLD и LOITER. Дополнительно действует предел модели дрона. [Тест](../tests/autopilot-rc-parameters.test.ts) |
| `Copter_man_vzScale` | К, П, М | Geoscan | Масштаб ручного набора и снижения для STABILIZE, ALTHOLD и LOITER. [Тест](../tests/autopilot-rc-parameters.test.ts) |
| `Copter_man_yawScale` | К, П, М | Geoscan | Чувствительность стика курса и скорость доводки угла в AUTO. Размерная команда SDK на угловую скорость сохраняет запрошенную скорость. [Тест](../tests/autopilot-rc-parameters.test.ts) |
| `Copter_manualLossAct` | П, М | Группа | Только профиль. |
| `Copter_maxRpmDelta` | М | Группа | Только профиль. |
| `Copter_maxTakeoffAng` | К, П, М | Station | Допуск автоматического взлёта по абсолютному крену и тангажу, в градусах. Старт с пульта проходит отдельной веткой. [Тест](../tests/autopilot-profile-limits.test.ts) |
| `Copter_measureEndH` | К | Группа | Только профиль. |
| `Copter_minPwm` | К, П, М | Station | Минимальная скважность виртуальных регуляторов в полёте. Поднимает нижнюю границу расчётных оборотов и может вызвать защиту по оборотам. [Тест](../tests/autopilot-power-area.test.ts) |
| `Copter_motorCheckTime` | К, П, М | Geoscan | Предельное окно раскрутки четырёх модельных моторов. Ноль отключает проверку. Допуск рассчитывается сразу, в том числе для последовательных arm и takeoff. [Тест](../tests/autopilot-motors.test.ts) |
| `Copter_nearHomeDist` | П, М | Группа | Только профиль. |
| `Copter_offHeight` | К, П, М | Station | Высота над опорой, ниже которой начинается отсчёт выдержки для усиленного снижения в конце посадки. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_optFlow_bandwidth` | К, П, М | Station | Полоса низкочастотного фильтра потока в Гц. Меняет отклик при изменении относительной скорости над поверхностью. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `Copter_optFlow_delaySamples` | М | Группа | Только профиль. |
| `Copter_optFlow_logging` | М | Группа | Только профиль. |
| `Copter_optFlow_maxHeight` | К, П, М | Station | Верхняя граница пригодной выборки оптического потока. Дополнительно действует физический диапазон модели датчика 6 м. [Тест](../tests/autopilot-profile-limits.test.ts) |
| `Copter_optFlow_posK` | М | Группа | Только профиль. |
| `Copter_optFlow_scale` | К, П, М | Station | Масштаб измеренной угловой скорости оптического потока. Калибровочный коэффициент базового виртуального датчика равен 0,048. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `Copter_optFlow_useDynamicBW` | М | Группа | Только профиль. |
| `Copter_optFlow_useDynamicPosK` | М | Группа | Только профиль. |
| `Copter_overturnThr` | К, П, М | Station | Отключает моторы в полёте, когда косинус полного наклона дрона опускается ниже порога. При штатном нуле граница составляет 90°. [Тест](../tests/autopilot-failsafe.test.ts) |
| `Copter_pos_aMax` | К, П, М | Geoscan | Предел модуля горизонтального ускорения и расчёт торможения перед точкой. [Тест](../tests/autopilot-gain-response.test.ts) |
| `Copter_pos_attFb` | П, М | Station | Только профиль. |
| `Copter_pos_decK` | К, П, М | Station | Только профиль. |
| `Copter_pos_decReg` | К, П, М | Station | Только профиль. |
| `Copter_pos_failSpeed` | К | Группа | Только профиль. |
| `Copter_pos_ff0` | К, П, М | Station | Вес опережающего задания положения на маршруте с заданной длительностью. Меняет горизонтальную скорость при слежении за траекторией. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_pos_ff1` | К, П, М | Station | Вес заданной скорости на временном маршруте. Меняет фактическую скорость слежения. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_pos_ff2` | К, П, М | Station | Вес заданного ускорения на разгоне временного маршрута. Меняет фактическое ускорение. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_pos_gpsK` | К, П, М | Station | Только профиль. |
| `Copter_pos_gpsT` | К, П, М | Station | Только профиль. |
| `Copter_pos_k` | К, П, М | Station | Множитель реакции на горизонтальную ошибку положения в AUTO. [Тест](../tests/fsm.test.ts) |
| `Copter_pos_magHeading` | К, П, М | Station | Только профиль. |
| `Copter_pos_maxAttitude` | К | Группа | Предел наклона AUTO в радианах. Модель ограничивает также горизонтальное ускорение, достижимое при этом наклоне. [Тест](../tests/autopilot-gain-response.test.ts) |
| `Copter_pos_maxError` | К, П, М | Station | Порог отклонения в метрах от промежуточного задания маршрута с заданным временем. При превышении маршрут перестраивается к исходной цели. Ноль отключает перестроение. [Тест](../tests/autopilot-flight-profile.test.ts) |
| `Copter_pos_maxIstep` | П, М | Группа | Только профиль. |
| `Copter_pos_vDesc` | К, П, М | Station | Добавка к скорости посадки на участке выше landingAlt. [Тест](../tests/fsm.test.ts) |
| `Copter_pos_vDown` | К, П, М | Geoscan | Предел вертикальной скорости снижения на маршруте. На посадке действует собственный профиль. [Тест](../tests/fsm.test.ts) |
| `Copter_pos_vLanding` | К, П, М | Geoscan | Предел скорости на конечном участке посадки. Выше landingAlt применяется сумма vLanding и vDesc. [Тест](../tests/autopilot-flight-profile.test.ts) |
| `Copter_pos_vMax` | К, П, М | Geoscan | Предел горизонтальной скорости обычной полётной точки и команды скорости. У точки с заданным временем действует отдельный план движения. [Тест](../tests/autopilot-flight-profile.test.ts) |
| `Copter_pos_vTakeoff` | К, П, М | Geoscan | Предел скорости набора во время автоматического взлёта до takeoffAlt, независимо от vUp. [Тест](../tests/autopilot-flight-profile.test.ts) |
| `Copter_pos_vUp` | К, П, М | Geoscan | Предел вертикальной скорости набора на маршруте. Взлёт использует vTakeoff. [Тест](../tests/fsm.test.ts) |
| `Copter_shockAccel` | К, П, М | Geoscan | Изменяет порог краша при ударе о грунт. Учебная модель использует скорости контакта и высоту падения. Столкновение с препятствием обрабатывается отдельно. [Тест](../tests/autopilot-range-shock.test.ts) |
| `Copter_stallCurrent` | М | Группа | Только профиль. |
| `Copter_stallRpm` | К, П, М | Geoscan | Превышение порога оценочных оборотов в полёте отключает моторы. [Тест](../tests/autopilot-motors.test.ts) |
| `Copter_startRpmMax` | К, П, М | Geoscan | Верхняя граница разрешённых оборотов при раскрутке. [Тест](../tests/autopilot-motors.test.ts) |
| `Copter_startRpmMin` | К, П, М | Geoscan | Нижняя граница разрешённых оборотов при раскрутке. [Тест](../tests/autopilot-motors.test.ts) |
| `Copter_startRpmSigma` | К, П, М | Geoscan | Максимальный разброс оборотов четырёх моторов для допуска к старту. [Тест](../tests/autopilot-motors.test.ts) |
| `Copter_thrLimit_thr0` | П, М | Station | Доля максимального газа при напряжении v0. Меняет запас вертикального ускорения в AUTO. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_thrLimit_thr1` | П, М | Station | Доля максимального газа при напряжении v1. Меняет запас вертикального ускорения в AUTO. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_thrLimit_v0` | П, М | Station | Нижняя точка напряжения кривой ограничения газа. Её сдвиг меняет вертикальную скорость при той же нагрузке. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_thrLimit_v1` | П, М | Station | Верхняя точка напряжения кривой ограничения газа. Её сдвиг меняет вертикальную скорость при той же нагрузке. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_throttleMode` | К, П, М | Geoscan | Меняет кривую преобразования канала газа ручного пульта в команду вертикальной скорости. [Тест](../tests/autopilot-rc-parameters.test.ts) |
| `Copter_throttleRampCnt` | П, М | Station | Число начальных отсчётов гироскопа, в течение которых нарастает добавка тяги при автоматическом отрыве. Ноль отключает добавку. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_touchTimeout` | П, М | Группа | Время непрерывного пребывания рядом с поверхностью до усиления снижения. В модели измеряется в миллисекундах. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_useStallGuard` | М | Группа | Значение 1 включает контроль превышения порога Copter_stallRpm, значение 0 отключает эту проверку. [Тест](../tests/autopilot-power-area.test.ts) |
| `Copter_windScaleAtt` | К, П, М | Station | Только профиль. |
| `Copter_windScaleCtl` | К, П, М | Station | Только профиль. |
| `Copter_windThreshold` | К, П, М | Station | Только профиль. |
| `Copter_xyRate_b0` | К, П, М | Station | Только профиль. |
| `Copter_xyRate_b1` | К, П, М | Station | Только профиль. |
| `Copter_xyRate_ki` | К, П, М | Geoscan | Меняет демпфирование горизонтального контура AUTO. Модель приближённая, отдельного интегратора угловых скоростей XY нет. [Тест](../tests/autopilot-gain-response.test.ts) |
| `Copter_xyRate_kp` | К, П, М | Geoscan | Меняет пропорциональную реакцию горизонтального позиционного контура AUTO. Полная динамика бортового регулятора угловых скоростей не моделируется. [Тест](../tests/autopilot-gain-response.test.ts) |
| `Copter_xyRate_minRpm` | К, П, М | Station | Только профиль. |
| `Copter_xyRate_rateK` | К, П, М | Station | Интенсивность ограничения угловой скорости выше порога rateLim. Меняет нарастание крена. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_xyRate_rateLim` | К, П, М | Station | Порог ограничения угловой скорости при включённом rateK. Меняет крен в ходе манёвра. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_xyRate_test` | К, П, М | Station | Только профиль. |
| `Copter_xyRate_type` | К, П, М | Station | Только профиль. |
| `Copter_xyRate_wc` | К, П, М | Station | Полоса отклика наклона в AUTO. Меняет достигнутый крен после начала манёвра. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_xyRate_wo` | К, П, М | Station | Только профиль. |
| `Copter_zRate_kp` | К, П, М | Station | Масштабирует отклик канала угловой скорости рыскания в AUTO. Меняет фактический курс. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_zRate_p` | К, П, М | Station | Преобразует ошибку курса в запрос угловой скорости в AUTO. Меняет угол поворота за заданное время. [Тест](../tests/autopilot-motion-parameters.test.ts) |
| `Copter_zRate_wc` | К, П, М | Station | Полоса отклика канала рыскания в AUTO. Меняет скорость отработки заданного курса. [Тест](../tests/autopilot-motion-parameters.test.ts) |

## Flight

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `Flight_chargeMonitor_distance` | К, П, М | Station | Только профиль. |
| `Flight_chargeMonitor_velScale` | К, П, М | Station | Только профиль. |
| `Flight_com_autoFlightT` | К, П, М | Geoscan | Период непрерывного отсутствия связи, после которого начинается RTL. Связь в этой модели представлена подключённым пультом. [Тест](../tests/autopilot-failsafe.test.ts) |
| `Flight_com_autoLandRad` | К, П, М | Группа | Только профиль. |
| `Flight_com_descThr` | К, П, М | Station | Разница высот в метрах для плавного изменения вертикальной скорости на подходе при нелинейном RTL. Ноль отключает ограничение. [Тест](../tests/autopilot-rtl-descent.test.ts) |
| `Flight_com_engineMaxT` | К, П, М | Station | Порог температуры регуляторов в °C. Продолжительная нагрузка нагревает виртуальные регуляторы и при превышении порога включает посадку. [Тест](../tests/autopilot-power-area.test.ts) |
| `Flight_com_failMaxRoll` | К, П, М | Station | Только профиль. |
| `Flight_com_failMinRpm` | П, М | Группа | Только профиль. |
| `Flight_com_flyAreaSize` | К, П, М | Station | Горизонтальный радиус от старта в метрах. Проверяется при выдаче и выполнении точки, а также ограничивает движение по скорости и с пульта. Ноль отключает границу. [Тест](../tests/autopilot-power-area.test.ts) |
| `Flight_com_gnssSearchT` | К, П, М | Station | Только профиль. |
| `Flight_com_groundSpeed` | К, П, М | Station | Только профиль. |
| `Flight_com_homeAlt` | К, П, М | Geoscan | Высота зависания над точкой старта после RTL. Учитывается полётный потолок. [Тест](../tests/autopilot-failsafe.test.ts) |
| `Flight_com_immedLand` | П, М | Station | Значение 1 запускает защищённую посадку при потере пульта, который управлял выбранным дроном вручную. При 0 миссия может продолжиться. [Тест](../tests/autopilot-failsafe.test.ts) |
| `Flight_com_landAtHome` | К, П, М | Geoscan | После возврата выбирает зависание либо посадку. [Тест](../tests/autopilot-failsafe.test.ts) |
| `Flight_com_landingAlt` | К, П, М | Station | Высота над рельефом для перехода с vLanding + vDesc на vLanding. [Тест](../tests/fsm.test.ts) |
| `Flight_com_landingTimeout` | П, М | Группа | Только профиль. |
| `Flight_com_landingVol` | К, П, М | Geoscan | Порог аварийной посадки по напряжению. Имеет приоритет над RTL, включая фазу взлёта. [Тест](../tests/autopilot-failsafe.test.ts) |
| `Flight_com_maxAltitude` | К, П, М | Station | Потолок над стартом для полётной точки, набора, ручного газа, команд скорости и RTL. Встроенный учебный профиль задаёт 120 м. Ноль отключает потолок. [Тест](../tests/kudrovo-lua-altitude.test.ts) |
| `Flight_com_maxMotorErrors` | П, М | Station | Только профиль. |
| `Flight_com_maxResCnt` | П, М | Группа | Только профиль. |
| `Flight_com_maxStartPosDev` | П, М | Группа | Только профиль. |
| `Flight_com_navMaxPitch` | К, П, М | Station | Предел положительного тангажа в градусах ограничивает продольное ускорение назад и торможение при полёте вперёд в AUTO. [Тест](../tests/fsm.test.ts) |
| `Flight_com_navMaxRoll` | К, П, М | Station | Предел крена в градусах ограничивает боковое ускорение и торможение в осях корпуса в AUTO. [Тест](../tests/fsm.test.ts) |
| `Flight_com_navMinPitch` | К, П, М | Station | Предел отрицательного тангажа в градусах ограничивает продольное ускорение вперёд и торможение при полёте назад в AUTO. [Тест](../tests/fsm.test.ts) |
| `Flight_com_navSystem` | К, П, М | Geoscan | Выбранная система видна SDK2 и ROS 2. От неё зависит принятие глобальной команды на геопривязанной карте. Локальный RTL использует координаты сцены при любом из трёх значений. [Проверка каждого режима в SDK2](../tests/autopilot-teaching-gnss.test.ts) |
| `Flight_com_originAltRange` | П, М | Группа | Только профиль. |
| `Flight_com_returnAlt` | К, П, М | Geoscan | Высота возврата относительно отметки старта, с учётом режима RTL и потолка. [Тест](../tests/autopilot-failsafe.test.ts) |
| `Flight_com_rtlAltMode` | К, П, М | Geoscan | Выбор высоты маршрута при возврате с сохранением высоты или снижением в пути. [Тест](../tests/autopilot-rtl-descent.test.ts) |
| `Flight_com_rtlCharge` | К, П, М | Station | Включает RTL по остатку заряда в процентах. Ноль отключает порог. [Тест](../tests/autopilot-failsafe.test.ts) |
| `Flight_com_rtlVoltage` | К, П, М | Geoscan | Включает RTL по напряжению. Снижение до порога посадки прерывает возврат. [Тест](../tests/autopilot-failsafe.test.ts) |
| `Flight_com_takeoffAlt` | К, П, М | Geoscan | Высота автоматического взлёта над опорой старта. Субметровые задания учитываются, потолок ограничивает высоту. [Тест](../tests/autopilot-flight-profile.test.ts) |
| `Flight_com_windSpeedWarn` | П, М | Группа | Только профиль. |
| `Flight_man_timeout` | К, П, М | Station | Только профиль. |
| `Flight_mission_cmds` | К, П, М | Station | Только профиль. |
| `Flight_mission_indices` | К, П, М | Station | Только профиль. |
| `Flight_mission_points` | К, П, М | Station | Только профиль. |

## ICM20689

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `ICM20689_accelRange` | К, П | Station | Диапазон акселерометра базовой модели. Меняет насыщение отсчёта при резком изменении скорости. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `ICM20689_bandwidth` | К, П | Station | Код частоты среза акселерометра ICM20689. Меняет амплитуду измеренного импульса при одинаковом ударе. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `ICM20689_filter_t0` | К, П | Station | Только профиль. |
| `ICM20689_filter_t1` | К, П | Station | Только профиль. |
| `ICM20689_gyroRange` | К, П | Station | Диапазон гироскопа базовой модели. Меняет насыщение измеренной угловой скорости. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `ICM20689_sampleRate` | К, П | Station | Частота выборки ICM20689. Ограничивает обновление обеих серий отсчётов на базовой модели. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |

## ICM40609

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `ICM40609_accelRange` | М | Группа | Диапазон акселерометра Mini 2. Определяет предельную величину измеренного ускорения. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт через мост SDK2](../tests/autopilot-sensor-feedback-sdk2.test.ts) |
| `ICM40609_bandwidth` | М | Группа | Только профиль. Код 5 есть в выгрузке Мини 2. У TDK полоса фильтра зависит от частоты выдачи и порядка фильтра. В проверенной справке Geoscan нет привязки этого ключа к полям `GYRO_UI_FILT_BW` и `ACCEL_UI_FILT_BW`. [Спецификация TDK, § 5.4](https://product.tdk.com/system/files/dam/doc/product/sensor/mortion-inertial/imu/data_sheet/ds-000330_icm-40609-d_v1.2.pdf#page=29) · [Параметры Мини 2](https://docs.geoscan.ru/pioneer/uavs/mini/2/get-started/parameters/). |
| `ICM40609_filter_t0` | М | Группа | Только профиль. |
| `ICM40609_filter_t1` | М | Группа | Только профиль. |
| `ICM40609_gyroRange` | М | Группа | Диапазон гироскопа Mini 2. Определяет предельную величину измеренной угловой скорости. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт через мост SDK2](../tests/autopilot-sensor-feedback-sdk2.test.ts) |
| `ICM40609_sampleRate` | М | Группа | Только профиль. Код 6 есть в выгрузке Мини 2. У TDK код 6 в полях `GYRO_ODR` и `ACCEL_ODR` означает 1 кГц. В проверенной справке Geoscan нет подтверждения, что прошивка передаёт код из профиля в эти поля напрямую. [Спецификация TDK, §§ 13.30–13.31](https://product.tdk.com/system/files/dam/doc/product/sensor/mortion-inertial/imu/data_sheet/ds-000330_icm-40609-d_v1.2.pdf#page=62) · [Параметры Мини 2](https://docs.geoscan.ru/pioneer/uavs/mini/2/get-started/parameters/). |

## Imu

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `Imu_accKp` | К, П, М | Station | Только профиль. |
| `Imu_defaultSpeed` | К, П, М | Station | Только профиль. |
| `Imu_ejectDuration` | К, П, М | Station | Только профиль. |
| `Imu_ejectSensitivity` | К, П, М | Station | Только профиль. |
| `Imu_gpsEnabled` | К, П, М | Station | Только профиль. |
| `Imu_gpsKp` | К, П, М | Группа | Только профиль. |
| `Imu_gyroCalibration` | К, П, М | Station | Только профиль. |
| `Imu_magCalibAlpha` | К, П, М | Station | Только профиль. |
| `Imu_magCalibration` | К, П, М | Station | Только профиль. |
| `Imu_magEnabled` | К, П, М | Station | Только профиль. |
| `Imu_magKp` | К, П, М | Station | Только профиль. |
| `Imu_maxSpeed` | К, П, М | Station | Только профиль. |
| `Imu_minSpeed` | К, П, М | Station | Только профиль. |
| `Imu_temperature` | К, П, М | Station | Только профиль. |
| `Imu_useAirSpeed` | К, П, М | Station | Только профиль. |
| `Imu_useMagHeading` | К, П, М | Station | Только профиль. |
| `Imu_useRisingEdge` | К, П, М | Station | Только профиль. |

## Logger

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `Logger_attitude` | К | Station | Только профиль. |
| `Logger_controls` | К | Station | Только профиль. |
| `Logger_gnss` | К | Station | Только профиль. |
| `Logger_imu` | К | Station | Только профиль. |
| `Logger_mag` | К | Station | Только профиль. |
| `Logger_nav` | К | Station | Только профиль. |
| `Logger_other` | К | Station | Только профиль. |
| `Logger_position` | К | Station | Только профиль. |
| `Logger_power` | К | Station | Только профиль. |
| `Logger_pressure` | К | Station | Только профиль. |
| `Logger_reducedLog` | К | Station | Только профиль. |

## Lua

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `Lua_dev` | П | Группа | Только профиль. |
| `Lua_gpio` | П | Группа | Доступность Gpio в бортовой программе, в том числе управления электромагнитом груза. [Тест](../tests/autopilot-lua-modules.test.ts) |
| `Lua_mathModule` | П | Группа | Доступность библиотеки math для бортовой программы. Маршрут, использующий её при подготовке, запускается только при включённой библиотеке. [Тест](../tests/autopilot-lua-modules.test.ts) |
| `Lua_pyroboard` | П | Группа | Только профиль. |
| `Lua_rawio` | П | Группа | Только профиль. |
| `Lua_scriptDelayMs` | П | Geoscan | Задержка автозапуска ранее загруженной бортовой программы после виртуальной перезагрузки, мс. При 0 автозапуск отключён. [Тест](../tests/autopilot-lua-boot.test.ts) · [Руководство](https://docs.geoscan.ru/pioneer/uavs/base/standard/lua-class/) |
| `Lua_show` | П | Группа | Только профиль. |
| `Lua_spi` | П | Группа | Доступность API Spi для бортовой программы. Проверена возможность вызвать виртуальный интерфейс перед полётом. [Тест](../tests/autopilot-lua-modules.test.ts) |
| `Lua_stringModule` | П | Группа | Доступность библиотеки string для бортовой программы. Влияет на миссии с обработкой строк. [Тест](../tests/autopilot-lua-modules.test.ts) |
| `Lua_tableModule` | П | Группа | Доступность библиотеки table для бортовой программы. Влияет на миссии с обращением к её функциям. [Тест](../tests/autopilot-lua-modules.test.ts) |
| `Lua_uart` | П | Группа | Доступность API Uart для бортовой программы. Проверена возможность инициализировать виртуальный порт перед полётом. [Тест](../tests/autopilot-lua-modules.test.ts) |

## Modules

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `Modules_debug` | К, П, М | Station | Только профиль. |
| `Modules_declination` | К, П, М | Station | Только профиль. |
| `Modules_logfile` | К, П, М | Station | Только профиль. |
| `Modules_lua` | К, П, М | Station | Разрешает запуск бортовой Lua-программы. При выключении загрузчик отклоняет ручной старт Lua по этому профилю. [Тест](../tests/autopilot-lua-modules.test.ts) |
| `Modules_simulator` | К, П, М | Station | Только профиль. |
| `Modules_zones` | К, П, М | Station | Только профиль. |

## Offsets

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `Offsets_accel_xOffset` | П, М | Station | Вычитает смещение акселерометра по оси X в g. Меняет соответствующую компоненту измерения на виртуальном борту. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `Offsets_accel_yOffset` | П, М | Station | Вычитает смещение акселерометра по оси Y в g. Меняет соответствующую компоненту измерения на виртуальном борту. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `Offsets_accel_zOffset` | П, М | Station | Вычитает смещение акселерометра по оси Z в g. Меняет соответствующую компоненту измерения на виртуальном борту. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `Offsets_board_pitchOffset` | П, М | Station | Компенсация монтажного угла тангажа в радианах. Влияет на выдаваемую ориентацию и на проверку наклона перед взлётом. [Тест](../tests/autopilot-power-area.test.ts) |
| `Offsets_board_rollOffset` | П, М | Station | Компенсация монтажного угла крена в радианах. Влияет на выдаваемую ориентацию и на проверку наклона перед взлётом. [Тест](../tests/autopilot-power-area.test.ts) |
| `Offsets_gyro_xOffset` | П, М | Station | Вычитает смещение гироскопа по оси X в рад/с. Меняет соответствующую компоненту измерения на виртуальном борту. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `Offsets_gyro_yOffset` | П, М | Station | Вычитает смещение гироскопа по оси Y в рад/с. Меняет соответствующую компоненту измерения на виртуальном борту. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `Offsets_gyro_zOffset` | П, М | Station | Вычитает смещение гироскопа по оси Z в рад/с. Меняет соответствующую компоненту измерения на виртуальном борту. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `Offsets_mag1_b` | П, М | Station | Только профиль. |
| `Offsets_mag1_disp` | П, М | Station | Только профиль. |
| `Offsets_mag1_xOffset` | П, М | Station | Вычитает калибровочное смещение по X из нового отсчёта магнитного поля SDK2, Гс. [Проверка оси и частоты](../tests/autopilot-sensor-parameters.test.ts). |
| `Offsets_mag1_yOffset` | П, М | Station | Вычитает калибровочное смещение по Y из нового отсчёта магнитного поля SDK2, Гс. [Проверка оси и частоты](../tests/autopilot-sensor-parameters.test.ts). |
| `Offsets_mag1_zOffset` | П, М | Station | Вычитает калибровочное смещение по Z из нового отсчёта магнитного поля SDK2, Гс. [Проверка оси и частоты](../tests/autopilot-sensor-parameters.test.ts). |
| `Offsets_mag2_b` | П, М | Station | Только профиль. |
| `Offsets_mag2_disp` | П, М | Station | Только профиль. |
| `Offsets_mag2_xOffset` | П, М | Station | Только профиль. |
| `Offsets_mag2_yOffset` | П, М | Station | Только профиль. |
| `Offsets_mag2_zOffset` | П, М | Station | Только профиль. |

## PMW3901

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `PMW3901_squalMinThreshold` | П | Группа | Минимальное качество выборки оптического потока. Ниже этого значения датчик отдаёт нулевой сигнал с нулевым качеством. [Тест](../tests/autopilot-profile-limits.test.ts) |

## Power

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `Power_currentFilter` | П | Station | Вес нового измерения тока. Меняет задержку показаний тока, оценку оставшегося заряда и момент RTL. [Тест](../tests/autopilot-power-area.test.ts) |
| `Power_currentRatio` | П | Station | Масштаб измерителя тока. Меняет показание в ROS 2 и расчёт оставшегося заряда для RTL при прежнем физическом расходе. [Тест](../tests/autopilot-power-area.test.ts) |
| `Power_voltSagComp` | П | Группа | Только профиль. |
| `Power_voltageFilter` | П | Station | Вес нового измерения напряжения. Меняет время реакции на просадку и запуск посадки по напряжению. [Тест](../tests/autopilot-power-area.test.ts) |
| `Power_voltageRatio` | П | Station | Калибровочный коэффициент делителя. Меняет напряжение в телеметрии и решение о посадке при неизменном физическом напряжении. [Тест](../tests/autopilot-power-area.test.ts) |

## RC11xx

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `RC11xx_channel` | К | Station | Только профиль. |
| `RC11xx_netId` | К | Группа | Только профиль. |
| `RC11xx_power` | К | Группа | Только профиль. |
| `RC11xx_rate` | К | Группа | Только профиль. |

## SensorMux

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `SensorMux_gnss` | К, П, М | Station | Только профиль. |
| `SensorMux_imu` | К, П, М | Station | Только профиль. |
| `SensorMux_lns` | К, П, М | Группа | Только профиль. |
| `SensorMux_mag` | К, П, М | Station | Только профиль. |
| `SensorMux_power` | К, П, М | Station | Только профиль. |
| `SensorMux_pressure_diff` | К, П, М | Station | Только профиль. |
| `SensorMux_pressure_stat` | К, П, М | Station | Только профиль. |
| `SensorMux_rc` | П, М | Группа | Значение 2 разрешает программный RC-вход SDK2 при включённом профиле виртуальных каналов. Физический геймпад использует собственный вход. [Тест](../tests/autopilot-rc-parameters.test.ts) |

## Sensors

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `Sensors_accel_samples` | К, П, М | Station | Только профиль. |
| `Sensors_accel_threshold` | К, П, М | Station | Только профиль. |
| `Sensors_airspeed_enabled` | К, П, М | Station | Только профиль. |
| `Sensors_airspeed_pitotMax` | К, П, М | Station | Только профиль. |
| `Sensors_airspeed_pitotMin` | К, П, М | Station | Только профиль. |
| `Sensors_airspeed_scale` | К, П, М | Station | Только профиль. |
| `Sensors_airspeed_temperature` | К, П, М | Station | Только профиль. |
| `Sensors_gnss_filtering` | П, М | Группа | Только профиль. |
| `Sensors_gyro_calibrate` | К, П, М | Station | Только профиль. |
| `Sensors_gyro_delay` | К, П, М | Station | Только профиль. |
| `Sensors_gyro_samples` | К, П, М | Station | Только профиль. |
| `Sensors_gyro_threshold` | К, П, М | Station | Только профиль. |
| `Sensors_gyro_tolerance` | К, П, М | Station | Только профиль. |
| `Sensors_gyro_variance` | К, П, М | Station | Только профиль. |
| `Sensors_mag_count` | К, П, М | Station | Только профиль. |
| `Sensors_mag_tolerance` | К, П, М | Station | Только профиль. |
| `Sensors_ns_autoselect` | К, П, М | Station | Только профиль. |
| `Sensors_pressure_delay` | К, П, М | Station | Задерживает сбор калибровочных отсчётов после включения. Настройку проверяют на новом или сброшенном аппарате, меняя высоту до завершения калибровки. [Проверка барометрической высоты SDK2 и ROS 2](../tests/autopilot-barometer.test.ts). |
| `Sensors_pressure_filtering` | К, П, М | Station | Медиана трёх барометрических отсчётов подавляет одиночный выброс. Доступна в Lua, SDK2, ROS 2 и Swarm. [Тест](../tests/autopilot-barometer.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `Sensors_pressure_samples` | К, П, М | Station | Задаёт число отсчётов для усреднения давления при калибровке на старте. При неподвижном аппарате шкала сохраняет исходную высоту. [Проверка барометрической высоты SDK2 и ROS 2](../tests/autopilot-barometer.test.ts). |
| `Sensors_rates_accel` | К, П, М | Station | Частота обновления измерений ускорения. Между отсчётами сохраняется последнее значение. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `Sensors_rates_baro` | К, П, М | Station | Частота обновления барометрической высоты в Гц. Между отсчётами сохраняется предыдущее показание, при 0 Гц удерживается первое. [Тест](../tests/autopilot-barometer.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `Sensors_rates_compass` | К, П, М | Station | Частота обновления магнитометра в Гц. На повороте SDK2 get_mag() удерживает вектор до следующего отсчёта. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт через мост SDK2](../tests/autopilot-sensor-feedback-sdk2.test.ts) |
| `Sensors_rates_gps` | К, П, М | Station | Частота обновления координат и скорости учебного спутникового приёмника на Кудрово, Гц. Ноль отключает спутниковое решение, повторное чтение удерживает тот же отсчёт. [Тест](../tests/autopilot-teaching-gnss.test.ts) |
| `Sensors_rates_gyro` | К, П, М | Station | Частота обновления измерений угловой скорости. Между отсчётами сохраняется последнее значение. [Тест](../tests/autopilot-sensor-parameters.test.ts) · [Полёт с Lua](../tests/autopilot-sensor-feedback-lua.test.ts) |
| `Sensors_rates_ppm` | К | Station | Только профиль. |

## Serial

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `Serial_reg0` | П, М | Группа | Только профиль. |
| `Serial_reg1` | П, М | Группа | Только профиль. |
| `Serial_serial0` | П, М | Группа | Только профиль. |
| `Serial_serial1` | П, М | Группа | Только профиль. |

## State

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `State_lastPoint` | К, П, М | Station | Только профиль. |
| `State_startCount` | П, М | Station | Только профиль. |
| `State_state` | К, П, М | Station | Только профиль. |

## Telemetry

| Ключ | Наборы | Справка | Действие в симуляторе |
|---|---|---|---|
| `Telemetry_debug` | К, П, М | Station | Только профиль. |
| `Telemetry_high` | К, П, М | Station | Только профиль. |
| `Telemetry_low` | К, П, М | Station | Только профиль. |
| `Telemetry_medium` | К, П, М | Station | Только профиль. |
| `Telemetry_stream` | К, П, М | Station | Только профиль. |

В справочнике Station также встречаются `Copter_alt_d` и `Copter_alt_flyWithoutRc`, которых нет в перечисленных профилях. Их импорт сохраняет значение. Рабочий флаг допуска без пульта называется `Copter_flyWithoutRc`. Обобщённые записи справки магнитометра используются для подписей конкретных полей `Offsets_mag1_*` и `Offsets_mag2_*`.
